import ui = require("@rune/ui")
import type { TreeCommit, TreeHistory } from "../../src/features/jj/tree/model"
import { graphRowID, type GraphRow } from "../../src/features/jj/tree/layout"
import { button, feedback, hint, routeServer, scope, type Host, type Location } from "../host"
import { doublePress, instant, small, snapLayout, tool, toolSize } from "../controls"
import type { OpenDiff } from "../diff"
import { cursorIndex, geometry, isRoot, logView, presets, rebaseProblem, relatives, short, subject, target } from "./model"
import { confirmRebase, help, setupRevisionMenu, rowCommands, type ActionsFor } from "./commands"
import { cap, fileRow, headerSpacing, hover, palette, previewPane, quick, revisionRow, rowHeight, strip, workspaceProgress } from "./view"
import { previews, type Preview } from "./preview"
import { setupRevset } from "./revset"
import { cleaning, cleanup, setupSessionCleanup } from "./workspaces"

const start = { directory: "", revset: "", recent: [] as string[], selected: "", preview: true, below: false, ratio: .47, limit: 100 }
type State = typeof start & { restore?: { from: string; commitID: string } }
type Local = {
  sessionId?: string
  scope: string
  search: boolean
  filter: Editor
  connection: Connection
  pin?: TreeCommit
  source?: TreeCommit
  file?: string
  lastPreview?: { row: TreeCommit; key: string }
  graph?: { data: TreeHistory; query: string; view: ReturnType<typeof logView> }
}

export function setupLog(h: Host, open: OpenDiff, actionsFor: ActionsFor, commit: (s: Location) => void) {
  const { ctx } = h
  const { Sessions, Store, Layout, Toast, System, Dialog, Composer, App, Servers, Windows, Commands } = ctx.services
  const store = Store.SessionValue<State>("log", start)
  const preview = previews(h)
  const openMenu = setupRevisionMenu(h)
  const revsetPicker = setupRevset(h)
  const changed = ctx.CreateSignal()
  const twice = doublePress()
  const focus = () => Layout.Focus("jello-log")
  let home: Location | undefined
  let homeState = start
  function close() {
    cancelActivation()
    local?.connection.Disconnect()
    local = undefined
    preview.clear()
    home = undefined
  }
  function browse(props: HomeSlotProps = {}) {
    const route = App.Route()
    const serverId = routeServer(props.server || route.server || Servers.Current())
    const directory = props.directory || route.directory || (route.kind === "draft" && Composer.Directory())
    if (!serverId || !directory || (route.kind !== "draft" && route.kind !== "home"))
      return Toast.Info("Choose a project directory to view JJ Log.")
    close()
    home = { serverId, directory, kind: route.kind }
    homeState = { ...start, directory }
    h.invalidate(home, "jj:log:")
    Dialog.Open("jj-log-home")
    task.defer(focus)
  }
  ctx.AddSlot({ id: "draft-log", at: "new-session.composer.after", render(_view, props) {
    return ui.row({ w: "full", justify: "center", gap: 6, py: 4 }, [
      ui.button({ text: "JJ Log", size: "small", icon: "outline-list-changelog", variant: "ghost",
        help: "Open JJ Log (⌘⇧J)", onPress: () => browse(props) }),
      ui.button({
        text: "Choose worktree", size: "small", icon: "branch", variant: "ghost",
        help: "Select an existing worktree for this draft",
        onPress: () => {
          if (!Commands.Run("session.location.select")) Toast.Info("Open JJ Log and choose Open workspace draft on a revision.")
        },
      }),
    ])
  } })
  let pendingBlur: Connection | undefined
  let activating: string | undefined
  function cancelActivation() {
    pendingBlur?.Disconnect()
    pendingBlur = undefined
    activating = undefined
  }
  const show = () => {
    const s = Sessions.Routed()
    if (!s) return browse()
    cancelActivation()
    // Opening directly from the composer leaves Rune's tab strip in quiet
    // mode. Select the tab first, then activate its pane once the log owns
    // the keyboard. Neither step needs to wait for the remote log read.
    const fromComposer = Composer.Focused()
    if (fromComposer) pendingBlur = Composer.FocusChanged.Once(focused => {
      pendingBlur = undefined
      if (focused || !h.current(s) || Layout.PanelState("jj-log") !== "visible" || Layout.RegionFocused()) return
      activating = s.id
      Layout.OpenPanel("jj-log", { sessionId: s.id, mode: "open" })
    })
    Layout.OpenPanel("jj-log", { sessionId: s.id, mode: fromComposer ? "select" : "open" })
  }
  const command = { title: "Open JJ Log", group: "JJ", run: show } as const
  ctx.AddCommand({ ...command, id: "jj.log", bind: "mod+shift+j", editable: true, slash: { name: "jjui" } })
  for (const name of ["jj", "tree"])
    ctx.AddCommand({ ...command, id: `jj.log.${name}`, hidden: true, slash: { name } })
  const get = (s: Location): State => {
    if (!s.id) return homeState
    const stored = store.Get(s.id)
    return stored.directory === s.directory ? { ...start, ...stored } : { ...start, directory: s.directory }
  }
  let local: Local | undefined
  function create(s: Location): Local {
    const filter = ctx.CreateEditor()
    const connection = filter.KeyPressed.Connect(key => {
      if (local !== state || !h.current(s)) return
      if (key === "Escape") {
        state.search = false
        filter.SetText("")
        changed.Fire()
      }
      focus()
    })
    const state: Local = { sessionId: s.id, scope: scope(s), search: false, filter, connection }
    return state
  }
  const keyFor = (revset: string) => `jj:log:${JSON.stringify(revset)}`
  function restore(saved: State, main: Session, from: string, commitID: string, selected = commitID) {
    // The old revset can refer to the removed workspace. Restore the actual
    // revision, even when it was implicitly selected as the old @.
    store.Set(main.id, { ...saved, directory: main.directory, revset: "", selected, restore: { from, commitID } })
    h.drop(main, keyFor(""))
  }
  setupSessionCleanup(h, (source, main, commitID) => restore(get(source), main, source.directory, commitID))
  ctx.AddDialog({ id: "jj-log-home", title: "JJ Log", size: "x-large", onDismiss: close, render(view) {
    if (!home || !h.current(home)) return hint("The selected project changed. Reopen JJ Log.")
    const bounds = Windows.ParentBounds()
    return renderLog(view, home, Math.max(280, Math.min(1024, (bounds?.width ?? 1024) - 64)),
      Math.max(220, Math.min(760, (bounds?.height ?? 800) - 80)))
  } })
  ctx.AddPanel({ id: "jj-log", title: "JJ Log", description: "",
    icon: "outline-list-changelog", wide: true, width: 920, fallback: true,
    mobile: { title: "JJ Log", icon: "outline-list-changelog", order: 50, kind: "menu" },
    onFocus(props) {
      const s = Sessions.Routed()
      if (!s || s.id !== props.sessionId) return
      // Activating the already selected pane fires onFocus a second time.
      if (activating !== s.id) h.invalidate(s, keyFor(get(s).revset))
      activating = undefined
      if (!props.restored) task.defer(focus)
    },
    onClose(props) {
      if (local?.sessionId !== props.sessionId) return
      close()
    },
    render(view, props) {
      const s = Sessions.Routed()
      if (!s || !props.active || s.id !== props.sessionId) return
      // Don't refresh or offer actions in the removed directory while the
      // native session.moved event is still travelling to this window.
      const stored = store.Get(s.id)
      if (stored.restore?.from === s.directory) return workspaceProgress(view, "Moving session to main…", stored.directory)
      return renderLog(view, s, props.width, props.height)
    },
  })
  function renderLog(view: View, s: Location, width: number, height: number) {
      const working = h.working(s)
      // A move event can arrive before removal. Don't load main's old graph
      // or expose actions on the disappearing workspace in the meantime.
      if (working === cleaning) return workspaceProgress(view, cleaning)
      if (local?.scope !== scope(s)) {
        local?.connection.Disconnect()
        local = create(s)
      }
      const tab = local
      const saved = get(s)
      const browsingFiles = tab.file !== undefined
      const theme = palette(view.dark)
      const update = (patch: Partial<State> = {}) => {
        if (local !== tab || !h.current(s)) return
        // The header, virtual rows and footer all change together. Animating
        // them independently lets old rows and shortcuts overlap the new ones.
        const previewChanged = patch.preview !== undefined && patch.preview !== saved.preview
        if (previewChanged || browsingFiles !== (tab.file !== undefined)) snapLayout(Layout)
        if (Object.keys(patch).length) {
          if (s.id) {
            const next = { ...get(s), ...patch }
            if (patch.selected !== undefined || patch.revset !== undefined) delete next.restore
            store.Set(s.id, next)
          } else homeState = { ...homeState, ...patch }
        }
        changed.Fire()
      }
      const { revset, limit } = saved
      const history = h.read<TreeHistory>(s, keyFor(revset), async () => {
        const result = await h.jj<TreeHistory>(s, "log", { limit, revset })
        // A surviving change may be outside main's first page. If necessary,
        // reveal it beside @ without scanning history or reviving a hidden commit.
        if (!s.id || !saved.restore) return result
        const next = get(s)
        const { commitID } = saved.restore
        if (next.restore?.commitID !== commitID || next.revset !== revset) return result
        const found = result.commits.find(c => c.commitID === commitID || graphRowID(c) === saved.selected)
        if (found || revset) {
          delete next.restore
          next.selected = found ? graphRowID(found) : ""
          if (!found) next.revset = ""
        } else {
          next.revset = `@ | (present(commit_id(${commitID})) & ::visible_heads())`
          h.drop(s, keyFor(next.revset))
        }
        store.Set(s.id, next)
        return result
      }, 15)
      const data = history.data
      const query = tab.search ? tab.filter.Text().trim() : ""
      if (data && (tab.graph?.data !== data || tab.graph.query !== query))
        tab.graph = { data, query, view: logView(data.commits, query) }
      const { rows, lanes } = data && tab.graph ? tab.graph.view : { rows: [], lanes: 1 }
      const index = cursorIndex(rows, saved.selected)
      const selected = rows[index]
      const active = selected?.commit
      const source = tab.source
      const pin = tab.pin
      const base = pin?.commitID !== active?.commitID ? pin : undefined
      const issue = source && active ? rebaseProblem(source, active, data!.commits) : undefined
      const banner = !!(pin || source)
      const bodyHeight = height - 78 - (banner ? 38 : 0)
      const { vertical, extent, span, logWidth, minSize, maxSize } = geometry(width, bodyHeight, saved.below, saved.ratio)
      const direction = vertical ? "vertical" : "horizontal"
      // Swap both panes together so Desktop can't stretch the divider into a
      // rectangle. Reduced motion already snaps the layout and fades remounts.
      const splitKey = view.reducedMotion ? "with-preview" : `with-preview:${direction}`
      const showPreview = saved.preview && !!active && (!vertical || bodyHeight >= 244)
      const leftWidth = showPreview ? logWidth : width
      const detail = !!active && browsingFiles
      const canDescribe = !!active && !active.immutable && !isRoot(active) && !working && !source && !detail
      const needsPatch = active && (showPreview || detail) && (base || (!isRoot(active) && !active.empty))
      if (!needsPatch) preview.stop()
      const patch: Preview = needsPatch ? preview.read(s, active.commitID, base?.commitID) : { key: "", files: [] }
      const fileIndex = detail ? Math.max(0, patch.files.findIndex(f => f.path === tab.file)) : -1
      const file = patch.files[fileIndex]
      // Keep the previous patch and its own heading together while moving
      // through uncached revisions. Never reuse it for comparisons or files.
      const ordinary = showPreview && !detail && !pin
      const last = tab.lastPreview
      const held = ordinary && patch.pending && last ? preview.previous(last.key) : undefined
      const previewRow = held && last ? last.row : active
      const displayed = preview.display(held ?? patch, file, showPreview)
      const scrollActions = displayed.doc?.scrollActions(view.reducedMotion) ?? []
      if (!held) tab.lastPreview = ordinary && patch.doc ? { row: active, key: patch.key } : undefined
      const version = JSON.stringify([tab.scope, store.Version(), changed.Version(), history.version, history.pending,
        history.error, preview.version(), tab.filter.Version(), working, s.id && s.busy, view.dark, width, height, splitKey, patch.key, patch.pending])

      const copy = (value: string) => { System.CopyText(value); Toast.Success("Copied to clipboard") }
      const refresh = () => { history.refresh(); if (patch.error) preview.retry(patch.key) }
      const more = () => {
        if (data?.hasMore && !history.pending && limit < 2000) {
          update({ limit: Math.min(2000, limit + 100) })
          history.refresh()
        }
      }
      const clearSearch = () => { tab.search = false; tab.filter.SetText("") }
      const search = () => {
        tab.file = undefined
        tab.search = true
        update()
        task.defer(() => { tab.filter.Focus(); tab.filter.SelectAll() })
      }
      const apply = (expr: string, selected = saved.selected) => {
        clearSearch()
        tab.file = tab.source = undefined
        const recent = presets.some(([, value]) => value === expr) ? saved.recent
          : [expr, ...saved.recent.filter(r => r !== expr)].slice(0, 4)
        for (const old of saved.recent) if (!recent.includes(old)) h.drop(s, keyFor(old))
        h.invalidate(s, keyFor(expr))
        update({ revset: expr, recent, selected, limit: expr === revset ? limit : start.limit })
        task.defer(focus)
      }
      const editRevset = () => revsetPicker(s, revset, saved.recent, apply)
      const go = (row: GraphRow) => {
        tab.file = undefined
        update({ selected: row.id })
        focus()
      }
      const jump = () => {
        const wc = data?.commits.find(c => c.current)
        if (!wc) { apply("@ | @-", ""); return }
        clearSearch()
        tab.file = undefined
        update({ selected: graphRowID(wc) })
        focus()
      }
      const related = async (parent: boolean) => {
        if (!selected) return
        const list = relatives(rows, selected, parent)
        if (!list.length) return Toast.Info(`No ${parent ? "parent" : "child"} in this view.`)
        if (list.length === 1) return go(list[0])
        const choice = await Dialog.SelectAsync({ title: parent ? "Jump to parent" : "Jump to child",
          options: list.map(r => ({ value: r.id, label: subject(r.commit), description: short(r.commit) })) })
        const row = list.find(r => r.id === choice)
        if (row && h.current(s)) go(row)
      }
      const move = (to: number) => {
        if (detail) {
          const next = patch.files[Math.max(0, Math.min(to, patch.files.length - 1))]
          if (next) {
            if (next !== file) snapLayout(Layout)
            tab.file = next.path
            update()
            focus()
          }
        } else {
          const next = rows[Math.max(0, Math.min(to, rows.length - 1))]
          if (next) go(next)
          if (to >= rows.length && to !== Infinity) more()
        }
      }
      const back = () => {
        if (detail) tab.file = undefined
        else if (tab.search) clearSearch()
        else if (source) tab.source = undefined
        else if (pin) tab.pin = undefined
        else if (revset) return apply("")
        else if (!s.id) { close(); return Dialog.Close() }
        update()
        focus()
      }
      const togglePreview = () => { update({ preview: !saved.preview }); focus() }
      const position = () => { update({ below: !saved.below, preview: true }); focus() }
      const setRatio = (value: number) => update({ ratio: Math.min(.8, Math.max(.2, value)), preview: true })
      const files = (row: TreeCommit) => {
        if (detail) return back()
        tab.file = ""
        update({ selected: graphRowID(row), preview: true })
        focus()
      }
      const diff = (row: TreeCommit, path?: string) => {
        if (!s.id) {
          update({ selected: graphRowID(row), preview: true })
          return focus()
        }
        const from = pin && pin.commitID !== row.commitID ? pin : undefined
        if (!isRoot(row) || from) open(s, target(s.directory, row, from, path))
      }
      const mark = (row: TreeCommit) => {
        if (source) return
        tab.pin = pin?.commitID === row.commitID ? undefined : row
        tab.file = undefined
        update({ selected: graphRowID(row), preview: true })
        focus()
      }
      const startRebase = (row: TreeCommit) => {
        tab.pin = tab.file = undefined
        tab.source = row
        update({ selected: graphRowID(row) })
        focus()
      }
      const rebase = async () => {
        if (!source || !active || issue || working || history.error) return
        if (await confirmRebase(h, s, source, active)) {
          tab.source = undefined
          clearSearch()
          update({ selected: graphRowID(source) })
          Toast.Success(`Rebased ${short(source)} onto ${short(active)}`)
        }
      }
      const actions = actionsFor(s, data?.commits ?? [], () => {
        clearSearch()
        tab.pin = tab.file = undefined
        update({ selected: "", revset: "", limit: start.limit })
      })
      const commandsFor = (row: TreeCommit) => rowCommands(h, s, row, actions, {
        canonical: data?.canonical,
        cleanup: (root, name) => cleanup(h, s, root, name, row.commitID, data?.canonical, main => {
          // Discard any in-flight pre-removal result. The next render shows
          // the loading state until the new graph is available.
          if (!main) return h.drop(s, keyFor(get(s).revset))
          restore(saved, main, root, row.commitID, graphRowID(row))
        }),
        pinned: pin?.commitID === row.commitID, compare: !!pin && pin.commitID !== row.commitID, rebasing: !!source,
        files: () => files(row), diff: () => diff(row, file?.path), pin: () => mark(row), rebase: () => startRebase(row),
        commit: () => commit(s), copy,
      })
      const menuCommands = active ? commandsFor(active) : []
      const targets = menuCommands.filter(c => c.cleanup)
      const commands = targets.length > 1 ? [
        ...menuCommands.filter(c => !c.cleanup),
        { title: "Cleanup Workspace…", key: "shift+x", icon: "close" as const, disabled: working,
          run: () => openMenu(s, targets) },
      ] : menuCommands
      const assistance = () => help(h, s, active, detail ? [
        { title: s.id ? "Open in JJ Diff" : "Show preview", key: "d / Enter", icon: "split", run: () => diff(active, file?.path) },
        { title: "Return to revisions", key: "h / ←", icon: "arrow-left", run: back },
      ] : commands, [
        { title: "Next row", key: "j / ↓", icon: "chevron-down", run: () => move((detail ? fileIndex : index) + 1) },
        { title: "Previous row", key: "k / ↑", icon: "arrow-up", run: () => move((detail ? fileIndex : index) - 1) },
        ...scrollActions,
        { title: "Jump to parent", key: "Shift+J", icon: "branch", run: () => related(true) },
        { title: "Jump to child", key: "Shift+K", icon: "branch", run: () => related(false) },
        { title: "Jump to working copy", key: "@", icon: "status", run: jump },
        { title: "Search loaded revisions", key: "/", icon: "magnifying-glass", run: search },
        { title: "Edit revset", key: "Shift+L", icon: "code", run: editRevset },
        { title: "Toggle bookmarks", key: "b", icon: "branch", run: () => apply(revset === "bookmarks()" ? "" : "bookmarks()") },
        { title: "Toggle preview", key: "p", icon: "eye", run: togglePreview },
        { title: "Move preview", key: "Shift+P", icon: "layout-bottom", run: position },
        { title: "Enlarge preview", key: "Ctrl+H", icon: "layout-right", run: () => setRatio(extent / span - .05) },
        { title: "Shrink preview", icon: "layout-right", run: () => setRatio(extent / span + .05) },
        { title: "Reset split", icon: "split", run: () => setRatio(start.ratio) },
        { title: "Refresh log", key: "Ctrl+R", icon: "refresh", run: refresh },
        { title: "Back / clear mode", key: "Esc", icon: "arrow-left", run: back },
      ])
      const keys = ["j", "k", "ArrowUp", "ArrowDown", "Home", "End", "PageDown", "PageUp", "shift+j", "shift+k",
        "ArrowRight", "ArrowLeft", "h", "l", "Enter", "p", "shift+p", "ctrl+h", "Escape", "ctrl+r",
        "/", "shift+/", "?", "F1", "@", "shift+2", "shift+l", "b", "alt+d", "shift+d", "Space", "d",
        ...scrollActions.map(a => a.key), ...commands.flatMap(c => c.key ? [c.key] : [])]
      const keypress = async (e: UiEvent) => {
        const key = e.keyName ?? ""
        const scroll = scrollActions.find(a => a.key === key)
        if (scroll) return scroll.run()
        const at = detail ? fileIndex : index
        const page = Math.max(1, Math.floor(((showPreview && vertical ? extent : bodyHeight) - 36) / (detail ? 43 : rowHeight)))
        if (key === "Escape" || key === "h" || key === "ArrowLeft") return back()
        if (key === "j" || key === "ArrowDown") return move(at + 1)
        if (key === "k" || key === "ArrowUp") return move(at - 1)
        if (key === "Home") return move(0)
        if (key === "End") return move(Infinity)
        if (key === "PageUp" || key === "PageDown") return move(at + (key === "PageDown" ? page : -page))
        if (key === "p") return togglePreview()
        if (key === "shift+p") return position()
        if (key === "ctrl+h") return setRatio(extent / span - .05)
        if (key === "ctrl+r") return refresh()
        if (key === "?" || key === "shift+/" || key === "F1") return assistance()
        if (key === "/") return search()
        if (key === "@" || key === "shift+2") return jump()
        if (key === "shift+l") return editRevset()
        if (key === "b") return apply(revset === "bookmarks()" ? "" : "bookmarks()")
        if (!active) return
        if (key === "shift+j" || key === "shift+k") return related(key === "shift+j")
        if (detail) {
          if (["d", "Enter", "l", "ArrowRight"].includes(key)) diff(active, file?.path)
          return
        }
        if (key === "alt+d") return base ? diff(active) : mark(active)
        if (key === "Enter" && source) return rebase()
        const action = commands.find(c => c.key === (key === "ArrowRight" ? "l" : key === "shift+d" ? "Enter" : key))
        if (action?.disabled) return Toast.Info(action.disabled)
        await action?.run()
      }

      const repo = s.directory.split(/[\\/]/).filter(Boolean).pop() || s.directory
      const toolbar = () => ui.frame({ direction: "row", w: "full", h: 44, align: "center", ...headerSpacing,
        border: "border-weak", borderSides: [0, 0, 1, 0], fill: "surface-1" }, [
        width > 520 && ui.row({ align: "center", gap: 7, px: 4, maxW: width * .24, help: s.directory }, [
          ui.icon("branch", { size: 16, color: theme.accent }),
          ui.text(repo, { size: 13, weight: "semibold", shrink: true, truncate: true }),
        ]),
        tab.search ? ui.field({ grow: 1, minW: 0, editor: tab.filter, icon: "magnifying-glass", clearable: true,
          placeholder: "Find by description, ID, author, bookmark or workspace", keys: ["ArrowDown", "Escape"], onSubmit: focus })
          : ui.row({ h: 28, grow: 1, minW: 0, align: "center", gap: 7, px: 8, radius: 6, fill: "bg-base",
            border: "border-weak", ...hover, help: "Edit revset (Shift+L)", onPress: editRevset }, [
            width > 380 && ui.text("revset", { size: 11, mono: true, color: theme.accent }),
            ui.text(revset || "Default log", { size: 12, mono: !!revset, truncate: true, grow: 1 }),
            ui.icon("chevron-down", { size: 13, color: "icon-weak" }),
          ]),
        tab.search ? tool("close", "Clear search", () => { clearSearch(); update(); focus() }) : tool("magnifying-glass", "Search revisions (/)", search),
        tool("refresh", "Refresh log (Ctrl+R)", refresh, history.pending || !!working),
        tool(vertical ? "layout-bottom" : "layout-right", "Toggle preview (p)", togglePreview, false, saved.preview),
        width >= 730 && tool(vertical ? "layout-right" : "layout-bottom", "Move preview (Shift+P)", position),
        width > 445 && tool("help", "Actions and shortcuts (?)", assistance),
        !s.id && tool("close", "Close JJ Log", () => { close(); Dialog.Close() }),
      ])
      const mode = () => ui.row({ key: "mode", ...quick, h: 38, w: "full", align: "center", ...headerSpacing, fill: theme.marked }, [
        ui.icon("fork", { size: 14, color: theme.gold }),
        ui.text(source ? "Rebase" : "Base", { size: 12, weight: "semibold", color: theme.gold }),
        ui.text(short((source ?? pin)!), { mono: true, size: 12, color: theme.gold, help: subject((source ?? pin)!) }),
        ui.text(source ? issue ?? `onto ${active ? short(active) : "…"}` : base && active ? `→  ${short(active)}` : "Select another revision",
          { size: 12, grow: 1, truncate: true }),
        width > 600 && !issue && ui.text(subject((source ?? pin)!), { maxW: width * .46, truncate: true, size: 12, color: "text-base" }),
        source && ui.button({ text: "Rebase…", size: "small", onPress: rebase, disabled: !active || !!issue || !!working || !!history.error }),
        tool("close", source ? "Cancel rebase" : "Clear comparison", () => { tab.source = tab.pin = tab.file = undefined; update(); focus() }),
      ])
      const list = () => ui.col({ key: detail ? "files" : "revisions", ...instant,
        grow: 1, w: "full", minH: 0, clip: true }, [
        detail ? strip([tool("arrow-left", "Back to log (h)", back), ui.text("Changed files", { size: 12, weight: "semibold" }),
          small(String(patch.files.length)), ui.box({ grow: 1 }), small(short(active), theme.accent)])
          : strip([ui.text("Revisions", { size: 12, weight: "semibold" }),
            small(`${rows.length}${data?.hasMore ? "+" : ""}`), ui.box({ grow: 1 }),
            history.pending && !!data && small("Updating…"),
            !!data && ui.button({ ...toolSize, text: "@", label: "Jump to working copy", help: "Jump to working copy (@)",
              variant: "ghost", onPress: jump }),
            active && !source && tool("plus-small", "New change (n)", () => actions.find(a => a.id === "new")!.run(active), !!working),
            active && !source && !s.id && tool("branch-out", "New workspace draft (w)", () => commands.find(c => c.key === "w")?.run(), !!working),
            active && ui.iconButton({ ...toolSize, key: "log-actions", icon: "outline-dots", label: "Revision actions",
              help: "Revision actions", onPress: () => openMenu(s, menuCommands) }),
          ]),
        (!data || !!history.error) && ui.col({ w: "full", pad: 10, maxH: 160, scrollY: true }, [
          feedback(history, saved.restore ? "Restoring revision in JJ log…" : "Reading JJ log…"),
          !!history.error && !!revset && button("Reset revset", () => apply("")),
        ]),
        data && !rows.length && ui.col({ w: "full", pad: 12, gap: 6 }, [
          hint(query ? "No matches in loaded revisions." : "No revisions in this log."),
          button(query ? "Clear search" : "Edit revset", query ? back : editRevset),
        ]),
        detail && !file && ui.col({ pad: 12, gap: 6, w: "full" }, [
          hint(patch.pending ? "Loading files…" : patch.error || "No file changes."),
          !!patch.error && button("Open JJ Diff", () => diff(active)),
        ]),
        detail && file && ui.virtualList({ key: `log-files:${patch.key}`, count: patch.files.length, grow: 1,
          w: "full", version, estimatedRowHeight: 43, scrollToIndex: fileIndex, renderRow: i =>
            fileRow(patch.files[i], fileIndex === i, leftWidth, theme, e => {
              if (twice(`${patch.key}:${i}`, e)) return diff(active, patch.files[i].path)
              move(i)
            }) }),
        !detail && !!rows.length && ui.virtualList({ key: `log-rows:${tab.scope}`, count: rows.length,
          estimatedRowHeight: rowHeight, grow: 1, w: "full", version, scrollToIndex: index,
          rowKey: i => rows[i].id, renderRow: i => {
            const row = rows[i], c = row.commit
            const marker = source?.commitID === c.commitID ? "Source" : source && row === selected ? "Onto"
              : pin?.commitID === c.commitID ? "Base" : ""
            return revisionRow(row, rows[i - 1], lanes, selected.lane, leftWidth, theme, selected === row, marker,
              e => {
                if (e.mod && !source) return mark(c)
                const double = twice(tab.scope + c.commitID, e)
                go(row)
                if (double) diff(c)
              },
              e => { go(row); return openMenu(s, commandsFor(c), e) })
          } }),
        !detail && data?.hasMore && button(limit >= 2000 ? "2,000 loaded · narrow the revset" : "Load 100 more", more,
          limit >= 2000 || history.pending),
      ])
      const footer = () => ui.frame({ key: "footer", direction: "row", align: "center", w: "full", gap: 6, h: 34, px: 9, clip: true,
        fill: "surface-1", border: "border-weak", borderSides: [1, 0, 0, 0] }, [
        !!working && small(working, theme.gold),
        !working && cap("j k", "Move", () => move((detail ? fileIndex : index) + 1)),
        !working && (detail || source || !!pin || tab.search) && cap("Esc", "Back", back),
        !working && !detail && !source && !pin && active && width > 405 && cap("Space", "Compare", () => mark(active)),
        !working && !detail && !source && active && width > 510 && cap("l", "Files", () => files(active)),
        !working && !!s.id && active && (base || !isRoot(active)) && width > 320 && cap("d", "Diff", () => diff(active, file?.path)),
        !working && !s.id && !detail && !source && active && cap("w", "New workspace", () => commands.find(c => c.key === "w")?.run()),
        canDescribe && width > 640 && cap("Enter", "Describe", () => commands.find(c => c.key === "Enter")?.run()),
        canDescribe && width > 745 && cap("r", "Rebase", () => startRebase(active)),
        source && !detail && !working && !issue && active && width > 470 && cap("Enter", "Review rebase", rebase),
        ui.box({ grow: 1 }),
        width > 575 && active && (!detail || file) && small(detail ? `${fileIndex + 1} / ${patch.files.length}` : `${index + 1} / ${rows.length}`),
        cap("?", "Actions", assistance),
      ])
      // Desktop assigns the panel's root its own key. Keep the focus target
      // one level below it so Layout.Focus also works on keyboard-only opens.
      // Preview selection and folding don't invalidate the revision list.
      const rowsView = view.Memo("log", version, list)
      return ui.col({ w: "full", h: "full" }, [
        ui.frame({ key: "jello-log", w: "full", h: "full", focusable: true,
          fill: "bg-base", keys: [...new Set(keys)], onKey: keypress }, [
          toolbar(), banner && mode(),
          ui.col({ key: splitKey, ...instant, w: "full", grow: 1, minH: 0 }, [
            showPreview ? ui.splitPane({ key: "log-preview", w: "full", grow: 1, minH: 0, label: "Resize preview",
              dir: direction, size: extent, minSize, maxSize,
              onResize: e => { if (e.size !== undefined) setRatio(e.size / span) } }, [
              rowsView,
              previewPane(previewRow, base, displayed, file, theme, vertical && bodyHeight - extent < 320,
                vertical ? width : width - extent - 6,
                copy, () => files(previewRow), s.id ? () => diff(previewRow, file?.path) : undefined, () => preview.retry(patch.key),
                selected && relatives(rows, selected, true).length ? () => related(true) : undefined),
            ]) : ui.col({ key: "log-preview", w: "full", grow: 1, minH: 0 }, [
              // Match splitPane's first child so hiding the divider and
              // preview preserves the list's identity and scroll position.
              ui.col({ key: "split-first", w: "full", grow: 1, minH: 0 }, [rowsView]),
            ]),
          ]),
          footer(),
        ]),
      ])
  }
}
