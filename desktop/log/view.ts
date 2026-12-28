import ui = require("@rune/ui")
import { changeIDLabel, type TreeCommit } from "../../src/features/jj/tree/model"
import type { GraphRow } from "../../src/features/jj/tree/layout"
import { revisionAge } from "../../src/features/jj/diff/time"
import { button, hint } from "../host"
import { changeLabel, instant, small, tool, totals } from "../controls"
import { isRoot, short, subject, workspaces } from "./model"
import type { Preview } from "./preview"
import type { PatchFile } from "../../src/features/jj/diff/patch"

export const rowHeight = 50
const center = rowHeight / 2
const step = 15

// Desktop's default presence springs take 300 ms in and 240 ms out.
export const quick = { enter: "fade spring:0.15", exit: "fade spring:0.12" }
export const hover = { hover: "surface-hover", hoverTransition: "instant" } as const

export function palette(dark: boolean) {
  return dark ? {
    accent: "#c2a6ff", mint: "#73dfb5", gold: "#edba70", selected: "#ac8cff20", marked: "#f6c87816",
    rails: ["#9a89ef", "#4dc7be", "#dd9e55", "#66a8ee", "#d575aa", "#97c660"],
  } as const : {
    accent: "#7951c5", mint: "#167454", gold: "#9c5604", selected: "#7854ca18", marked: "#ce780d12",
    rails: ["#8864cf", "#278a84", "#a86c21", "#417cbb", "#b44580", "#60883b"],
  } as const
}
type Palette = ReturnType<typeof palette>
type Child = UiNode | undefined | null | false

export function workspaceProgress(view: View, title: string, directory?: string) {
  const theme = palette(view.dark)
  return ui.col({ key: "workspace-progress", ...instant, w: "full", h: "full", px: 16,
    align: "center", justify: "center", gap: 14 }, [
    ui.row({ w: 40, h: 40, radius: 12, fill: theme.selected, align: "center", justify: "center" }, [
      ui.icon("branch", { size: 22, color: theme.accent }),
    ]),
    ui.col({ align: "center", gap: 4, w: "full" }, [
      ui.text(title, { size: 14, weight: "semibold", wrap: true }),
      directory && ui.text(directory, { size: 12, mono: true, color: "text-weak", truncate: true, help: directory }),
    ]),
    ui.progressBar({ w: 160, height: 3, indeterminate: true, label: title }),
  ])
}

// Keep the toolbar and the right-aligned actions below it on the same columns.
export const headerSpacing = { px: 10, gap: 5 }

export const strip = (children: Child[]) => ui.frame({ direction: "row", w: "full", h: 36, ...headerSpacing,
  align: "center", border: "border-weak", borderSides: [0, 0, 1, 0] }, children)

export const cap = (key: string, label: string, press: UiHandler) =>
  ui.row({ key: label, ...quick, align: "center", gap: 5, radius: 4, px: 3, py: 3,
    ...hover, onPress: press, help: label }, [
    ui.row({ px: 4, h: 17, radius: 4, fill: "surface-2", align: "center", border: "border-weak" }, [
      ui.text(key, { mono: true, size: 10, weight: "medium", color: "text-strong" }),
    ]), small(label, "text-base"),
  ])

function tag(text: string, color: HexColor, width = 110, icon?: IconName) {
  return ui.row({ ...quick, radius: 4, fill: `${color}18`, h: 17, px: 5, gap: 3, align: "center", maxW: width,
    shrink: true, minW: 0 }, [
    icon && ui.icon(icon, { size: 11, color }),
    ui.text(text, { color, weight: "medium", size: 10, shrink: true, truncate: true }),
  ])
}

function selection(active: boolean, theme: Palette, marker = "", bar = false) {
  // Give the highlight its own spring. Changing the row's fill directly
  // always uses the host's slower clock. Keep the outer slot mounted so
  // the graph and title never change identity when the selection moves.
  return ui.box({ key: "selection", pin: { left: 0, top: 0, right: 0, bottom: 0 } }, [
    (active || !!marker) && ui.box({ key: "highlight", ...quick, w: "full", h: "full",
      fill: active ? theme.selected : theme.marked }, [
      bar && ui.box({ key: "indicator", pin: { left: 0, top: 4, bottom: 4 }, w: 3, radius: 2,
        fill: marker ? theme.gold : theme.accent }),
    ]),
  ])
}

function rails(row: GraphRow, previous: GraphRow | undefined, width: number, first: number, theme: Palette, marked: boolean) {
  const shapes: CanvasOp[] = []
  const lane = (n: number) => 19 + (n - first) * step
  for (const [edges, y] of [[previous?.edges ?? [], -center], [row.edges, center]] as const) {
    for (const edge of edges) {
      const from = lane(edge.from), to = lane(edge.to)
      if (edge.missing && y < 0 || Math.min(from, to) > width || Math.max(from, to) < 0) continue
      const stroke = theme.rails[edge.color]
      const end = edge.missing ? rowHeight - 5 : y + rowHeight
      const mid = (y + end) / 2
      shapes.push({ kind: "path", d: from === to ? `M ${from} ${y} V ${end}`
        : `M ${from} ${y} C ${from} ${mid + 7} ${to} ${mid - 7} ${to} ${end}`,
        stroke, strokeWidth: 1.6, dash: edge.missing ? [2, 3] : undefined })
    }
  }
  const c = row.commit
  const x = lane(row.lane)
  const color = marked ? theme.gold : c.current ? theme.mint : theme.rails[row.color]
  if (x < 10 || x > width - 10) {
    // A chevron points towards an off-screen node. The lane window follows
    // the selection, so every branch remains reachable in a narrow panel.
    const tip = x < 10 ? 2 : width - 2
    const tail = x < 10 ? 7 : width - 7
    shapes.push({ kind: "path", d: `M ${tail} 20 L ${tip} 25 L ${tail} 30`, stroke: color, strokeWidth: 1.6 })
  } else {
    if (c.current || marked) shapes.push({ kind: "circle", center: [x, center], radius: 9,
      stroke: color, strokeWidth: 1.4, fill: "bg-base" })
    shapes.push(c.immutable
      ? { kind: "polygon", points: [[x, center - 6], [x + 6, center], [x, center + 6], [x - 6, center]], fill: color }
      : { kind: "circle", center: [x, center], radius: 4.5, stroke: color, strokeWidth: 1.6,
        fill: c.current || marked ? color : "bg-base" })
  }
  return ui.canvas({ w: width, h: rowHeight, clip: true, shapes })
}

export function revisionRow(row: GraphRow, prev: GraphRow | undefined, lanes: number, focusLane: number, width: number, theme: Palette,
  active: boolean, marker: string, press: UiHandler, menu: UiHandler) {
  const c = row.commit
  const id = changeIDLabel(c)
  const color = c.current ? theme.mint : theme.accent
  const labels = c.bookmarkLabels ?? c.bookmarks
  const copies = workspaces(c)
  const names = copies.map(w => `${w.label}@`).join("  ")
  const visible = Math.min(lanes, Math.max(1, Math.floor((width * .31 - 38) / step) + 1))
  const gutter = 38 + (visible - 1) * step
  const first = Math.max(0, Math.min(lanes - visible, focusLane - Math.floor(visible / 2)))
  const room = width - gutter
  const title = subject(c)
  const status = c.conflict ? "Conflict" : c.divergent ? "Divergent" : undefined
  return ui.frame({ direction: "row", w: "full", h: rowHeight, align: "center", pr: 12, clip: true,
    ...hover,
    label: [short(c), names, title, labels.join(", "), c.author].filter(Boolean).join(" · "),
    onPress: press, onContextMenu: menu }, [
    selection(active, theme, marker, true),
    rails(row, prev, gutter, first, theme, !!marker),
    ui.col({ grow: 1, minW: 0, gap: 3 }, [
      ui.row({ w: "full", align: "center", gap: 6, clip: true }, [
        c.current && ui.text("@", { weight: "bold", mono: true, color, size: 12 }),
        changeLabel(id.prefix, id.rest, color, 12),
        !!marker && tag(marker, theme.gold),
        c.immutable && ui.icon("lock", { size: 11, color: "text-weak" }),
        !!status && tag(status, theme.gold),
        !!labels.length && tag(labels[0] + (labels.length > 1 ? ` +${labels.length - 1}` : ""),
          c.remoteBookmarkLabels?.includes(labels[0]) ? theme.mint : theme.accent, Math.min(180, room * .38), "branch"),
        !isRoot(c) && room > 230 && ui.text(c.author, { size: 11, shrink: true, minW: 0, truncate: true, color: "text-weak" }),
        ui.box({ grow: 1 }),
        !isRoot(c) && (room > 470 || c.divergent) && ui.text(c.commitID.slice(0, 8), { mono: true, size: 11, color: "text-weak" }),
        !isRoot(c) && small(revisionAge(c.timestamp)),
      ]),
      ui.row({ w: "full", align: "center", gap: 5 }, [
        !!names && ui.row({ maxW: room * .55, shrink: true, minW: 0,
          help: copies.map(w => `${w.name}@  ${w.root ?? "Unknown path"}`).join("\n") }, [
          tag(copies.length > 1 ? `${copies.length} · ${names}` : names, theme.mint, room * .55),
        ]),
        c.empty && !isRoot(c) && small("(empty)", theme.mint),
        ui.text(title, { size: 13, color: c.description || isRoot(c) ? "text-strong" : "text-weak",
          weight: active ? "medium" : "regular", grow: 1, truncate: true }),
      ]),
    ]),
  ])
}

function meter(t: Pick<DiffTotals, "added" | "removed">, width: number) {
  const total = t.added + t.removed
  if (!total) return ui.box({ h: 4, w: width, radius: 2, fill: "surface-3" })
  const plus = Math.max(t.added ? 2 : 0, Math.min(width - (t.removed ? 2 : 0), Math.round(width * t.added / total)))
  return ui.row({ w: width, h: 4, radius: 2, clip: true }, [
    plus > 0 && ui.box({ w: plus, h: 4, fill: "status-success" }),
    plus < width && ui.box({ w: width - plus, h: 4, fill: "status-danger" }),
  ])
}

export function fileRow(file: PatchFile, selected: boolean, width: number, theme: Palette, onPress: UiHandler) {
  const name = file.path.split("/").pop()!
  const kind = file.status[0]?.toUpperCase() || "M"
  return ui.row({ w: "full", h: 43, align: "center", px: 12, gap: 8, label: file.path, onPress,
    ...hover }, [
    selection(selected, theme),
    ui.icon(`file:${name}`, { size: 16 }),
    ui.col({ grow: 1, minW: 0, gap: 2 }, [
      ui.text(name, { size: 12, truncate: true, color: "text-strong" }),
      file.path !== name && ui.text(file.path.slice(0, -name.length), { size: 10, color: "text-weak", truncate: true }),
    ]),
    width >= 360 && meter(file, 34), totals(file),
    small(kind, kind === "D" ? "status-danger" : kind === "A" ? "status-success" : "text-interactive"),
  ])
}

export function previewPane(c: TreeCommit, base: TreeCommit | undefined, data: Preview, file: PatchFile | undefined,
  theme: Palette, compact: boolean, width: number, copy: (text: string) => void, files: () => void, diff: (() => void) | undefined,
  retry: () => void, parent?: () => void) {
  const { doc } = data
  const counts = file ?? doc?.counts
  const label = `${data.files.length} file${data.files.length === 1 ? "" : "s"}`
  const id = (text: string, color: Color) => ui.row({ ...hover, radius: 4, pad: 3, gap: 4,
    align: "center", help: `Copy ${text}`, onPress: () => copy(text) }, [
    ui.text(text.slice(0, 8), { color, mono: true, size: 12, weight: "semibold" }),
    ui.icon("copy", { size: 11, color: "icon-weak" }),
  ])
  // Keep the revision heading mounted between files.
  const snapshot = [c.commitID, base?.commitID, !!file, !!data.pending]
  return ui.col({ key: `preview:${JSON.stringify(snapshot)}`, ...instant,
    grow: 1, minW: 0, minH: 0, clip: true, fill: "bg-weak" }, [
    ui.col({ w: "full", px: headerSpacing.px, py: 6, gap: 4 }, [
      ui.row({ w: "full", align: "center", gap: headerSpacing.gap }, [
        base && ui.text("Compare", { size: 12, weight: "semibold" }),
        base && id(base.commitID, theme.gold), base && ui.icon("arrow-right", { size: 13 }),
        id(base ? c.commitID : c.changeID, theme.accent),
        !base && c.current && tag("@", theme.mint),
        ui.box({ grow: 1 }),
        diff && tool("square-arrow-top-right", "Open JJ Diff (d)", diff, isRoot(c) && !base),
      ]),
      !compact && ui.col({ maxH: 62, scrollY: true, w: "full", px: 3 }, [
        ui.text(c.description.trimEnd() || subject(c), { size: 14, weight: "medium", color: "text-strong", selectable: true, wrap: true }),
      ]),
      !compact && !isRoot(c) && ui.row({ w: "full", pl: 3, gap: 6, align: "center" }, [
        ui.text(c.author || "Unknown author", { size: 11, color: "text-weak", shrink: true, truncate: true }),
        small("·"), small(revisionAge(c.timestamp)), ui.box({ grow: 1 }), id(c.commitID, "text-weak"),
      ]),
    ]),
    data.pending && ui.row({ px: 12, py: 10 }, [hint("Loading patch…")]),
    !!data.error && ui.col({ w: "full", pad: 12, gap: 6 }, [
      hint(data.error, "status-danger"), ui.row({ gap: 6 }, [button("Retry", retry), diff && button("Open JJ Diff", diff)]),
    ]),
    counts && strip([
      ui.row({ onPress: files, ...hover, help: file ? "Show whole patch (h)" : "Browse changed files (l)",
        radius: 4, px: 4, py: 3, gap: 5, align: "center" }, [
        ui.icon(file ? "chevron-left" : "bullet-list", { size: 14, color: "text-interactive" }),
        small(file ? "All files" : label, "text-interactive"),
      ]),
      ui.box({ grow: 1 }), totals(counts), meter(counts, 54),
    ]),
    doc?.render({ file, width }),
    !data.pending && !data.error && !doc && ui.col({ grow: 1, w: "full", justify: "center", align: "center", gap: 8 }, [
      ui.icon("cube", { size: 22, color: "icon-weak" }),
      hint(base ? "Identical file contents" : isRoot(c) ? "Root revision" : "Empty change"),
      parent && !base && button("Go to parent", parent),
    ]),
  ])
}
