import type { Span } from "../../src/features/jj/diff/words"

export const advance = 7.8
export const lineHeight = 24
export const fontSize = 13
export const padding = { pl: 12, pr: 24 }
const cap = 4096
const soft = /[.([/]/
const space = /\s/
const mark = /[\p{Mn}\p{Me}\u200c\u200d\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u
const flag = /[\u{1f1e6}-\u{1f1ff}]/u
const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u

// rune-text engine/spans.rs and layout/decorations.rs. The baseline snaps
// ascent and descent separately in device pixels. The span edges are then
// snapped by the painter, after accounting for the row's fractional origin.
export function wordBox(scale: number, family: string) {
  const commit = family === "CommitMono"
  const ascent = Math.round(fontSize * (commit ? .9 : .965) * scale)
  const descent = Math.round(fontSize * (commit ? .2 : .285) * scale)
  const baseline = (ascent + Math.floor((lineHeight * scale - ascent - descent) / 2)) / scale
  const capHeight = fontSize * (commit ? .7 : .69)
  return { top: baseline - 1.35 * capHeight, h: 1.9 * capHeight }
}

// Rune's engine/break_table.rs (MIT, see patch.ts). An oversized word
// overflows up to the next break opportunity; it is never cut mid-word.
function breakBefore(raw: string, i: number) {
  const left = raw[i - 1], right = raw[i]
  if (left === "-" && /\d/.test(right)) return i > 1 && /[A-Za-z0-9]/.test(raw[i - 2])
  if (left === "-" || left === "?")
    return !/[!),./:;?\]}]/.test(right) && (left === "-" ? right !== "$" : !/['"]/.test(right))
  return /[(<[{]/.test(right) && !/[$'(/0-9<@A-Z[^_`a-z{]/.test(left)
}

// The SDK shapes rich text, but doesn't expose its glyph positions. Keep the
// display offsets and visual columns needed by word fills and pointer hits
// together. All callers (including clipboard and the lexer) use raw UTF-16.
export class LineLayout {
  readonly shown: string
  readonly limit: number
  private offsets?: number[]
  private columns?: number[]
  private starts = [0]

  constructor(raw: string, width: number) {
    const max = Math.max(1, Math.floor(width / advance))
    if (raw.length <= Math.min(max, cap) && !/[^\x20-\x7e]|[.([/]/.test(raw)) {
      this.shown = raw
      this.limit = raw.length
      return
    }

    let at = 0, bytes = 0, from = 0, shown = "", column = 0, logical = 0
    let start = 0, last = 0, regional = false
    // As in Rune view/spans.rs, pad each source tab to a four-column
    // stop and insert soft breaks in paths and calls. The mono shaper
    // independently advances a literal tab to its next tab stop.
    for (const c of raw) {
      const next = at + c.length
      const size = c.length === 2 ? 4 : c < "\x80" ? 1 : c < "\u0800" ? 2 : 3
      if (bytes + size > cap) break
      bytes += size
      const tab = c === "\t"
      const stop = soft.test(c) && next < raw.length && !space.test(raw[next])
      const pad = tab ? Math.min(3 - logical % 4, cap - bytes) : 0
      const extra = pad ? " ".repeat(pad) : stop && bytes + 3 <= cap ? "\u200b" : ""
      const indicator = flag.test(c)
      const joined = at > 0 && (mark.test(c) || raw[at - 1] === "\u200d" || (indicator && regional))
      regional = indicator && !regional
      const cells = tab ? 4 - column % 4 + pad : joined || c === "\u200b" ? 0
        : wide.test(c) || raw[next] === "\ufe0f" ? 2 : 1
      if (at && !joined && (cells === 2 && !tab || breakBefore(raw, at))) last = at
      if (last > this.starts[this.starts.length - 1] && column + cells - start > max && !space.test(c) && !joined) {
        this.starts.push(last)
        start = this.col(last)
      }
      if (extra) {
        shown += raw.slice(from, next) + extra
        from = next
        bytes += pad || 3
        this.offsets ??= []
      }
      if (this.offsets) this.offsets[next] = shown.length + next - from
      column += cells
      logical += 1 + pad
      if (cells !== c.length || c.length > 1) this.columns ??= []
      if (this.columns) {
        if (joined) this.columns[at] = NaN
        if (c.length > 1) this.columns[next - 1] = NaN
        this.columns[next] = column
      }
      if (space.test(c) || stop || c === "\u200b" || cells === 2 || joined && last === at) last = next
      at = next
      if (stop && !extra) break
    }
    this.shown = shown + raw.slice(from, at)
    this.limit = at
  }

  get height() { return this.starts.length * lineHeight }
  private col(i: number) {
    while (this.columns && Number.isNaN(this.columns[i])) i++
    return this.columns?.[i] ?? i
  }
  private end(i: number) { return this.starts[i + 1] ?? this.limit }

  slice(from: number, to: number) {
    const end = Math.min(to, this.limit)
    return this.shown.slice(this.offsets?.[from] ?? from, this.offsets?.[end] ?? end)
  }

  // Locate the nearest caret without landing between surrogate halves,
  // inside a padded tab or before a combining mark.
  hit(x: number, y: number) {
    const i = Math.max(0, Math.min(this.starts.length - 1, Math.floor(y / lineHeight)))
    const start = this.starts[i], end = this.end(i)
    const target = this.col(start) + (x - padding.pl) / advance
    if (!this.columns) return Math.max(start, Math.min(end, Math.round(target)))
    let prev = start
    for (let j = start + 1; j <= end; j++) {
      if (Number.isNaN(this.columns[j])) continue
      if ((this.col(prev) + this.col(j)) / 2 > target) break
      prev = j
    }
    return prev
  }

  boxes(span?: Span) {
    const boxes: { left: number; top: number; w: number }[] = []
    if (!span) return boxes
    for (let i = 0; i < this.starts.length; i++) {
      const line = this.starts[i]
      const a = Math.max(line, span.start), b = Math.min(this.end(i), span.end)
      if (a >= b) continue
      const left = (this.col(a) - this.col(line)) * advance
      const right = (this.col(b) - this.col(line)) * advance
      boxes.push({ left: padding.pl + left, top: i * lineHeight, w: right - left })
    }
    return boxes
  }
}
