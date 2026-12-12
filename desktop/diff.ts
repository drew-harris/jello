import ui = require("@rune/ui")
import { diffTabID, diffTabTitle, parseDiffTabID, rangeTitle, type DiffTarget } from "../src/features/jj/diff/tab"
import type { RevisionDiff } from "../src/features/jj/diff/server"
import { feedback, hint, scope, type Host } from "./host"
import { changeLabel, doublePress, small, tool, totals } from "./controls"
import { revisionAge } from "../src/features/jj/diff/time"
import { buildFileTree, type FileTreeNode } from "../src/features/jj/diff/tree"
import { setupRange } from "./range"
import { setupSource } from "./source"

type Review = Omit<RevisionDiff, "patch"> & { doc?: DiffDocument; files: DiffFile[]; tree: FileTreeNode[] }
interface ReviewTab {
  filter: Editor
  width: number
  expanded: boolean
  collapsed: Set<string>
  context?: string
}
export type OpenDiff = (s: Session, target: DiffTarget) => void

export function setupDiff(h: Host) {
  const { Diff, Layout, Sessions, System, Toast } = h.ctx.services
  const source = setupSource(h)
  const requested = new Map<string, string>()
  const changed = h.ctx.CreateSignal()
  const tabs = new Map<string, ReviewTab>()
  const twice = doublePress()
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
  }
  const picker = setupRange(h, open)
  function query(s: Session, id: string, target: DiffTarget) {
    return h.read<Review>(s, "jj:" + id, async old => {
      const { patch, ...update } = await h.jj<RevisionDiff>(s, "diff", {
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
      const doc = patch ? Diff.FromPatch(patch) : undefined
      const path = requested.get(scope(s) + id) || old?.doc?.Active()
      if (path && doc) doc.Focus(path)
      const files = doc?.Files() ?? []
      return { ...update, doc, files, tree: buildFileTree(files.map(f => ({ name: f.path }))) }
    }, value => value?.revision.current || target.startID || target.baseID || target.againstMain ? 3 : 0,
    value => value.doc?.Close())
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
      const context = tabs.get(scope(s) + props.instance)?.context
      if (context) h.drop(s, context)
      tabs.delete(scope(s) + props.instance)
      h.drop(s, "jj:" + props.instance)
    },
    onFocus: props => {
      const s = Sessions.Routed()
      if (s && s.id === props.sessionId && props.instance) {
        h.invalidate(s, "jj:" + props.instance)
        task.defer(() => Layout.Focus("jello-review"))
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
      const tab: ReviewTab = tabs.get(key) ?? { filter: h.ctx.CreateEditor(), width: 240, expanded: false, collapsed: new Set<string>() }
      tabs.set(key, tab)
      const file = requested.get(key)
      if (doc && file) {
        requested.delete(key)
        task.defer(() => { if (q.data?.doc === doc) doc.Focus(file) })
      }
      const active = doc?.Active() ?? data?.files[0]?.path
      const prefs = h.prefs.Get()
      if (!data) return feedback(q, "Loading revision diff…")
      const { revision: r, files, tree, baseCommitID } = data
      // A git patch contains only the context supplied by JJ. Fetch the full
      // file lazily, pinned to the same snapshots, and keep the patch visible.
      const contextKey = tab.expanded && !prefs.multi && active
        ? "context:" + JSON.stringify([id, r.commitID, baseCommitID, active]) : undefined
      if (tab.context && tab.context !== contextKey) h.drop(s, tab.context)
      tab.context = contextKey
      const context = contextKey ? h.read(s, contextKey, async () => {
        const { patch } = await h.jj<{ patch: string }>(s, "diffContext", { commitID: r.commitID, path: active, baseCommitID })
        if (!patch) throw new Error("No file context available.")
        return Diff.FromPatch(patch)
      }, 0, handle => handle.Close()) : undefined
      const filter = tab.filter.Text()
      const width = Math.min(tab.width, Math.max(120, props.width - 250))
      const sidebar = prefs.files && props.width >= 385
      const patch = (update: Partial<typeof prefs>) => h.prefs.Set({ ...h.prefs.Get(), ...update })
      const toggleFiles = () => patch({ files: !prefs.files })
      const toggleMulti = () => patch({ multi: !prefs.multi })
      const select = (path?: string) => {
        if (!path || !doc || !h.current(s)) return
        doc.Focus(path)
        for (const folder of tab.collapsed) if (path.startsWith(folder + "/")) tab.collapsed.delete(folder)
        Layout.Focus("jello-review")
        changed.Fire()
      }
      const index = files.findIndex(f => f.path === active)
      const mode = prefs.split ? "split" : "unified"
      const version = JSON.stringify([key, q.version, q.pending, q.error, doc?.Version(), active, r.current, data.workingCopySource,
        contextKey, context?.version, context?.pending, context?.error,
        tab.filter.Version(), h.prefs.Version(), changed.Version(), props.width])
      function fileList() {
        const rows: { node: FileTreeNode; depth: number }[] = []
        function add(nodes: FileTreeNode[], depth: number) {
          for (const node of nodes) {
            rows.push({ node, depth })
            if (node.children.length && (filter || !tab.collapsed.has(node.path))) add(node.children, depth + 1)
          }
        }
        add(filter ? buildFileTree(files.map(f => ({ name: f.path })), filter) : tree, 0)
        if (!rows.length) return small(files.length ? "No matching files" : "No file changes")
        return ui.virtualList({ w: "full", grow: 1, key: `files:${key}`, count: rows.length, version, estimatedRowHeight: 28,
          rowKey: i => rows[i].node.path, scrollToIndex: rows.findIndex(row => row.node.path === active),
          renderRow: i => {
            const { node, depth } = rows[i]
            const f = node.index === undefined ? undefined : files[node.index]
            const status = f?.status
            const kind = status === "added" ? "A" : status === "deleted" ? "D" : status === "renamed" ? "R" : "M"
            return ui.row({ w: "full", align: "center", h: 28, pl: 12 + Math.min(8, depth) * 12, pr: 12, gap: 7,
              selected: node.path === active, radius: 5, hover: "surface-hover", help: node.path,
              onPress: e => {
                if (f) {
                  if (e.mod && data?.workingCopySource) return source(s!, f.path, 1)
                  return select(f.path)
                }
                if (filter) return
                if (!tab.collapsed.delete(node.path)) tab.collapsed.add(node.path)
                changed.Fire()
              } }, [
              f ? ui.icon(`file:${node.name}`, { size: 16 })
                : ui.icon(!filter && tab.collapsed.has(node.path) ? "chevron-right" : "chevron-down", { size: 12, color: "text-weak" }),
              ui.text(node.name, { grow: 1, minW: 0, truncate: true, size: 12, color: f ? "text-strong" : "text-base" }),
              f && small(kind, kind === "A" ? "status-success" : kind === "D" ? "status-danger" : "text-interactive"),
            ])
          } })
      }
      return view.Memo("review", version, () =>
        ui.frame({ key: "jello-review", w: "full", h: "full", focusable: true, keys: ["f", "t", "c"],
          onKey: e => {
            if (e.keyName === "f") toggleFiles()
            if (e.keyName === "t") patch({ split: !prefs.split })
            if (e.keyName === "c") toggleMulti()
          } }, [
          ui.frame({ w: "full", px: 12, pt: 5, pb: 8, gap: 4, fill: "surface-1", border: "border-weak", borderSides: [0, 0, 1, 0] }, [
            ui.row({ align: "center", gap: 6 }, [picker(s, target), data.baseBranch && small(`vs ${data.baseBranch}`)]),
            ui.row({ w: "full", align: "center", gap: 10 }, [
              ui.row({ help: "Copy change ID", hover: "surface-hover", radius: 3, onPress: () => {
                System.CopyText(r.changeID8)
                Toast.Success("Copied to clipboard")
              } }, [changeLabel(r.changeID, r.changeID8.slice(r.changeID.length), "text-interactive", 12)]),
              r.current && small("@ working copy", "text-interactive"), small(revisionAge(r.timestamp)),
              ui.box({ grow: 1 }), doc && totals(doc.Totals()),
            ]),
            ui.col({ w: "full", maxH: 120, scrollY: true }, [
              ui.text(r.description.trimEnd() || "No description", { size: 12, wrap: true, selectable: true }),
            ]),
          ]),
          q.error && feedback(q, ""),
          ui.row({ w: "full", grow: 1, minH: 0 }, [
            sidebar && ui.col({ w: width, h: "full", fill: "bg-base" }, [
              ui.row({ w: "full", h: 40, px: 8, gap: 4, align: "center" }, [
                ui.field({ editor: tab.filter, icon: "magnifying-glass", clearable: !!filter, placeholder: "Filter files", grow: 1, minW: 0 }),
                tool("file-tree", "Hide file tree (f)", toggleFiles),
              ]),
              fileList(),
            ]),
            sidebar && ui.row({ w: 5, h: "full", cursor: "col-resize", justify: "center", hover: "surface-hover",
              help: "Drag to resize file tree; double-click to reset", onDrag: e => {
                if (e.phase !== "move") return
                tab.width = Math.min(props.width - 240, Math.max(140, width + (e.dx ?? 0)))
                changed.Fire()
              }, onPress: e => { if (twice(key, e)) { tab.width = 240; changed.Fire() } } },
              [ui.box({ w: 1, h: "full", fill: "border-weak" })]),
            ui.col({ grow: 1, minW: 0, h: "full" }, [
              ui.frame({ direction: "row", align: "center", w: "full", minH: 40, wrap: true, px: 8, py: 4, gap: 4, fill: "surface-1",
                border: "border-weak", borderSides: [0, 0, 1, 0] }, [
                !sidebar && props.width >= 385 && tool("file-tree", "Show file tree (f)", toggleFiles),
                tool("arrow-left", "Previous file", () => select(files[index - 1]?.path), index <= 0),
                tool("arrow-right", "Next file", () => select(files[index + 1]?.path), index >= files.length - 1),
                ui.box({ grow: 1 }),
                active && data.workingCopySource ? tool("file-document", "Peek source", () => source(s, active, 1)) : null,
                tool("refresh", "Refresh diff", () => q.refresh(), q.pending),
                tool(tab.expanded ? "collapse" : "expand", tab.expanded ? "Hide unchanged lines" : "Show unchanged lines", () => {
                  tab.expanded = !tab.expanded
                  changed.Fire()
                }, !doc || !!prefs.multi, tab.expanded && !prefs.multi),
                tool("bullet-list", "Multi-file mode (c)", toggleMulti, !doc, prefs.multi),
                ui.segmented({ value: mode, items: [
                  { id: "unified", icon: "unified", label: "Unified diff (t)" },
                  { id: "split", icon: "split", label: "Split diff (t)" },
                ], onChange: e => patch({ split: e.value === "split" }) }),
              ]),
              context && feedback(context, "Loading unchanged lines…"),
              doc ? ui.diffView({ key, diff: context?.data ?? doc, mode, expand: !!context?.data, list: false,
                file: prefs.multi ? undefined : active, w: "full", grow: 1 }) : hint("This revision has no file changes."),
            ]),
          ]),
        ]))
    },
  })
  return { open, source }
}
