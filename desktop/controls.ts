import ui = require("@rune/ui")

export const small = (text: string, color: Color = "text-weak") =>
  ui.text(text, { size: 11, color })

export const tool = (icon: IconName, label: string, onPress: UiHandler, disabled = false, selected = false) =>
  ui.button({ icon, label, help: label, size: "small", variant: selected ? "neutral" : "ghost", disabled, onPress })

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
