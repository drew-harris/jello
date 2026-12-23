import ui = require("@rune/ui")
import { groups, identity, range, signature, slug, preview, type Stack, type Change, type StackWrite } from "../src/features/jj/stack/model"
import { button, feedback, hint, scope, type Host } from "./host"
import { doublePress, small, tool, totals } from "./controls"
import { files } from "./files"
import type { OpenDiff } from "./diff"

export function setupStack(h: Host, open: OpenDiff,
  edit: (s: Session, title: string, initial: string, save: (text: string) => Promise<unknown>) => void) {
  const { Sessions, Layout, Store, Dialog } = h.ctx.services
  const initial = { directory: "", selected: "", anchor: "", collapsed: [] as string[] }
  const saved = Store.SessionValue("stack", initial)
  const twice = doublePress()
  const changed = h.ctx.CreateSignal()
  let hovered = ""
  const hover = (id: string) => (e: UiEvent) => {
    if (!e.entered && hovered !== id) return
    hovered = e.entered ? id : ""
    changed.Fire()
  }
  h.ctx.AddCommand({ id: "jj.stack", title: "Open Stack", group: "JJ", section: "session", requiresSession: true,
    bind: "mod+alt+j", editable: true, slash: { name: "stack" }, run: () => Layout.OpenPanel("stack") })
  h.ctx.AddPanel({ id: "stack", title: "Stack", description: "", icon: "branch",
    onFocus() { task.defer(() => Layout.Focus("jello-stack")) },
    render(view, props) {
      const s = Sessions.Routed()
      if (!s || s.id !== props.sessionId || !props.active) return
      const q = h.read<Stack>(s, "jj:stack", () => h.jj(s, "stack"))
      const stack = q.data
      if (!stack) return feedback(q, "Loading stack…")
      const value = saved.Get(s.id)
      const state = value.directory === s.directory ? value : { ...initial, directory: s.directory }
      const update = (patch: Partial<typeof state>) => saved.Set(s.id, { ...state, ...patch })
      const rows = stack.changes
      const selected = rows.find(c => identity(c) === state.selected) ?? rows.find(c => c.current) ?? rows[0]
      const index = rows.indexOf(selected)
      const anchor = rows.findIndex(c => identity(c) === state.anchor)
      const busy = !!h.working(s)
      const disabled = busy || !!stack.warning || !selected || selected.immutable
      const groupID = `stack:${scope(s)}`
      const select = (row: Change, extend = false) => update({ selected: identity(row),
        anchor: extend ? state.anchor || identity(selected) : "" })
      const show = () => open(s, range(s.directory, stack, index, anchor < 0 ? index : anchor))
      const write = (op: StackWrite) => {
        preview(stack, op)
        return h.jj(s, "stackWrite", op)
      }
      const change = async (action: StackWrite["action"], row = selected, name = "") => {
        if (busy || !row || row.immutable || stack.warning) return
        const op = { action, commitID: row.commitID, name, expected: signature(stack) }
        const prefix = h.ctx.options.jjStackPrefix
        if (action === "describe") return edit(s, "Describe", row.description.trimEnd(), value => write({ ...op, value }))
        if (action === "create" || action === "rename") {
          const result = await Dialog.PromptAsync({ title: action === "create" ? "Start group" : "Rename bookmark",
            initial: name || slug(row, typeof prefix === "string" ? prefix : "") })
          if (!result) return
          if (action === "create") op.name = result
          else Object.assign(op, { value: result })
        }
        if ((action === "remove" || action === "abandon") && !await Dialog.ConfirmAsync({
          title: name ? `Forget ${name}?` : `Abandon ${row.changeID.slice(0, 8)}?`, destructive: true,
          body: name ? "Keeps the changes and untracks corresponding remotes locally." : row.description,
        })) return
        await h.act(s, "Updating stack…", async () => { await write(op) })
      }
      const keys: Record<string, StackWrite["action"]> = { n: "insert", m: "describe", e: "edit", a: "abandon", b: "create" }
      const current = rows.find(c => c.current)
      const currentFiles = current && !current.empty ? files(h, s, current, open) : undefined
      const version = JSON.stringify([scope(s), q.version, q.pending, q.error, busy, saved.Version(), currentFiles?.version, props.width, changed.Version()])
      const render = () => ui.frame({ key: "jello-stack", direction: "col", w: "full", h: "full", focusable: true,
        keys: ["j", "k", "ArrowUp", "ArrowDown", "shift+ArrowUp", "shift+ArrowDown", "Enter", "d", ...Object.keys(keys)],
        onKey: e => {
          const k = e.keyName ?? ""
          if (!selected) return
          if (k === "d" || k === "Enter") return show()
          if (keys[k]) return change(keys[k])
          const next = rows[index + (k === "j" || k.endsWith("Down") ? 1 : -1)]
          if (next) select(next, k.startsWith("shift+"))
        } }, [
        ui.frame({ direction: "row", w: "full", align: "center", px: 12, py: 6, gap: 6, wrap: true,
          border: "border-weak", borderSides: [0, 0, 1, 0] }, [
          ui.text("Stack", { size: 12, weight: "semibold", grow: 1 }),
          busy ? small("Saving…") : q.pending && small("Loading…"),
          button("JJ Log", () => Layout.OpenPanel("jj-log")),
          tool("refresh", "Refresh Stack", () => q.refresh(), q.pending || busy),
          button("+ Change", () => change("insert"), disabled),
        ]),
        anchor >= 0 && ui.row({ align: "center", gap: 6, px: 8 }, [
          button("Diff range", show), button("Clear range", () => update({ anchor: "" })),
        ]),
        q.error && feedback(q, ""),
        stack.warning && hint(stack.warning, "status-warning"),
        !rows.length && hint("No changes above the common ancestor. Start a new change in JJ Log."),
        ui.col({ grow: 1, w: "full", scrollY: true, px: 8, py: 4 }, [...groups(stack).flatMap(g => {
          const first = g.rows[0]
          const id = identity(first)
          const collapsed = state.collapsed.includes(id)
          const locked = !!stack.warning || busy || first.immutable || !g.name
          const key = groupID + ":group:" + id
          return [
            ui.frame({ w: "full", px: 6, py: 5, onHover: hover(key), border: "border-weak",
              borderSides: [g.start ? 1 : 0, 0, 0, 0], mt: g.start ? 6 : 0 }, [
              ui.row({ align: "center", w: "full", gap: 6, wrap: true }, [
                ui.dragItem({ group: groupID, data: g.name, disabled: locked, grow: 1, minW: 90 }, [
                  ui.row({ gap: 4, align: "center", py: 3, radius: 4, hover: "surface-hover", help: g.name || "Local WIP",
                    onPress: () => update({ collapsed: collapsed ? state.collapsed.filter(x => x !== id) : [...state.collapsed, id] }) }, [
                    ui.icon(collapsed ? "chevron-right" : "chevron-down", { size: 14 }),
                    ui.text(g.name || "Local WIP", { size: 12, weight: "semibold", truncate: true, shrink: true }),
                  ]),
                ]),
                small(`${g.rows.length} · on ${g.base}`), totals(g),
                button("Diff group", () => open(s, range(s.directory, stack, g.start, g.start + g.rows.length - 1, g.name || "Local WIP"))),
              ]),
              !locked && hovered === key && ui.row({ w: "full", justify: "end" }, [
                button("Rename", () => change("rename", first, g.name)),
                button("Remove bookmark", () => change("remove", first, g.name)),
              ]),
            ]),
            ...(!collapsed ? g.rows.map((row, j) => {
              const i = g.start + j
              const item = groupID + ":row:" + identity(row)
              const diff = () => open(s, range(s.directory, stack, i, i))
              const details = [row.empty && "empty", row.immutable && "locked", row.conflict && "conflict",
                row.divergent && "divergent", ...row.bookmarkLabels ?? []].filter(Boolean).join(" ")
              const chosen = selected === row || (anchor >= 0 && i >= Math.min(index, anchor) && i <= Math.max(index, anchor))
              return ui.dropZone({ group: groupID, disabled: busy || !!stack.warning || row.immutable,
                onDrop: e => { if (e.data) return change("move", row, e.data) } }, [
                ui.col({ w: "full", pl: 15, pr: 6, py: 5, radius: 5, hover: "surface-hover", onHover: hover(item),
                  fill: chosen ? "surface-selected" : undefined }, [
                  ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
                    ui.row({ grow: 1, minW: 120, gap: 6, py: 3, align: "center", help: `${row.description}\n${row.commitID}`,
                      onPress: e => { Layout.Focus("jello-stack"); select(row, e.shift); if (twice(item, e)) diff() } }, [
                      ui.text(`${row.current ? "@" : "○"} ${identity(row).slice(0, 8)}`, { size: 11, mono: true,
                        color: row.current ? "text-interactive" : "text-base" }),
                      ui.text(row.description.split("\n")[0] || "No description", { size: 12, grow: 1, truncate: true }),
                    ]),
                    !!details && small(details), totals(row),
                  ]),
                  hovered === item && ui.row({ w: "full", justify: "end", wrap: true }, [
                    button("Diff", diff),
                    ...(!stack.warning && !row.immutable ? [
                      button("Describe", () => change("describe", row), busy),
                      button("Edit", () => change("edit", row), busy || row.current),
                      !row.bookmarks.length && button("Start group", () => change("create", row), busy),
                      button("Abandon Change", () => change("abandon", row), busy),
                    ] : []),
                  ]),
                ]),
                row.current && currentFiles && ui.col({ w: "full", pl: 15 }, [currentFiles.render()]),
              ])
            }) : []),
          ]
        }), ui.frame({ direction: "row", align: "center", w: "full", border: "border-weak", borderSides: [1, 0, 0, 0], mt: 6, px: 6, py: 5 }, [
          small(`${stack.branch} · common ancestor ${stack.base.slice(0, 8)}`),
          ui.box({ grow: 1 }),
          button("Full stack", () => open(s, range(s.directory, stack, 0, rows.length - 1, "Full stack")), !rows.length),
        ])]),
      ])
      return view.Memo("stack", version, render)
    },
  })
}
