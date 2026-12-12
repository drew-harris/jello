import ui = require("@rune/ui")
import type { Overview, Revision } from "../src/features/jj/overview"
import { summarizeStatus } from "../src/features/jj/status-summary"
import { button, hint, scope, type Host } from "./host"
import type { OpenDiff } from "./diff"

export function setupStatus(h: Host, open: OpenDiff, commit: () => void) {
  const { Sessions, Theme } = h.ctx.services
  h.ctx.AddSlot({ id: "status", at: "window.bottom", render(view) {
    const s = Sessions.Routed()
    if (!s?.directory || !h.prefs.Get().status) return
    const q = h.read<Overview>(s, "jj:status", () => h.jj(s, "overview"))
    const dark = Theme.IsDark()
    const data = q.data
    const blue = dark ? "#79b8ff" : "#2769ad"
    const green = dark ? "#b6df70" : "#427b25"
    const chip = (text: string, color: HexColor, help: string) =>
      ui.row({ px: 6, py: 2, radius: 5, fill: `${color}18`, help }, [
        ui.text(text, { color, size: 12, weight: "semibold" }),
      ])
    const revision = (r: Revision) => ui.row({
      align: "center", minW: 0, shrink: true, gap: 6, px: 7, py: 4, radius: 5, clip: true,
      help: [r.changeID8, r.bookmarks.join(", "), r.description || "No description"].filter(Boolean).join(" · "),
      hover: "surface-hover", onPress: () => open(s, { directory: s.directory, commitID: r.commitID,
        changeID: r.fullChangeID, divergent: r.divergent }),
    }, [
      ui.text(["Current", "Parent", "Earlier"][r.depth], { size: 10, weight: "medium", color: "text-weak" }),
      ui.text(r.changeID, { size: 12, weight: "bold", color: dark ? "#c4a1f5" : "#7952b3" }),
      r.immutable && ui.icon("lock", { size: 12, color: blue }),
      !!r.bookmarks.length && ui.row({ px: 5, py: 1, radius: 4, fill: `${blue}18`, maxW: 100, clip: true }, [
        ui.text(r.bookmarks.join(", "), { size: 12, weight: "semibold", color: blue, truncate: true }),
      ]),
      r.empty && ui.text("○", { size: 12, color: green }),
      ui.text(r.description || "No description", { size: 12, maxW: 165, shrink: true, minW: 0,
        truncate: true, opacity: r.description ? 0.85 : 0.55 }),
    ])
    return view.Memo("status", JSON.stringify([scope(s), q.version, q.pending, q.error, dark]), () => {
      const lines = data?.lines
      const summary = data && summarizeStatus(data.text)
      return ui.frame({ direction: "row", w: "full", h: 40, px: 12, align: "center", gap: 12,
        border: "border-weak", borderSides: [1, 0, 0, 0], fill: "bg-weak", help: q.error || data?.text }, [
        ui.row({ grow: 1, minW: 0, align: "center", gap: 8, clip: true }, [
          !data && (q.error ? button("JJ unavailable · Retry", () => q.refresh(), q.pending) : hint("Loading jj status…")),
          data && !data.revisions.length && hint(summary!.replace(/^jj · /, "")),
          ...[0, 1, 2].flatMap(depth => {
            const group = data?.revisions.filter(r => r.depth === depth) ?? []
            return group.length ? [depth > 0 && ui.icon("chevron-left", { size: 12, opacity: 0.35 }),
              ...group.map(revision)] : []
          }),
        ]),
        lines && ui.row({ gap: 5, align: "center" }, [
          !!lines.modified && chip(`~${lines.modified}`, dark ? "#e5c76b" : "#896b00", `${lines.modified} lines replaced`),
          !!lines.added && chip(`+${lines.added}`, green, `${lines.added} lines added`),
          !!lines.deleted && chip(`−${lines.deleted}`, dark ? "#f08080" : "#bd3434", `${lines.deleted} lines deleted`),
          summary?.includes(" · conflicts") && chip("conflicts", dark ? "#f5b66c" : "#ae5612", "Unresolved conflicts"),
        ]),
        button("Commit", commit, !data),
      ])
    })
  } })
}
