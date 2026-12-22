import ui = require("@rune/ui")
import { bloodLine } from "../../src/features/jj/diff/blood"
import type { Side } from "../../src/features/jj/diff/patch"
import { unpack, type Ink } from "../../src/features/jj/diff/syntax"
import type { Span } from "../../src/features/jj/diff/words"
import { text, type Line } from "./rows"
import type { Palette } from "./palette"
import { type LineLayout, padding, lineHeight, fontSize } from "./layout"

export const font = { mono: true, size: fontSize, lineHeight, weight: 440 }
export const small = { mono: true, size: 12, lineHeight: 16, color: "text-muted" } as const

// Old servers and patches beyond the lexer budget still get local, bounded
// highlighting of visible code. Prose and metadata stay in the plain ink.
function fallback(path: string, line: string, visit: (kind: Ink, end: number) => void) {
  if (/\.blood$/i.test(path)) return unpack(bloodLine(line), visit)
  if (!/\.(?:[cm]?[jt]sx?|php|rb|py|rs|go|[ch](?:pp)?|java|swift|kt|cs|jsonc?|sh|zsh|css|scss|lua|sql)$/i.test(path)) return
  const hash = /\.(?:py|rb|sh|zsh)$/i.test(path)
  for (const m of line.matchAll(/\/\/.*|#|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[$\w]+|[^\s]/gu)) {
    const s = m[0], end = m.index + s.length
    if (hash && s === "#") return visit("comment", line.length)
    const kind = s.startsWith("//") ? "comment" : /^["'`]/.test(s) ? "string"
      : /^(?:true|false|null|undefined|None|True|False)$|^\d/.test(s) ? "constant"
      : /^(?:as|async|await|break|case|catch|class|const|continue|def|default|do|else|enum|export|extends|finally|fn|for|from|func|function|if|impl|import|in|interface|let|match|mut|new|of|private|pub|public|return|static|struct|switch|throw|try|type|use|var|void|while|yield)$/.test(s) ? "keyword"
      : /^(?:string|number|boolean|int|char|float|bool)$|^[A-Z]/.test(s) ? "type"
      : !/^[\w$]/.test(s) ? "punctuation" : line[end] === "(" ? "primitive" : "variable"
    visit(kind, end)
  }
}

// ui.rich exposes foreground spans only. Paint selection and word fills
// behind the same runs, letting Rune shape and wrap the text itself.
export function code(row: Line, side: Side, layout: LineLayout, palette: Palette, fill: HexColor,
  change: Span | undefined, selection: Span | undefined, onDrag: UiHandler, onHover?: UiHandler) {
  const raw = text(row, side)
  const marks = row.hunk.syntax?.[side][row[side]! - row.hunk.runs[0][side]]
  const bg = change && palette.word(side === "new", fill)
  const parts: UiRichSegment[] = []
  let offset = 0
  const segment = (kind: Ink, until: number) => {
    const value = layout.slice(offset, until)
    if (!value) return
    const marked = change && offset >= change.start && offset < change.end
    parts.push({ text: value, color: palette.paint(kind, marked && bg ? bg : fill) })
    offset = until
  }
  const visit = (kind: Ink, until: number) => {
    if (offset >= layout.limit) return
    if (change && offset < change.start && change.start < until) segment(kind, change.start)
    if (change && offset < change.end && change.end < until) segment(kind, change.end)
    segment(kind, until)
  }
  if (marks) unpack(marks, visit)
  else fallback(row.file.path, raw.slice(0, layout.limit), visit)
  if (offset < layout.limit) visit("plain", layout.limit)
  if (layout.limit < raw.length) parts.push({ text: "…", color: "text-muted" })
  const eof = row.hunk.eof?.[side] === row[side]
  return {
    height: layout.height + (eof ? 18 : 0),
    node: ui.col({ key: "code", grow: 1, minW: 0, ...padding, onDrag, onHover, cursor: "text" }, [
      ...layout.boxes(change).map(({ left, top, w }) =>
        ui.box({ pin: { left, top: top + palette.metrics.top }, w, h: palette.metrics.h, radius: 4, fill: bg })),
      ...layout.boxes(selection).map(({ left, top, w }) =>
        ui.box({ pin: { left, top }, w, h: lineHeight, radius: 2, fill: palette.selection })),
      ui.rich(parts, { ...font, key: "text", color: palette.paint("plain", fill), w: "full", wrap: true }),
      eof && ui.text("No newline at end of file", { key: "eof", ...small, pb: 2, opacity: .6 }),
    ]),
  }
}
