import type { Side } from "../../src/features/jj/diff/patch"
import { Rows, text, type Point } from "./rows"

// Adapted from Rune's line_selection.rs and diff/state/selection.rs.
// Anchor order is significant: copying uses the side the selection began on.
type Range = { start: Point; end: Point }
type Drag = { origin: number; side: Side; cursor?: Point; before?: Range; reclick: boolean }
const same = (a: Point | undefined, b: Point) => a?.row === b.row && a.side === b.side

export class Selection {
  cursor?: Point
  range?: Range
  private drag?: Drag
  private hidden?: Range

  constructor(public rows: Rows) {}

  // Switching documents clears the selection. Switching layout remaps its
  // source locations; folding hides the selection until the file reopens.
  reflow(rows: Rows, reset = false) {
    const locate = (p?: Point) => p && rows.find(p.file, p.side, p.line)
    const range = reset ? undefined : this.range ?? this.hidden
    const start = locate(range?.start), end = locate(range?.end)
    this.range = start && end ? { start, end } : undefined
    this.hidden = this.range ? undefined : range
    this.cursor = reset ? undefined : locate(this.cursor)
    this.drag = undefined
    this.rows = rows
  }

  includes(row: number, side?: Side) {
    if (!this.range) return false
    const { start, end } = this.range
    return row >= Math.min(start.row, end.row) && row <= Math.max(start.row, end.row) &&
      (!side || side === start.side || side === end.side)
  }

  copy() {
    if (!this.range) return
    const { start, end } = this.range
    const lines: string[] = []
    for (let i = Math.min(start.row, end.row); i <= Math.max(start.row, end.row); i++) {
      const row = this.rows.at(i)
      if (row?.type === "line" && row[start.side] !== undefined) lines.push(text(row, start.side))
    }
    return lines.join("\n")
  }

  down(origin: number, side: Side, shift: boolean) {
    const point = this.rows.point(origin, side, !this.rows.split)
    if (!point) return
    const before = this.range
    let anchor = point, reclick = false
    if (before && before.start.file === point.file) {
      const { start, end } = before
      if (shift) {
        const keep = start.row <= end.row ? origin >= start.row : origin <= end.row
        anchor = keep ? start : end
      } else reclick = same(start, point) && same(end, point)
    }
    this.drag = { origin, side, before, cursor: this.cursor, reclick }
    this.range = { start: anchor, end: point }
    this.cursor = point
  }

  move(y: number) {
    if (!this.drag || !this.range || !Number.isFinite(y)) return false
    const { index } = this.rows.hit(this.drag.origin, y)
    const to = this.rows.point(index, this.drag.side, !this.rows.split)
    if (!to || to.file !== this.range.start.file || same(this.range.end, to)) return false
    this.drag.reclick = false
    this.cursor = to
    this.range.end = to
    return true
  }

  up(cancelled: boolean) {
    if (!this.drag) return false
    const { cursor, before, reclick } = this.drag
    this.drag = undefined
    if (cancelled) {
      this.cursor = cursor
      this.range = before
    } else {
      this.hidden = undefined
      if (reclick) this.range = undefined
    }
    return cancelled || reclick
  }
}
