import ui = require("@rune/ui")
import { diffTabID, diffTabTitle, parseDiffTabID, rangeTitle, type DiffTarget } from "../src/features/jj/diff/tab"
import type { RevisionDiff } from "../src/features/jj/diff/server"
import { feedback, hint, scope, type Host } from "./host"
import { changeLabel, doublePress, instant, small, snapLayout, tool, totals } from "./controls"
import { revisionAge } from "../src/features/jj/diff/time"
import { buildFileTree, type FileTreeNode } from "../src/features/jj/diff/tree"
import { setupRange } from "./range"
import { setupSource } from "./source"
import { loadingDiff } from "./diff/loading"
import { DiffView } from "./diff/view"
import { parsePatch, type PatchFile } from "../src/features/jj/diff/patch"
import type { PatchSource } from "../src/features/jj/diff/syntax"

type Review = Omit<RevisionDiff, "patch"> & {
  doc?: DiffView
  files: PatchFile[]
  active?: PatchFile
  focused: boolean
  tree: FileTreeNode[]
  paths: string[]
  filtered?: { query: string; paths: string[] }
  hunk?: number
}
interface ReviewTab {
  filter: Editor
  connection: Connection
  width: number
  expanded: boolean
  collapsed: Set<string>
  treeVersion: number
  context?: string
}
export type OpenDiff = (s: Session, target: DiffTarget) => void

// JJ's patch order can differ from the folder-first order in the sidebar.
function fileOrder(nodes: FileTreeNode[]): string[] {
  const paths: string[] = []
  function add(nodes: FileTreeNode[]) {
    for (const node of nodes) {
      if (node.index !== undefined) paths.push(node.path)
      if (node.children.length) add(node.children)
    }
  }
  add(nodes)
  return paths
}

function navigation(data: Review, filter: string) {
  const active = data.active?.path
  const query = filter.toLowerCase()
  // A scroll renders several frames. Filter a large tree only while typing.
  if (query && data.filtered?.query !== query)
    data.filtered = { query, paths: data.paths.filter(path => path.toLowerCase().includes(query)) }
  const matches = query ? data.filtered!.paths : data.paths
  const index = active ? matches.indexOf(active) : -1
  const previous = matches[index < 0 ? matches.length - 1 : index - 1]
  return { matches, index, previous, next: matches[index + 1] }
}

export function setupDiff(h: Host) {
  const { Dialog, Layout, Sessions, System, Toast, Workspace } = h.ctx.services
  const source = setupSource(h)
  const requested = new Map<string, string>()
  const changed = h.ctx.CreateSignal()
  const tabs = new Map<string, ReviewTab>()
  const twice = doublePress()
  const focus = () => Layout.Focus("jello-review")
  function select(tab: ReviewTab, data: Review, path: string, keepFilter = false) {
    const file = data.files.find(f => f.path === path)
    if (!file) return
    snapLayout(Layout)
    data.hunk = undefined
    data.active = file
    data.focused = true
    data.doc?.expand(file)
    for (const folder of tab.collapsed) if (path.startsWith(folder + "/")) {
      tab.collapsed.delete(folder)
      tab.treeVersion++
    }
    if (!keepFilter) focus()
    changed.Fire()
  }
  function create(s: Session, id: string): ReviewTab {
    const filter = h.ctx.CreateEditor()
    const connection = filter.KeyPressed.Connect(key => {
      if (!h.current(s)) return
      if (key === "Escape") {
        filter.SetText("")
        return focus()
      }
      const data = h.peek<Review>(s, "jj:" + id)
      if (!data?.doc) return
      const { matches, index, previous, next } = navigation(data, filter.Text())
      const match = key === "ArrowDown" ? next : key === "ArrowUp" ? previous : matches[Math.max(index, 0)]
      if (match) select(tab, data, match, key !== "Enter")
    })
    const tab: ReviewTab = { filter, connection, width: 240, expanded: false, collapsed: new Set(), treeVersion: 0 }
    return tab
  }
  const open: OpenDiff = (s, target) => {
    if (!h.current(s)) return
    const instance = diffTabID(target)
    if (target.file) {
      const key = scope(s) + instance
      requested.set(key, target.file)
      tabs.get(key)?.filter.SetText("")
    }
    changed.Fire()
    Layout.OpenPanel("jj-diff", { instance, sessionId: s.id, mode: "select" })
    task.defer(focus)
  }
  const picker = setupRange(h, open)
  function query(s: Session, id: string, target: DiffTarget) {
    return h.read<Review>(s, "jj:" + id, async old => {
      const { patch, syntax, ...update } = await h.jj<RevisionDiff & PatchSource>(s, "diff", {
        ...(target.changeID ? { changeID: target.changeID } : { commitID: target.commitID }),
        ...(target.againstMain && { againstMain: true }),
        ...(target.startID && { startID: target.startID }),
        ...(target.baseID && { baseID: target.baseID }),
        ...(old && { knownCommitID: old.revision.commitID, knownBaseCommitID: old.baseCommitID }),
      })
      if (old && update.unchanged) {
        Object.assign(old, update)
        return old
      }
      const doc = await DiffView.load(h.ctx, { patch, syntax })
      const files = doc?.files ?? []
      const tree = buildFileTree(files.map(f => ({ name: f.path })))
      const paths = fileOrder(tree)
      const path = requested.get(scope(s) + id) || old?.active?.path
      const active = files.find(f => f.path === path) ?? files.find(f => f.path === paths[0])
      return { ...update, doc, files, tree, paths, active, focused: true }
    }, value => target.commitID && !target.changeID && target.baseID && /^[0-9a-f]+$/.test(target.baseID) ? 0
      : value?.revision.current || target.startID || target.baseID || target.againstMain ? 3 : 0,
    value => value.doc?.stopScroll())
  }

  h.ctx.AddPanel({
    id: "jj-diff", title: "JJ Diff", wide: true, launcher: false,
    list: (sessionId, ids) => {
      const s = Sessions.Get(sessionId)
      return ids.flatMap(instance => {
        const target = parseDiffTabID(instance)
        if (!target) return []
        const data = s && h.peek<Review>(s, "jj:" + instance)
        const title = !data || target.startID || target.baseID ? rangeTitle(target)
          : diffTabTitle({ ...data.revision, baseBranch: data.baseBranch }, target.againstMain)
        return [{ instance, title, icon: "split" as const, draggable: true }]
      })
    },
    onClose: props => {
      const s = Sessions.Get(props.sessionId)
      if (!s || !props.instance) return
      requested.delete(scope(s) + props.instance)
      const tab = tabs.get(scope(s) + props.instance)
      tab?.connection.Disconnect()
      if (tab?.context) h.drop(s, tab.context)
      tabs.delete(scope(s) + props.instance)
      h.drop(s, "jj:" + props.instance)
    },
    onFocus: props => {
      const s = Sessions.Routed()
      if (s && s.id === props.sessionId && props.instance) {
        h.invalidate(s, "jj:" + props.instance)
        if (!props.restored) task.defer(focus)
      }
    },
    render(view, props) {
      const s = Sessions.Routed()
      const id = props.instance ?? ""
      const target = parseDiffTabID(id)
      if (!s || s.id !== props.sessionId || !props.active || !target) return
      if (s.directory !== target.directory) return hint("This comparison belongs to another checkout.")
      const q = query(s, id, target)
      const data = q.data
      const doc = data?.doc
      const key = scope(s) + id
      const tab = tabs.get(key) ?? create(s, id)
      tabs.set(key, tab)
      const file = requested.get(key)
      if (data && file) {
        requested.delete(key)
        data.hunk = undefined
        const requestedFile = data.files.find(f => f.path === file)
        if (requestedFile) {
          data.active = requestedFile
          data.focused = true
          doc?.expand(requestedFile)
        }
      }
      const active = data?.active?.path
      const prefs = h.prefs.Get()
      // Desktop replaces the root key. Keep the focus target mounted under it
      // even while a remote diff is loading.
      const frame = (keys: string[], onKey: UiHandler, children: (UiNode | undefined | false | null)[]) =>
        ui.col({ w: "full", h: "full" }, [
          ui.frame({ key: "jello-review", w: "full", h: "full", focusable: true, keys, onKey }, children),
        ])
      const width = Math.min(tab.width, Math.max(120, props.width - 250))
      const sidebar = prefs.files && props.width >= 385
      if (!data) return frame(["r"], () => { if (!q.pending) q.refresh() }, [
        q.pending ? loadingDiff(props.width, sidebar ? width : 0, prefs.split, view.reducedMotion, h.ctx.services.Theme)
          : feedback(q, ""),
      ])
      const { revision: r, files, tree, paths, baseCommitID } = data
      // A git patch contains only the context supplied by JJ. Fetch the full
      // file lazily, pinned to the same snapshots, and keep the patch visible.
      const contextKey = tab.expanded && !prefs.multi && active
        ? "context:" + JSON.stringify([id, r.commitID, baseCommitID, active]) : undefined
      if (tab.context && tab.context !== contextKey) h.drop(s, tab.context)
      tab.context = contextKey
      const context = contextKey ? h.read(s, contextKey, async () => {
        const { patch, syntax } = await h.jj<PatchSource>(s, "diffContext", { commitID: r.commitID, path: active, baseCommitID })
        const [full] = (await parsePatch(patch, () => task.wait(), syntax)).files
        if (!full) throw new Error("No file context available.")
        return full
      }, 0) : undefined
      const filter = sidebar ? tab.filter.Text() : ""
      const patch = (update: Partial<typeof prefs>) => h.prefs.Set({ ...h.prefs.Get(), ...update })
      const toggleFiles = () => {
        snapLayout(Layout)
        patch({ files: !prefs.files })
      }
      const toggleMulti = () => {
        if (view.reducedMotion) snapLayout(Layout)
        data.focused = false
        patch({ multi: !prefs.multi })
      }
      const toggleContext = () => {
        tab.expanded = !tab.expanded
        changed.Fire()
      }
      const choose = (path?: string) => {
        if (path && doc && q.data?.doc === doc && tabs.get(key) === tab && h.current(s)) select(tab, data, path)
      }
      const openFile = (path: string) => {
        if (!h.current(s) || tabs.get(key) !== tab || q.data !== data) return
        if (files.find(f => f.path === path)?.status === "deleted") return Toast.Info("This file was deleted.")
        Workspace.OpenFile(s.id, path)
      }
      const hunks = data.active?.hunks ?? []
      const position = data.hunk ?? -1
      const hunk = hunks[position]
      // Keep the viewer and hunk position when expanded context arrives.
      const current = context?.data ?? data.active
      const showHunk = (index?: number) => {
        if (q.data !== data || tabs.get(key) !== tab || !h.current(s)) return
        if (index !== undefined && !hunks[index]) return
        if ((index === undefined) !== (data.hunk === undefined)) snapLayout(Layout)
        data.hunk = index
        if (current && index !== undefined) doc?.expand(current)
        changed.Fire()
        focus()
      }
      const search = async () => {
        if (props.width < 385) {
          const path = await Dialog.SelectAsync({ title: "Changed files", placeholder: "Filter files",
            options: paths.map(path => ({ value: path, label: path })) })
          if (path) choose(path)
          return
        }
        if (!sidebar) toggleFiles()
        task.defer(() => { tab.filter.Focus(); tab.filter.SelectAll() })
      }
      const copy = (text: string) => {
        System.CopyText(text)
        Toast.Success("Copied to clipboard")
      }
      const { matches, index, previous, next } = navigation(data, filter)
      const actions = [
        { keys: ["l", "ArrowRight"], title: "Next file", run: () => choose(next), disabled: !next },
        { keys: ["h", "ArrowLeft"], title: "Previous file", run: () => choose(previous), disabled: !previous },
        { keys: ["j"], title: "Next hunk", run: () => showHunk(position + 1),
          disabled: position === hunks.length - 1 },
        { keys: ["k"], title: "Previous hunk", run: () => showHunk(hunk ? position - 1 : hunks.length - 1),
          disabled: !hunks.length || position === 0 },
        ...(doc?.scrollActions(view.reducedMotion) ?? []).map(a => ({ keys: [a.key], title: a.title, run: a.run })),
        { keys: ["g"], title: "First file", run: () => choose(matches[0]), disabled: !matches.length },
        { keys: ["shift+g"], title: "Last file", run: () => choose(matches[matches.length - 1]), disabled: !matches.length },
        { keys: ["/"], title: "Filter files", run: search },
        hunk ? { keys: ["Escape"], title: "Dismiss hunk counter", run: () => showHunk() }
          : { keys: ["Escape"], title: "Clear file filter", run: () => { tab.filter.SetText(""); focus() }, disabled: !filter },
        { keys: ["f"], title: "Toggle file tree", run: toggleFiles, disabled: props.width < 385 },
        { keys: ["t"], title: "Switch unified / split", run: () => patch({ split: !prefs.split }) },
        { keys: ["c"], title: "Toggle multi-file mode", run: toggleMulti, disabled: !doc },
        { keys: ["e"], title: "Toggle unchanged lines (single file)", run: toggleContext, disabled: !doc || prefs.multi },
        { keys: ["o"], title: "Peek source (working copy)", run: () => active && source(s, active, 1), disabled: !active || !data.workingCopySource },
        { keys: ["y"], title: "Copy file path", run: () => active && copy(active), disabled: !active },
        { keys: ["shift+y"], title: "Copy change ID", run: () => copy(r.changeID8) },
        { keys: ["r"], title: "Refresh diff", run: () => q.refresh(), disabled: q.pending },
      ]
      const help = ["?", "shift+/", "F1"]
      const run = (name: string) => {
        const action = actions.find(a => a.keys.includes(name))
        if (action && !action.disabled) return action.run()
      }
      const assistance = async () => {
        const labels: Record<string, string> = { ArrowRight: "→", ArrowLeft: "←", "shift+g": "Shift+G", "shift+y": "Shift+Y" }
        const picked = await Dialog.SelectAsync({
          title: "JJ Diff · Actions", placeholder: "Find an action or shortcut",
          body: active, options: actions.map(a => ({
            value: a.keys[0], label: a.title,
            description: a.keys.map(k => labels[k] ?? k).join(" / ") + (a.disabled ? " · unavailable" : ""),
          })),
        })
        if (picked && h.current(s) && tabs.get(key) === tab && q.data === data) await run(picked)
      }
      const mode = prefs.split ? "split" : "unified"
      changed.Version()
      const version = JSON.stringify([key, q.version, active, data.workingCopySource, filter, tab.treeVersion, width])
      function fileList() {
        const rows: { node: FileTreeNode; depth: number }[] = []
        // Reuse the sorted tree while stepping through filtered results.
        const included = filter ? new Set(matches) : undefined
        function add(nodes: FileTreeNode[], depth: number) {
          for (const node of nodes) {
            const count = rows.push({ node, depth })
            if (node.children.length && (filter || !tab.collapsed.has(node.path))) add(node.children, depth + 1)
            if (included && rows.length === count && !included.has(node.path)) rows.pop()
          }
        }
        add(tree, 0)
        if (!rows.length) return small(files.length ? "No matching files" : "No file changes")
        return ui.virtualList({ w: "full", grow: 1, key: `files:${key}`, count: rows.length, version, estimatedRowHeight: 28,
          rowKey: i => rows[i].node.path, scrollToIndex: rows.findIndex(row => row.node.path === active),
          renderRow: i => {
            const { node, depth } = rows[i]
            const f = node.index === undefined ? undefined : files[node.index]
            const status = f?.status
            const kind = status === "added" ? "A" : status === "deleted" ? "D" : status === "renamed" ? "R" : "M"
            return ui.row({ w: "full", align: "center", h: 28, pl: 12 + Math.min(8, depth) * 12, pr: 12, gap: 7,
              selected: node.path === active, radius: 5, hover: "surface-hover",
              help: f ? `${node.path} · Double-click to open working file` : node.path,
              onPress: e => {
                if (f) {
                  if (e.mod && data?.workingCopySource) return source(s!, f.path, 1)
                  if (twice(`${key}:${f.path}`, e)) return openFile(f.path)
                  return choose(f.path)
                }
                if (filter) return
                if (!tab.collapsed.delete(node.path)) tab.collapsed.add(node.path)
                tab.treeVersion++
                changed.Fire()
              } }, [
              f ? ui.icon(`file:${node.name}`, { size: 16 })
                : ui.icon(!filter && tab.collapsed.has(node.path) ? "chevron-right" : "chevron-down", { size: 12, color: "text-weak" }),
              ui.text(node.name, { grow: 1, minW: 0, truncate: true, size: 12, color: f ? "text-strong" : "text-base" }),
              f && small(kind, kind === "A" ? "status-success" : kind === "D" ? "status-danger" : "text-interactive"),
            ])
          } })
      }
      // Desktop's DiffDocument.Focus shows just the chosen file, even in
      // multi-file mode. Toggling the mode releases that explicit focus.
      const all = prefs.multi && !data.focused
      const viewer = doc?.render({ split: prefs.split, width: props.width - (sidebar ? width + 5 : 0),
        file: all ? undefined : current, reducedMotion: view.reducedMotion,
        center: current && hunk ? { file: current, hunk } : undefined,
        openFile: prefs.multi ? undefined : openFile, focus })
      const diffKeys = doc?.keys() ?? []
      const keys = [...help, ...actions.flatMap(a => a.keys)].filter(k => k !== "Escape" || filter || hunk)
      return frame([...new Set([...keys, ...diffKeys])], ({ keyName = "" }) => {
        if (diffKeys.includes(keyName)) return doc?.key(keyName)
        return help.includes(keyName) ? assistance() : run(keyName)
      }, [
          ui.frame({ w: "full", px: 12, pt: 5, pb: 8, gap: 4, fill: "surface-1", border: "border-weak", borderSides: [0, 0, 1, 0] }, [
            ui.row({ w: "full", align: "center", gap: 6 }, [picker(s, target), data.baseBranch && small(`vs ${data.baseBranch}`),
              ui.box({ grow: 1 }), tool("help", "Actions and shortcuts (?)", assistance)]),
            ui.row({ w: "full", align: "center", gap: 10 }, [
              ui.row({ help: "Copy change ID (Shift+Y)", hover: "surface-hover", radius: 3, onPress: () => copy(r.changeID8) },
                [changeLabel(r.changeID, r.changeID8.slice(r.changeID.length), "text-interactive", 12)]),
              r.current && small("@ working copy", "text-interactive"), small(revisionAge(r.timestamp)),
              ui.box({ grow: 1 }),
              context?.pending && ui.text("Loading unchanged lines…", { size: 11, color: "text-weak", shrink: true, truncate: true }),
              doc && totals(doc.counts),
            ]),
            ui.col({ w: "full", maxH: 120, scrollY: true }, [
              ui.text(r.description.trimEnd() || "No description", { size: 12, wrap: true, selectable: true }),
            ]),
          ]),
          !!q.error && feedback(q, ""),
          ui.row({ w: "full", grow: 1, minH: 0 }, [
            sidebar && ui.col({ key: "tree", w: width, h: "full", fill: "bg-base" }, [
              ui.row({ w: "full", h: 40, px: 8, gap: 4, align: "center" }, [
                ui.field({ editor: tab.filter, icon: "magnifying-glass", clearable: !!filter, placeholder: "Filter files",
                  keys: ["ArrowDown", "ArrowUp", "Enter", "Escape"], grow: 1, minW: 0 }),
                tool("file-tree", "Hide file tree (f)", toggleFiles),
              ]),
              view.Memo("review-files", version, fileList),
            ]),
            sidebar && ui.row({ key: "divider", w: 5, h: "full", cursor: "col-resize", justify: "center", hover: "surface-hover",
              help: "Drag to resize file tree; double-click to reset", onDrag: e => {
                if (e.phase !== "move") return
                tab.width = Math.min(props.width - 240, Math.max(140, width + (e.dx ?? 0)))
                changed.Fire()
              }, onPress: e => { if (twice(key, e)) { tab.width = 240; changed.Fire() } } },
              [ui.box({ w: 1, h: "full", fill: "border-weak" })]),
            ui.col({ key: "diff", grow: 1, minW: 0, h: "full", clip: true }, [
              ui.frame({ key: sidebar ? "tools" : "tools-with-tree-toggle",
                direction: "row", align: "center", w: "full", minH: 40, wrap: true, px: 8, py: 4, gap: 4, fill: "surface-1",
                border: "border-weak", borderSides: [0, 0, 1, 0] }, [
                !sidebar && props.width >= 385 && tool("file-tree", "Show file tree (f)", toggleFiles),
                tool("arrow-left", "Previous file (h)", () => choose(previous), !previous),
                tool("arrow-right", "Next file (l)", () => choose(next), !next),
                index >= 0 && props.width - (sidebar ? width : 0) > 470 && small(`${index + 1} / ${matches.length}`),
                ui.box({ grow: 1 }),
                active && data.workingCopySource ? tool("file-document", "Peek source (o)", () => source(s, active, 1)) : null,
                tool("refresh", "Refresh diff (r)", () => q.refresh(), q.pending),
                tool(tab.expanded ? "collapse" : "expand", tab.expanded ? "Hide unchanged lines (e)" : "Show unchanged lines (e)",
                  toggleContext, !doc || !!prefs.multi, tab.expanded && !prefs.multi),
                tool("bullet-list", "Multi-file mode (c)", toggleMulti, !doc, prefs.multi),
                ui.segmented({ value: mode, items: [
                  { id: "unified", icon: "unified", label: "Unified diff (t)" },
                  { id: "split", icon: "split", label: "Split diff (t)" },
                ], onChange: e => patch({ split: e.value === "split" }) }),
              ]),
              hunk && ui.row({ key: "hunk", ...instant, w: "full", h: 24, align: "center", px: 12 }, [
                small(`Hunk ${position + 1}/${hunks.length}`),
              ]),
              !!context?.error && feedback(context, ""),
              viewer ?? hint("This revision has no file changes."),
            ]),
          ]),
        ])
    },
  })
  return { open, source }
}
