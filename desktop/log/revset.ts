import ui = require("@rune/ui")
import { hint, type Host, type Location } from "../host"
import { finishLogDialog } from "./dialog"
import { small, tool } from "../controls"
import { presets } from "./model"
import { hover } from "./view"

export function setupRevset(h: Host) {
  const { ctx } = h
  const { Dialog } = ctx.services
  const field = ctx.CreateEditor()
  const changed = ctx.CreateSignal()
  let picker: { session: Location; current: string; recent: string[]; apply: (value: string) => void } | undefined
  const cancel = () => finishLogDialog(h, picker?.session)
  let index = -1
  const options = () => [
    ...presets,
    ...(picker?.recent ?? []).map(value => ["Recent", value] as const),
  ]
  field.Changed.Connect(() => { index = -1; changed.Fire() })
  field.KeyPressed.Connect(key => {
    const rows = options()
    if (key === "Escape") return cancel()
    if (key === "Tab") {
      if (index >= 0) field.SetText(rows[index][1])
      return
    }
    if (key === "ArrowUp") index = index < 0 ? rows.length - 1 : index - 1
    if (key === "ArrowDown") index = index === rows.length - 1 ? -1 : index + 1
    changed.Fire()
  })
  ctx.AddDialog({ id: "log-revset", size: "medium", onDismiss: () => finishLogDialog(h, picker?.session, true), render() {
    changed.Version()
    const p = picker
    if (!p || !h.current(p.session)) return
    const rows = options()
    const value = rows[index]?.[1] ?? field.Text().trim()
    const submit = (expr: string) => {
      if (p !== picker || !h.current(p.session) || expr.length > 1024) return
      finishLogDialog(h, p.session)
      p.apply(expr)
    }
    return ui.col({ w: "full", pad: 16, gap: 8 }, [
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.icon("code", { size: 16, color: "text-interactive" }),
        ui.text("Revset", { weight: "semibold", grow: 1 }),
        tool("close", "Cancel", cancel),
      ]),
      ui.field({ editor: field, w: "full", placeholder: "Default log  ·  e.g. ::@ & mine()", clearable: true,
        keys: ["ArrowUp", "ArrowDown", "Tab", "Escape"], onSubmit: () => submit(value) }),
      value.length > 1024 ? hint("Use at most 1,024 characters.", "status-danger")
        : small("↑ ↓  Choose     Tab  Edit     Enter  Apply     Empty  Reset to default"),
      ui.col({ w: "full", maxH: 320, scrollY: true }, rows.map(([title, expr], i) =>
        ui.row({ h: 30, w: "full", px: 8, align: "center", gap: 8, radius: 5, help: expr || title,
          selected: index === i, ...hover, onPress: () => submit(expr) }, [
          ui.icon(expr === p.current ? "check" : title === "Recent" ? "clock" : "branch", { size: 14,
            color: expr === p.current ? "text-interactive" : "text-weak" }),
          ui.text(title, { size: 12, color: expr === p.current ? "text-interactive" : "text-base" }),
          ui.box({ grow: 1 }),
          ui.text(expr, { size: 11, color: "text-weak", mono: true, truncate: true, shrink: true }),
        ]))),
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.text("jj log", { size: 12, mono: true, color: "text-interactive" }),
        ui.text(value ? `-r ${value}` : "", { size: 12, mono: true, truncate: true, grow: 1 }),
        ui.button({ text: "Apply", size: "small", variant: "contrast", disabled: value.length > 1024, onPress: () => submit(value) }),
      ]),
    ])
  } })
  return (session: Location, current: string, recent: string[], apply: (value: string) => void) => {
    picker = { session, current, recent, apply }
    index = -1
    field.SetText(current)
    Dialog.Open("log-revset")
    task.defer(() => { field.Focus(); field.SelectAll() })
  }
}
