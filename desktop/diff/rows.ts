import type { Hunk, PatchFile, Run, Side } from "../../src/features/jj/diff/patch"

export type Line = {
  type: "line"
  file: PatchFile
  run: Run
  offset: number
  old?: number
  new?: number
  hunk: Hunk
}
type Chrome = { type: "file" } | { type: "gap"; hidden: number } | { type: "note"; text: string }
export type Row = Line | (Chrome & { file: PatchFile })
type Lines = { type: "lines"; start: number; file: number; hunk: Hunk }
type Block = Lines | ({ start: number; file: number } & Chrome)
export type Point = { file: PatchFile; side: Side; line: number; row: number }

export const other = (side: Side) => side === "old" ? "new" : "old"
export const text = (row: Line, side: Side) => (side === "old" ? row.run.before : row.run.after)[row.offset]
export const single = (file: PatchFile) => file.status === "added" || file.status === "deleted"

// Runs are ordered by row offset and by both source coordinates. Several
// consecutive runs may start at the same source coordinate (e.g. an insertion
// followed by context); the last one owns that line.
function runAt(hunk: Hunk, key: Side | "split" | "unified", index: number) {
  let lo = 0, hi = hunk.runs.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (hunk.runs[mid][key] <= index) lo = mid
    else hi = mid
  }
  return hunk.runs[lo]
}

// Like Rune's diff/state/layout.rs, indexed by hunk. A 100k-line new file
// needs two entries. Keep file indices here: adding the full file to each
// block makes the Desktop VM traverse the entire patch on every insertion.
export class Rows {
  private blocks: Block[] = []
  private mode: "split" | "unified"
  readonly headers = new Map<PatchFile, { row: number; lines: Lines[] }>()
  count = 0

  constructor(private files: PatchFile[], readonly split: boolean, collapsed: Pick<Set<PatchFile>, "has">) {
    this.mode = split ? "split" : "unified"
    for (let file = 0; file < files.length; file++) {
      const entry = files[file]
      const lines: Lines[] = []
      this.headers.set(entry, { row: this.count, lines })
      this.blocks.push({ type: "file", start: this.count++, file })
      if (collapsed.has(entry)) continue
      if (entry.note) this.blocks.push({ type: "note", start: this.count++, file, text: entry.note })
      let end = 1
      for (const part of entry.hunks) {
        const hidden = part.first - end
        if (hidden > 0) this.blocks.push({ type: "gap", start: this.count++, file, hidden })
        end = part.end
        if (!part.runs.length) continue
        const block: Lines = { type: "lines", file, start: this.count, hunk: part }
        this.blocks.push(block)
        lines.push(block)
        this.count += part[this.mode]
      }
    }
  }

  private block(index: number) {
    let lo = 0, hi = this.blocks.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (this.blocks[mid].start <= index) lo = mid
      else hi = mid
    }
    return lo
  }

  at(index: number): Row | undefined {
    if (index < 0 || index >= this.count) return
    const block = this.blocks[this.block(index)]
    const file = this.files[block.file]
    if (block.type !== "lines") return { ...block, file }
    const { start, hunk } = block
    const run = runAt(hunk, this.mode, index - start)
    const separate = !this.split && run.before !== run.after
    const i = index - start - run[this.mode], n = run.before.length
    const offset = separate && i >= n ? i - n : i
    return {
      type: "line", file, run, offset, hunk,
      old: i < n ? run.old + offset : undefined,
      new: (!separate || i >= n) && offset < run.after.length ? run.new + offset : undefined,
    }
  }

  point(index: number, preferred: Side = "new", fallback = true): Point | undefined {
    const row = this.at(index)
    if (row?.type !== "line") return
    const side = row[preferred] === undefined && fallback ? other(preferred) : preferred
    const line = row[side]
    if (line !== undefined) return { file: row.file, row: index, side, line }
  }

  // Binary-search the file's hunks, then the runs in that hunk. Jumping to
  // the last edit should cost about as much as jumping to the first.
  find(file: PatchFile, side: Side, line: number): Point | undefined {
    const lines = this.headers.get(file)?.lines
    if (!lines?.length) return
    let lo = 0, hi = lines.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (lines[mid].hunk.runs[0][side] <= line) lo = mid
      else hi = mid
    }
    const block = lines[lo]
    const run = runAt(block.hunk, side, line)
    const offset = line - run[side]
    if (offset < 0 || offset >= (side === "old" ? run.before : run.after).length) return
    const skip = !this.split && side === "new" && run.before !== run.after ? run.before.length : 0
    return { row: block.start + run[this.mode] + skip + offset, file, side, line }
  }

  // Map the changed lines, excluding surrounding context, to [start, end).
  // The expanded file may combine all of the patch's hunks into one, so
  // resolve by source coordinates instead of relying on hunk identity.
  changes(file: PatchFile, hunk: Hunk) {
    const runs = hunk.runs
    const first = runs.find(run => run.before !== run.after)
    if (!first) return
    let last = runs.length - 1
    while (runs[last].before === runs[last].after) last--
    const tail = runs[last]
    const start = first.before.length ? this.find(file, "old", first.old) : this.find(file, "new", first.new)
    const end = !tail.after.length || this.split && tail.before.length > tail.after.length
      ? this.find(file, "old", tail.old + tail.before.length - 1)
      : this.find(file, "new", tail.new + tail.after.length - 1)
    if (start && end) return { start: start.row, end: end.row + 1 }
  }

  // onDrag reports a local ordinate relative to the pressed number, including
  // negative values. Rune's gutter uses the estimated heights from nav.rs;
  // text selection uses the shaped heights, including wrapped lines and EOF.
  hit(index: number, y: number, heights?: ReadonlyMap<number, number>) {
    const height = (i: number) => {
      const row = this.at(i)
      return row?.type === "file" ? 33 : row?.type === "gap" ? 32 : row?.type === "note" ? 40 : heights?.get(i) ?? 24
    }
    while (y < 0 && index > 0) y += height(--index)
    while (index < this.count - 1) {
      const h = height(index)
      if (y < h) break
      y -= h
      index++
    }
    return { index, y, outside: y < 0 ? -1 : y >= height(index) ? 1 : 0 }
  }
}
