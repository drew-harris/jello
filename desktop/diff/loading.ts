import ui = require("@rune/ui")
import { instant } from "../controls"
import { lineHeight } from "./layout"
import { headerHeight } from "./scroll"

const bar = (w: UiSize, h = 9) => ui.box({ w, h, radius: 3, fill: "surface-3", shrink: true })

function codeColumn(split: boolean) {
  const lines = [52, 33, 68, 46, 18, 0, 61, 44, 72, 32, 16, 0, 49, 57, 36, 19]
  return ui.col({ grow: 1, minW: 0, clip: true }, lines.map((length, i) =>
    ui.row({ w: "full", h: lineHeight, align: "center", px: 12, gap: 12 }, [
      bar(14, 7), !split && bar(14, 7),
      ui.row({ grow: 1, minW: 0, pl: [0, 5, 6, 11, 12, 15].includes(i) ? 0 : 14 }, [
        length > 0 && bar(`${length}%`),
      ]),
    ])))
}

export function loadingDiff(width: number, sidebar: number, split: boolean, reduced: boolean, theme: ThemeService) {
  const accent = theme.Resolve("text-interactive").slice(0, 7) as HexColor
  const beam = width / 2
  return ui.col({ key: "diff-loading", ...instant, role: "status", label: "Loading revision diff",
    w: "full", h: "full", clip: true, fill: "bg-base" }, [
    ui.col({ w: "full", px: 12, pt: 5, pb: 8, gap: 4, fill: "surface-1" }, [
      ui.row({ w: "full", h: 24, align: "center" }, [bar(116, 12), ui.box({ grow: 1 }), bar(16, 16)]),
      ui.row({ w: "full", h: 15, align: "center", gap: 10 }, [bar(62), bar(42), ui.box({ grow: 1 }), bar(50)]),
      ui.row({ w: "full", h: 16, align: "center" }, [bar("45%")]),
    ]),
    // Rune measures a slide in multiples of the moving box's width. Travel
    // from just outside the left edge to just outside the right, then wrap.
    ui.box({ key: "diff-loading-border", w: "full", h: 2, clip: true, fill: "border-weak", dir: "ltr" }, [
      ui.box({ w: beam, h: 2, pin: { left: reduced ? beam / 2 : -beam, top: 0 },
        loop: reduced ? undefined : "slide:1.5:3:0", angle: 90,
        gradient: [`${accent}00`, `${accent}20`, `${accent}60`, `${accent}bb`, "text-interactive", theme.IsDark() ? "#f2f8ff" : "accent",
          "text-interactive", `${accent}60`, `${accent}00`] }),
    ]),
    ui.row({ w: "full", grow: 1, minH: 0, clip: true }, [
      sidebar > 0 && ui.col({ key: "diff-loading-tree", w: sidebar, h: "full" }, [
        ui.row({ w: "full", h: 40, px: 8, align: "center" }, [bar("full", 24)]),
        ...[56, 69, 38, 48, 59, 36].map((length, i) =>
          ui.row({ w: "full", h: 28, pl: i === 0 || i === 3 ? 12 : 24, align: "center", gap: 8 }, [
            bar(13, 13), bar(`${length}%`),
          ])),
      ]),
      sidebar > 0 && ui.box({ w: 1, mx: 2, h: "full", fill: "border-weak" }),
      ui.col({ grow: 1, minW: 0, clip: true }, [
        ui.row({ w: "full", h: 40, px: 12, align: "center", gap: 12, fill: "surface-1" }, [
          bar(16, 14), bar(16, 14), ui.box({ grow: 1 }), bar(16, 14), bar(16, 14), bar(68, 22),
        ]),
        ui.frame({ direction: "row", w: "full", h: headerHeight, px: 16, align: "center", gap: 8,
          border: "border-base", borderSides: [0, 0, 1, 0] }, [bar(14, 14), bar("32%"), ui.box({ grow: 1 }), bar(40)]),
        ui.row({ w: "full", grow: 1, minH: 0, clip: true }, [
          codeColumn(split), split && ui.box({ w: 1, h: "full", fill: "border-weak" }), split && codeColumn(split),
        ]),
      ]),
    ]),
  ])
}
