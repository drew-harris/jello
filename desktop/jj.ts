import ui = require("@rune/ui")
import { changeIDLabel, type TreeCommit, type TreeHistory } from "../src/features/jj/tree/model"
import type { ChangedFile } from "../src/features/jj/changed-files"
import { edgePath, layoutHistory, laneX, ROW_HEIGHT, type GraphRow } from "../src/features/jj/tree/layout"
import { revisionAge } from "../src/features/jj/diff/time"
import { createChangeActions } from "../src/features/jj/tree/actions"
import { setupChangeDialogs } from "./change-dialogs"
import { worktreeSessionGroups, type WorktreeSession, type WorktreeSessionSnapshot } from "../src/features/jj/tree/worktree-sessions"
import { button, feedback, hint, scope, type Host } from "./host"
import { changeLabel, doublePress, small, tool, toolSize } from "./controls"
import { setupStatus } from "./status"
import type { OpenDiff } from "./diff"
import { fileCount, fileStatus, files } from "./files"
import { setupStack } from "./stack"
import { setupLog } from "./log/panel"

const colors: Color[] = ["#588db4", "#9674bd", "#729b60", "#ba9255", "#b27499", "#529e91"]
const center = ROW_HEIGHT / 2
function graph(row: GraphRow, prev: GraphRow | undefined, width: number, height: number, previousHeight: number) {
  const shapes: CanvasOp[] = []
  for (const [edges, y, length] of [[prev?.edges ?? [], center - previousHeight, previousHeight], [row.edges, center, height]] as const) {
    for (const e of edges) {
      if (e.missing && y < 0) continue
      const x = laneX(e.to)
      shapes.push({ kind: "path", d: e.missing ? `M ${laneX(e.from)} ${y} Q ${x} ${y + 5} ${x} ${ROW_HEIGHT - 5}`
        : edgePath(e.from, e.to, y, length), stroke: colors[e.color], strokeWidth: 1.25, ...(e.missing && { dash: [2, 3] }) })
      if (e.missing) shapes.push({ kind: "path", d: `M ${x - 3} ${ROW_HEIGHT - 5} h 6`, stroke: colors[e.color], strokeWidth: 1.25 })
    }
  }
  const x = laneX(row.lane)
  const color = colors[row.color]
  const current = row.commit.current
  if (current) shapes.push({ kind: "circle", center: [x, center], radius: 10, fill: "bg-base", stroke: "text-base", strokeWidth: 1 })
  shapes.push(row.commit.immutable && !current
    ? { kind: "polygon", points: [[x, center - 6], [x + 6, center], [x, center + 6], [x - 6, center]], fill: color }
    : { kind: "circle", center: [x, center], radius: current ? 4 : 4.5, fill: current ? color : "bg-base", stroke: color, strokeWidth: 1.4 })
  return ui.canvas({ w: width, h: height, shapes, clip: true })
}

export function setupJJ(h: Host, open: OpenDiff) {
  const { ctx } = h
  const { Dialog, Menu, Layout, Sessions, Store } = ctx.services
  const twice = doublePress()
  const changeDialog = setupChangeDialogs(h)
  const empty = { directory: "", selected: "", expanded: [] as string[], limit: 100 }
  const state = Store.SessionValue("tree", empty)
  const saved = (s: Session) => {
    const value = state.Get(s.id)
    return value.directory === s.directory ? value : { ...empty, directory: s.directory }
  }
  const showTree = () => {
    Layout.OpenPanel("jj")
    task.defer(() => Layout.Focus("jello-history"))
  }
  const editor = ctx.CreateEditor()
  let form: { s: Session; title: string; save(text: string): Promise<unknown>; commit: boolean; change?: string } | undefined
  async function submit() {
    const current = form
    const text = editor.Text().trim()
    if (!current || (current.commit && !text)) return
    if (await h.act(current.s, current.title + "…", async () => { await current.save(text) }) && form === current && Dialog.IsOpen("message")) {
      if (current.commit) ctx.services.Toast.Success("Committed; new working copy created")
      Dialog.Close()
    }
  }
  function edit(s: Session, title: string, initial: string, save: (text: string) => Promise<unknown>, commit = false, change?: string) {
    if (!h.current(s)) return
    form = { s, title, save, commit, change }
    editor.SetText(initial)
    Dialog.Open("message")
    task.defer(() => { editor.Focus(); if (change) editor.SelectAll() })
  }
  ctx.AddDialog({ id: "message", size: "medium", render() {
    if (!form) return
    const { s, title, commit, change } = form
    const changed = commit ? h.read<ChangedFile[]>(s, "jj:changed", () => h.jj(s, "changedFiles")) : undefined
    const busy = !!h.working(s)
    const list = changed?.data
    return ui.col({ w: "full", pad: 18, gap: 12 }, [
      ui.text(title, { weight: "semibold" }),
      hint(commit ? `Commit all working-copy changes in ${s.directory} and start a new empty change.`
        : change ? `Replace the description of ${change}.` : s.directory),
      changed && feedback(changed, "Loading changed files…"),
      list && ui.col({ w: "full", gap: 6 }, [
        hint(fileCount(list.length)),
        ...list.slice(0, 10).map(file => ui.row({ w: "full", gap: 8, align: "center", help: file.path },
          [fileStatus(file.status), ui.text(file.path, { size: 12, grow: 1, truncate: true })])),
        list.length > 10 && hint(`and ${list.length - 10} more…`),
      ]),
      ui.text(commit ? "Commit message" : "Description", { size: 13, weight: "medium" }),
      ui.field({ editor, multiline: !change, w: "full", minH: change ? 32 : 140, placeholder: "Describe this change", disabled: busy, onSubmit: submit }),
      ui.row({ w: "full", justify: "end", gap: 8 }, [button("Cancel", () => Dialog.Close(), busy),
        ui.button({ text: change ? "Save" : title, variant: "contrast", loading: busy,
          disabled: busy || !h.current(s) || (!!commit && !editor.Text().trim()), onPress: submit })]),
    ])
  } })
  const commit = () => {
    const s = Sessions.Routed()
    if (s) {
      h.invalidate(s, "jj:changed")
      edit(s, "Commit", "", message => h.jj(s, "commit", { message }), true)
    }
  }
  ctx.AddCommand({ id: "jj.commit", title: "Commit", group: "JJ", section: "session", requiresSession: true,
    slash: { name: "commit" }, run: commit })
  ctx.AddCommand({ id: "jj.status.toggle", title: "Toggle JJ status bar", group: "JJ",
    run: () => h.prefs.Set({ ...h.prefs.Get(), status: !h.prefs.Get().status }) })
  setupStatus(h, open, commit)
  // Both graph panels share the same guards, confirmation prompts and writes.
  const actionsFor = (s: Session, commits: TreeCommit[], checkout?: () => void) =>
    createChangeActions({ busy: () => !!h.working(s), commits: () => commits,
      async run(id, row) {
        if (!h.current(s)) return
        const { commitID } = row
        const label = row.changeID.slice(0, 8)
        if (id === "diff-main") return open(s, { ...row, directory: s.directory, againstMain: true })
        if (id === "bookmark" || id === "squash") return changeDialog(id, s, row)
        if (id === "describe") return edit(s, "Describe change", row.description.split("\n")[0],
          message => h.jj(s, "describe", { commitID, message }), false, label)
        if (id === "abandon" && !await Dialog.ConfirmAsync({ title: `Abandon ${label}?`, body: row.description,
          confirmLabel: "Abandon", destructive: true })) return
        if (id === "push" && !await Dialog.ConfirmAsync({ title: "Push bookmarks to Git?", body: row.bookmarks.join(", ") })) return
        const ok = await h.act(s, `JJ · ${id}…`, async () => {
          await h.jj(s, id === "new" ? "newChange" : id === "push" ? "gitPush" : id, { commitID })
        })
        if (ok && (id === "new" || id === "edit") && h.current(s)) checkout?.()
      },
    })
  setupLog(h, open, actionsFor, commit)
  ctx.AddCommand({ id: "jj.open", title: "Open JJ Tree", bind: "mod+shift+j", editable: true, group: "JJ",
    section: "session", requiresSession: true, slash: { name: "tree" }, run: showTree })
  ctx.AddCommand({ id: "jj.tree", title: "Open JJ Tree", hidden: true, group: "JJ",
    section: "session", requiresSession: true, slash: { name: "jj" }, run: showTree })

  ctx.AddPanel({ id: "jj", title: "JJ Tree", icon: "branch-out", fallback: true,
    onFocus: props => {
      const s = Sessions.Routed()
      if (s?.id === props.sessionId) h.invalidate(s, "jj:tree")
    },
    render(view, props) {
      const s = Sessions.Routed()
      if (!s || s.id !== props.sessionId || !props.active) return
      const value = saved(s)
      const update = (patch: Partial<typeof value>) => state.Set(s.id, { ...saved(s), ...patch })
      const q = h.read(s, "jj:tree", async () => {
        const data = await h.jj<TreeHistory>(s, "tree", { limit: value.limit })
        return { ...data, ...layoutHistory(data.commits) }
      })
      const positions = h.read<WorktreeSessionSnapshot>(s, "jj:positions", () => h.jj(s, "worktreeSessions"))
      const data = q.data
      const rows = data?.rows ?? []
      const selected = rows.find(r => r.id === value.selected) ?? rows.find(r => r.commit.current) ?? rows[0]
      const active = selected?.commit
      const busy = !!h.working(s)
      const actions = actionsFor(s, data?.commits ?? [])
      const menu = async (row: TreeCommit, event: UiEvent) => {
        const id = await Menu.OpenAsync({ x: event.x, y: event.y, items: [
          { id: "diff", title: "Open diff", shortcut: "D", icon: "split", enabled: !/^0+$/.test(row.commitID) },
          ...actions.map(a => ({
            id: a.id, title: a.label, icon: a.icon, enabled: !a.disabledReason(row), danger: a.danger,
          })),
        ] })
        if (id === "diff") return diff(row)
        if (h.current(s)) await actions.find(a => a.id === id)?.run(row)
      }
      const toggle = (id: string) => update({ selected: id, expanded: value.expanded.includes(id) ? [] : [id] })
      const diff = (row: TreeCommit) => { if (!/^0+$/.test(row.commitID)) open(s, { ...row, directory: s.directory }) }
      const keys: Record<string, string> = { n: "new", "shift+b": "bookmark", a: "abandon", e: "edit",
        Enter: "describe", "shift+s": "squash", "shift+p": "push" }
      const expanded = new Set(value.expanded)
      const panels = new Map(rows.filter(r => expanded.has(r.id)).map(r => [r.id, files(h, s, r.commit, open)]))
      const dark = ctx.services.Theme.IsDark()
      const focused = Layout.RegionFocused()
      const accent = dark ? "#ad9bc6" : "#71618f"
      const version = JSON.stringify([scope(s), state.Version(), q.version, q.pending, q.error, busy, dark, focused,
        positions.version, positions.pending, positions.error, props.width, props.height, Array.from(panels.values(), p => p.version)])
      const groups = worktreeSessionGroups(positions.data?.worktreeSessions ?? [], s.id, new Set(rows.map(r => r.commit.commitID)))
      const gutter = Math.max(42, (data?.lanes ?? 1) * 18 + 24)
      const height = (r?: GraphRow) => ROW_HEIGHT + (r && groups.rows.get(r.commit.commitID)?.length ? 25 : 0)
        + (r && panels.get(r.id)?.height || 0)
      const badges = (items: WorktreeSession[], outside = false) => ui.row({ w: "full", h: 25, gap: 4, pb: 5, clip: true }, [
        ...items.slice(0, 3).map(b => ui.row({ align: "center", minW: 0, maxW: 200, shrink: true, px: 6, gap: 4,
          radius: 4, h: 20, border: `${accent}59`, fill: `${accent}19`, hover: `${accent}33`,
          help: `${b.title}\nWorkspace: ${b.workspace}\n${b.directory}\n${b.busy ? "Running · " : ""}Last snapshotted position: ${b.commitID}`,
          onPress: () => h.visit(s, b.sessionID) }, [
          ui.icon("comment", { size: 12, color: accent }),
          ui.text(b.title + (outside ? ` · ${b.commitID.slice(0, 8)}` : ""), { color: accent, size: 10, truncate: true, shrink: true }),
          b.busy && ui.box({ w: 5, h: 5, radius: 3, fill: "status-success" }),
        ])),
        items.length > 3 && ui.row({ onPress: async () => {
          const id = await Dialog.SelectAsync({ title: "Sessions in worktrees",
            options: items.map(b => ({ value: b.sessionID, label: b.title, description: b.directory })) })
          if (id) h.visit(s, id)
        } }, [small(`+${items.length - 3} sessions`, accent)]),
      ])
      const refresh = () => { q.refresh(); positions.refresh() }
      const choose = (row: GraphRow) => {
        Layout.Focus("jello-history")
        update({ selected: row.id, expanded: value.expanded.filter(id => id === row.id) })
      }
      const workingCopy = rows.find(r => r.commit.current)
      const render = () => ui.frame({ key: "jello-history", direction: "col", w: "full", h: "full", focusable: true,
        keys: ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End", "j", "k", "l", "d", "r", ...Object.keys(keys)],
        onKey: e => {
          const k = e.keyName ?? ""
          if (k === "r") return refresh()
          if (!active) return
          if (k === "Home" || k === "End") return choose(rows[k === "Home" ? 0 : rows.length - 1])
          if (k === "d") return diff(active)
          if (k === "j" || k === "k" || k === "ArrowDown" || k === "ArrowUp") {
            const next = rows[rows.indexOf(selected) + (k === "j" || k === "ArrowDown" ? 1 : -1)]
            if (next) choose(next)
          } else if (k === "l" || k === "ArrowRight" || k === "ArrowLeft") {
            if ((k !== "ArrowLeft") !== panels.has(selected.id)) toggle(selected.id)
          } else return actions.find(a => a.id === keys[k])?.run(active, "keyboard")
        } }, [
        ui.frame({ direction: "row", align: "center", w: "full", px: 12, py: 8, gap: 8, mb: 4,
          border: "border-weak", borderSides: [0, 0, 1, 0] }, [
          ui.icon("keyboard", { size: 16, color: accent, opacity: focused ? 1 : 0,
            help: "j/k select · n new · Shift+B bookmark · Shift+P push · l expand · a abandon · d diff · e edit · Enter describe · Shift+S squash · r refresh" }),
          ui.col({ grow: 1, minW: 0, gap: 1, help: s.directory }, [
            ui.text(s.directory.split(/[\\/]/).filter(Boolean).pop() || s.directory, { size: 12, weight: "medium", truncate: true }),
            small("Revision history"),
          ]),
          ui.row({ gap: 2, align: "center" }, [
            tool("plus-small", "New change (jj new)", () => h.act(s, "Creating change…", async () => {
              await h.jj(s, "newChange")
              update({ selected: "", expanded: [] })
            }), busy || q.pending),
            ui.button({ ...toolSize, text: "@", label: "Jump to working copy", help: "Jump to working copy",
              variant: "ghost", disabled: !workingCopy, onPress: () => workingCopy && choose(workingCopy) }),
            tool("refresh", "Refresh history (r)", refresh, busy || q.pending),
          ]),
        ]),
        !positions.data && positions.pending && small("Loading worktree session positions…"),
        positions.error && feedback(positions, ""),
        positions.data?.worktreeSessionsTruncated && small("Session positions cover the latest 2,000 non-archived conversations."),
        (!data || !!q.error) && feedback(q, "Loading history…"),
        data && !rows.length && hint("No revisions in the configured log view."),
        !!rows.length && ui.virtualList({ key: "history:" + scope(s), count: rows.length + 1, grow: 1, w: "full", estimatedRowHeight: ROW_HEIGHT,
          version,
          scrollToIndex: selected ? rows.indexOf(selected) : undefined, rowKey: i => rows[i]?.id ?? "tail",
          renderRow: i => {
            if (i === rows.length) return ui.col({ w: "full", align: "center", gap: 6, px: 12, py: 10 }, [
              !!groups.outside.length && small("Worktree sessions outside this log view"),
              !!groups.outside.length && badges(groups.outside, true),
              data?.hasMore ? button(value.limit >= 2000 ? "Showing first 2,000 revisions" : "Load more revisions",
                () => { update({ limit: value.limit + 100 }); q.refresh() }, q.pending || value.limit >= 2000) : small("End of log view"),
            ])
            const row = rows[i], c = row.commit
            const sessions = groups.rows.get(c.commitID)
            const describe = actions.find(a => a.id === "describe")!
            const root = /^0+$/.test(c.commitID)
            const id = changeIDLabel(c)
            const subject = root ? "Root" : c.description.split("\n")[0]
            const panel = panels.get(row.id)
            return ui.row({ w: "full", h: height(row) }, [
              selected === row && ui.box({ pin: { top: 0, left: 0, right: 0 }, h: ROW_HEIGHT, fill: "surface-selected" }),
              ui.row({ onPress: () => { Layout.Focus("jello-history"); toggle(row.id) }, help: "Toggle changed files" },
                [graph(row, rows[i - 1], gutter, height(row), height(rows[i - 1]))]),
              ui.col({ grow: 1, minW: 0, pr: 14 }, [
                ui.frame({ w: "full", h: ROW_HEIGHT, gap: 1, justify: "center", hover: "surface-hover",
                  help: `${c.author} · ${c.timestamp}\n${c.description || "No description"}`,
                  onContextMenu: e => { choose(row); return menu(c, e) }, onPress: e => {
                    const double = twice(scope(s) + row.id, e)
                    if (e.mod && !e.shift) { Layout.Focus("jello-history"); return toggle(row.id) }
                    choose(row)
                    if (e.mod && e.shift) return describe.run(c)
                    if (double) diff(c)
                  } }, [
                  ui.row({ w: "full", align: "center", gap: 7, clip: true }, [
                    changeLabel(id.prefix, id.rest, accent),
                    ...(c.bookmarkLabels ?? c.bookmarks).map(name => {
                      const remote = c.remoteBookmarkLabels?.includes(name)
                      const color = remote ? "status-success" : "text-interactive"
                      const tint = remote ? "#39946a" : "#6686ad"
                      return ui.row({ align: "center", px: 6, gap: 4, h: 16, radius: 4, maxW: 160, minW: 0, shrink: true,
                        fill: `${tint}26`, border: `${tint}4d`, help: `Bookmark: ${name}\n* differs from tracked remote · @remote is remote · ?? conflict` }, [
                        ui.icon("branch", { size: 12, color }),
                        ui.text(name, { size: 11, weight: "semibold", color, shrink: true, truncate: true }),
                      ])
                    }),
                    !root && ui.text(c.author || "Unknown author", { ml: 9, maxW: 160, minW: 0, size: 11, color: "text-weak", truncate: true, shrink: true }),
                    c.conflict && small("Conflict", "status-warning"), c.divergent && small("Divergent", "status-warning"),
                    ui.box({ grow: 1 }),
                    !root && small(revisionAge(c.timestamp)),
                  ]),
                  ui.row({ w: "full", align: "center", gap: 5 }, [
                    c.empty && !root && ui.icon("cube", { size: 14, color: "status-success", help: "Empty change" }),
                    ui.text(subject || "No description", { size: 13, truncate: true, shrink: true, color: subject ? "text-strong" : "text-weak" }),
                    !!row.missingParents.length && small("···"),
                  ]),
                ]),
                sessions?.length ? badges(sessions) : null,
                panel?.render(),
              ]),
            ])
          } }),
      ])
      return view.Memo("history", version, render)
    },
  })
  setupStack(h, open, edit)
}
