import ui = require("@rune/ui")
import { groups, identity, range, type Stack } from "../src/features/jj/stack/model"
import { rangeTitle, type DiffTarget } from "../src/features/jj/diff/tab"
import { feedback, hint, type Host } from "./host"
import type { OpenDiff } from "./diff"

export function setupRange(h: Host, open: OpenDiff) {
  const { Popover, Layout } = h.ctx.services
  const changed = h.ctx.CreateSignal()
  let picker: { session: Session; target: DiffTarget; stack?: Stack; anchor: number; cursor: number } | undefined
  h.ctx.AddPopover({ id: "range", width: 390, render() {
    changed.Version()
    const p = picker
    if (!p || !h.current(p.session)) return
    const { session: s, target } = p
    const q = h.read<Stack>(s, "jj:stack", () => h.jj(s, "stack"))
    const stack = p.stack ?? q.data
    if (!stack) return ui.col({ w: 390, pad: 10, fill: "surface-1", radius: 7, border: "border-weak" }, [
      feedback(q, "Loading Stack…"),
    ])
    if (!p.stack) {
      p.anchor = Math.max(0, stack.changes.findIndex(c => c.commitID === target.commitID || c.changeID === target.changeID))
      p.cursor = target.againstMain ? stack.changes.length - 1
        : Math.max(p.anchor, stack.changes.findIndex(c => identity(c) === target.startID))
    }
    const choose = (selection: DiffTarget) => {
      Popover.Close()
      open(s, selection)
    }
    const last = stack.changes.length - 1
    const option = (label: string, onPress: UiHandler, group = false, disabled = false) =>
      ui.frame({ direction: "row", w: "full", pad: 6, radius: 4, hover: "surface-hover", disabled, onPress,
        border: "border-weak", borderSides: [group ? 1 : 0, 0, 0, 0] }, [
        ui.text(label, { size: 12, weight: group ? "semibold" : "regular",
          color: group ? "text-interactive" : "text-strong", truncate: true, grow: 1 }),
      ])
    return ui.frame({ w: 390, key: "jello-range-options", focusable: true, maxH: 420, scrollY: true, pad: 6,
      fill: "surface-1", radius: 7, border: "border-weak", shadow: "floating",
      keys: ["ArrowDown", "ArrowUp", "shift+ArrowDown", "shift+ArrowUp", "Enter"],
      onKey: e => {
        if (last < 0) return
        if (e.keyName === "Enter") return choose(range(s.directory, stack, p.anchor, p.cursor))
        // Freeze the exact snapshot when selection begins, even if a refresh finishes.
        p.stack = stack
        p.cursor = Math.max(0, Math.min(last, p.cursor + (e.keyName?.endsWith("Down") ? 1 : -1)))
        if (!e.shift && !e.keyName?.startsWith("shift+")) p.anchor = p.cursor
        changed.Fire()
      } }, [
      feedback(q, "Loading Stack…"),
      stack.warning && hint(stack.warning, "status-warning"),
      option(`Full Stack · ${stack.branch}`, () => choose({ ...range(s.directory, stack, 0, 0), againstMain: true }), false, last < 0),
      ...groups(stack).flatMap(g => [
        option(`${g.name || "Local WIP"} · ${g.rows.length}`, () => choose(range(s.directory, stack, g.start,
          g.start + g.rows.length - 1, g.name || "Local WIP")), true),
        ...g.rows.map((row, j) => {
          const i = g.start + j
          return ui.row({ w: "full", h: 26, px: 6, gap: 6, radius: 4, align: "center", hover: "surface-hover",
            selected: i >= Math.min(p.anchor, p.cursor) && i <= Math.max(p.anchor, p.cursor),
            help: "Shift-click to extend the range", onPress: e => choose(range(s.directory, stack, e.shift ? p.anchor : i, i)) }, [
            ui.text(`${row.current ? "@" : "○"} ${identity(row).slice(0, 8)}`, { size: 11, color: "text-weak", mono: true }),
            ui.text(row.description.split("\n")[0] || "No description", { size: 12, grow: 1, truncate: true }),
          ])
        }),
      ]),
      option("Open JJ Log", () => { Popover.Close(); Layout.OpenPanel("jj-log") }),
    ])
  } })
  return (session: Session, target: DiffTarget) => ui.row({ key: "jello-range", align: "center", gap: 4,
    radius: 4, px: 5, py: 3, hover: "surface-hover", help: "Select range", onPress: () => {
      picker = { session, target, anchor: 0, cursor: 0 }
      h.invalidate(session, "jj:stack")
      Popover.Toggle({ id: "range", anchorKey: "jello-range" })
      task.defer(() => Layout.Focus("jello-range-options"))
    } }, [ui.text(rangeTitle(target), { size: 12, truncate: true }), ui.icon("chevron-down", { size: 14 })])
}
