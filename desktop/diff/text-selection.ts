import type { Side } from "../../src/features/jj/diff/patch"
import { type Line, type Rows, text } from "./rows"
import type { LineLayout } from "./layout"
import type { Span } from "../../src/features/jj/diff/words"

type Caret = { row: number; offset: number }
type Range = { anchor: Caret; focus: Caret; side: Side }
type Click = { row: number; side: Side; x: number; y: number; time: number; count: number }
type Drag = { origin: number; side: Side; anchor: Caret; end: Caret; count: number }
const less = (a: Caret, b: Caret) => a.row < b.row || a.row === b.row && a.offset < b.offset

// Rune's selection group isn't part of the GUI SDK. Model it over source
// rows so a drag can span virtual cells, omitting the opposite revision,
// line numbers, wrap opportunities, tab padding and the ellipsis.
export class TextSelection {
  range?: Range
  private drag?: Drag
  private click?: Click

  clear() {
    this.click = this.drag = this.range = undefined
  }

  // Only one revision participates in Rune's copy group. The captured
  // pointer holds that group until release. A later hover can switch groups;
  // unified context endpoints are the only ones shared by both.
  hover(rows: Rows, side: Side) {
    if (!this.range || this.drag || this.range.side === side) return false
    const { anchor, focus } = this.range
    if (!rows.split && anchor.row === focus.row && rows.point(anchor.row, side, false)) return false
    this.clear()
    return true
  }

  span(row: Line, index: number): Span | undefined {
    if (!this.range) return
    const { anchor, focus, side } = this.range
    if (row[side] === undefined) return
    const [a, b] = less(anchor, focus) ? [anchor, focus] : [focus, anchor]
    if (index < a.row || index > b.row) return
    return {
      start: index === a.row ? a.offset : 0,
      end: index === b.row ? b.offset : text(row, side).length,
    }
  }

  copy(rows: Rows) {
    if (!this.range) return
    const { anchor, focus, side } = this.range
    const lines: string[] = []
    for (let i = Math.min(anchor.row, focus.row); i <= Math.max(anchor.row, focus.row); i++) {
      const row = rows.at(i)
      if (row?.type !== "line") continue
      const span = this.span(row, i)
      if (span) lines.push(text(row, side).slice(span.start, span.end))
    }
    return lines.join("\n")
  }

  down(row: number, side: Side, raw: string, layout: LineLayout, x: number, y: number, shift: boolean) {
    const last = this.click, time = Date.now()
    const repeat = !shift && last && last.row === row && last.side === side && time - last.time < 400 &&
      Math.abs(last.x - x) < 5 && Math.abs(last.y - y) < 5
    const count = repeat ? last.count % 3 + 1 : 1
    this.click = { x, y, row, side, time, count }
    const { start, end } = unit(raw, layout.hit(x, y), count)
    const before = this.range
    const anchor = shift && before?.side === side ? before.anchor : { row, offset: start }
    const focus = { row, offset: end }
    this.drag = { origin: row, side, anchor, end: shift ? anchor : focus, count }
    this.select(anchor, focus, side)
    return !!before || !!this.range
  }

  move(rows: Rows, heights: ReadonlyMap<number, number>, x: number, y: number,
    layout: (row: Line, side: Side, index: number) => LineLayout) {
    if (!this.drag || !Number.isFinite(x) || !Number.isFinite(y)) return false
    const { side, origin, anchor, end, count } = this.drag
    const hit = rows.hit(origin, y, heights)
    const direction = hit.index < origin || y < 0 ? -1 : 1
    for (let index = hit.index; index >= 0 && index < rows.count; index -= direction) {
      const row = rows.at(index)
      if (row?.type === "line" && row[side] !== undefined) {
        const raw = text(row, side)
        const offset = index !== hit.index || hit.outside ? direction > 0 ? raw.length : 0 : layout(row, side, index).hit(x, hit.y)
        const span = unit(raw, offset, count)
        const back = less({ row: index, offset }, anchor)
        return this.select(back ? end : anchor, { row: index, offset: back ? span.start : span.end }, side)
      }
      if (index === origin) break
    }
    return false
  }

  up() {
    // Rune leaves the text highlighted when Escape ends a drag.
    this.drag = undefined
  }

  private select(anchor: Caret, focus: Caret, side: Side) {
    const last = this.range
    if (anchor.row === focus.row && anchor.offset === focus.offset) {
      this.range = undefined
      return !!last
    }
    if (last?.anchor === anchor && last.focus.row === focus.row && last.focus.offset === focus.offset) return false
    this.range = { side, anchor, focus }
    return true
  }
}

function unit(raw: string, offset: number, count: number): Span {
  if (count === 3) return { start: 0, end: raw.length }
  if (count === 2) {
    for (const match of raw.matchAll(/[\p{L}\p{M}\p{N}_]+|\s+|./gu)) {
      const end = match.index + match[0].length
      if (offset < end || end === raw.length) return { start: match.index, end }
    }
  }
  return { start: offset, end: offset }
}
