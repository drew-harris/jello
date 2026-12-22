import ui = require("@rune/ui")

export const small = (text: string, color: Color = "text-weak") =>
  ui.text(text, { size: 11, color })

// In Desktop 2.6.6 enter:"none" still fades descendants. An explicit
// non-opacity transition shorter than one frame settles the whole subtree.
export const instant = { enter: "scale spring:0.001", exit: "none" }

// Desktop 2.6.6 makes the current layout transaction instant when placing
// the sidebar. Reuse its current edge so no placement preference changes.
export function snapLayout(layout: LayoutService) {
  layout.MovePanelSidebar(layout.PanelSidebar().side)
}

// Keep the existing hit area. A regular button reserves a gap after its
// leading icon even when there's no text, shifting it off center.
export const toolSize = { w: 40, h: 24, size: "small" } as const
export const tool = (icon: IconName, label: string, onPress: UiHandler, disabled = false, pressed?: boolean) =>
  ui.iconButton({ ...toolSize, icon, label, help: label, disabled, pressed, onPress })

export const totals = ({ added, removed }: { added: number; removed: number }) =>
  ui.row({ align: "center", gap: 6 }, [small(`+${added}`, "status-success"), small(`−${removed}`, "status-danger")])

export const changeLabel = (prefix: string, rest: string, color: Color, size = 11) =>
  ui.row({ align: "center" }, [
    ui.text(prefix, { mono: true, size, weight: "semibold", color }),
    ui.text(rest, { mono: true, size, color: "text-weak" }),
  ])

// Native presses have no click count. Keep the first press across the
// selection redraw, scoped to the same session, row and pointer position.
export function doublePress() {
  let previous: { id: string; time: number; x?: number; y?: number } | undefined
  return (id: string, e: UiEvent) => {
    const time = Date.now()
    const last = previous
    previous = undefined
    if (e.mod || e.shift || e.alt) return false
    if (last?.id === id && time - last.time < 400 &&
      Math.abs((last.x ?? 0) - (e.x ?? 0)) < 5 && Math.abs((last.y ?? 0) - (e.y ?? 0)) < 5) return true
    previous = { id, time, x: e.x, y: e.y }
    return false
  }
}
