import ui = require("@rune/ui")
import { parsePatch, type Counts, type Hunk, type PatchFile, type Side } from "../../src/features/jj/diff/patch"
import type { PatchSource } from "../../src/features/jj/diff/syntax"
import { words } from "../../src/features/jj/diff/words"
import { instant } from "../controls"
import { code, font, small } from "./code"
import { advance, LineLayout, lineHeight, padding } from "./layout"
import { palette, type Palette } from "./palette"
import { Rows, single, text, type Line } from "./rows"
import { headerHeight, HunkScroll, PageScroll } from "./scroll"
import { Selection } from "./selection"
import { TextSelection } from "./text-selection"

interface Display {
  file?: PatchFile
  center?: { file: PatchFile; hunk: Hunk }
  reducedMotion?: boolean
  split?: boolean
  width?: number
  height?: number
  revealLine?: number
  openFile?: (path: string) => void
  focus?: () => void
}

const status = { added: "Added", deleted: "Deleted", renamed: "Moved", copied: "Copied", modified: "Modified" }
const stripeWidth = 3
const numberPadding = { pl: 6, pr: 4 }
const numberWidth = (file: PatchFile) => Math.ceil(file.digits * advance) + numberPadding.pl + numberPadding.pr
// Keep context and edits aligned within a file. Added and deleted files
// only have one set of line numbers, even in a unified diff.
const bothNumbers = (file: PatchFile, split = false) => !split && !single(file)
const gutterWidth = (file: PatchFile, split: boolean) => stripeWidth + (bothNumbers(file, split) ? 2 : 1) * numberWidth(file)
// Rune can apply the previous index at the new position during a scroll.
// Keep the two rows close enough that this doesn't jitter as we slow down.
const anchorHeight = 1 / 256
const measureHeight = 16_384
let sequence = 0

// One view per cached patch. All layout and interaction state stays here,
// including the row callbacks: the host only knows about a virtual list.
export class DiffView {
  private id = 0
  private readonly changed: ScriptSignal
  private readonly viewport: ScriptSignal
  // Full-context files are temporary and may be large. A folded file should
  // be collectible as soon as the review drops its context.
  private readonly collapsed = new WeakSet<PatchFile>()
  private readonly selection = new Selection(new Rows([], false, this.collapsed))
  private readonly characters = new TextSelection()
  private readonly heights = new Map<number, number>()
  private first = 0
  private last = 0
  private extraHeight = 0
  private viewportHeight = 0
  private before = 0
  private after = 0
  private maxY = 0
  private scrollY = 0
  private dragOffset?: number
  private request?: { target: number; index?: number }
  private anchorIndex = 0
  private hovered = false
  private thumbHovered = false
  private file?: PatchFile
  private centered?: Hunk
  private motion?: HunkScroll | PageScroll
  private scrolling?: TaskHandle
  private width?: number
  private scrollTo?: number
  private layout = 0

  private constructor(private ctx: WindowContext, readonly files: PatchFile[], readonly counts: Counts) {
    this.changed = ctx.CreateSignal()
    this.viewport = ctx.CreateSignal()
  }

  static async load(ctx: WindowContext, source: PatchSource) {
    if (!source.patch) return
    const { files, added, removed } = await parsePatch(source.patch, () => task.wait(), source.syntax)
    if (files.length) return new DiffView(ctx, files, { added, removed })
  }

  // JJ Log's file detail has independent selection and folding. Share the
  // parsed patch, so going back to the full preview restores its original view.
  detail() {
    return new DiffView(this.ctx, this.files, this.counts)
  }

  expand(file: PatchFile) {
    if (this.collapsed.delete(file) && this.selection.rows.headers.has(file)) this.rebuild()
  }

  keys() {
    this.changed.Version()
    // Desktop custom diffs leave navigation, Space and Escape to the panel.
    return this.selection.range || this.characters.range ? ["mod+c", "ctrl+c"] : []
  }

  key(chord: string) {
    if (chord === "mod+c" || chord === "ctrl+c") {
      const value = this.characters.copy(this.selection.rows) ?? this.selection.copy()
      if (value !== undefined) this.ctx.services.System.CopyText(value)
    }
  }

  private rebuild(split = this.selection.rows.split, reset = false) {
    const rows = new Rows(this.file ? [this.file] : this.files, split, this.collapsed)
    this.selection.reflow(rows, reset)
    this.resetHeights()
    this.characters.clear()
  }

  private sticky() {
    // A single file only has a header at the top. Pin it as soon as the
    // list moves, without a second render each time a row enters the view.
    if (this.selection.rows.headers.size === 1) {
      if (this.before || (this.request?.target ?? this.scrollY) >= .5) return this.file ?? this.files[0]
      return
    }
    const row = this.first < this.last && this.selection.rows.at(this.first)
    if (row && (row.type !== "file" || !this.first && this.before)) return row.file
  }

  private resetHeights() {
    this.stopScroll()
    this.layout++
    this.heights.clear()
    this.extraHeight = 0
    this.before = this.after = 0
    this.dragOffset = undefined
    this.thumbHovered = false
  }

  private measured(index: number, height: number) {
    if (height === lineHeight) return
    this.extraHeight += height - (this.heights.get(index) ?? lineHeight)
    this.heights.set(index, height)
  }

  stopScroll() {
    if (this.scrolling) task.cancel(this.scrolling)
    this.scrolling = undefined
    this.motion = undefined
    this.request = undefined
  }

  private scroll(target: number) {
    this.request = { target }
    this.viewport.Fire()
  }

  scrollActions(reduced: boolean) {
    const page = (direction: number) => {
      const previous = this.motion instanceof PageScroll ? this.motion : undefined
      // A repeat can arrive after layout but before its onScroll callback.
      const y = previous && this.request?.index !== undefined ? this.request.target : this.scrollY
      const next = new PageScroll(y, direction * this.viewportHeight / 2, this.maxY, reduced, previous)
      if (next.to === y) {
        if (this.motion) {
          this.stopScroll()
          this.viewport.Fire()
        }
        return
      }
      this.animate(next)
    }
    return [
      { key: "ctrl+d", title: "Scroll diff down half a page", icon: "chevron-down", run: () => page(1) },
      { key: "ctrl+u", title: "Scroll diff up half a page", icon: "arrow-up", run: () => page(-1) },
    ] as const
  }

  private centerHunk({ file, hunk }: NonNullable<Display["center"]>, reduced: boolean) {
    const range = this.selection.rows.changes(file, hunk)
    if (!range) return this.stopScroll()
    this.animate(new HunkScroll(range, this.scrollY - this.before, reduced))
  }

  private animate(motion: HunkScroll | PageScroll) {
    // Retarget the running animation on key repeat. Starting a fresh task
    // on each press can starve the host of frames in which to scroll.
    this.motion = motion
    if (this.scrolling) return
    const { rows } = this.selection
    this.scrolling = task.defer(async () => {
      let first = true
      while (this.motion) {
        const seconds = await task.wait()
        const height = this.viewportHeight
        if (!this.motion || height <= 0) break
        if (this.motion instanceof PageScroll) {
          // The first wait can include time the window spent idle. Use
          // that frame to mount the anchor at the current scroll position.
          const step = this.motion.step(first ? 0 : seconds, this.maxY)
          first = false
          this.scroll(step.target)
          if (step.done) break
          continue
        }
        const step = this.motion.step(seconds, this.scrollY, height, rows.count * lineHeight + this.extraHeight, this.heights)
        this.before = step.before
        this.after = step.after
        if (step.target !== undefined) this.scroll(step.target)
        else this.viewport.Fire()
        if (step.done) break
      }
      this.motion = undefined
      this.scrolling = undefined
    })
  }

  // onScroll exposes maxY but no viewport size. A zero-width column with
  // known content measures the available height even when the whole patch
  // fits. It takes no space and can't intercept pointer or wheel input.
  private measureViewport() {
    return ui.col({ key: "diff-height", w: 0, pin: { top: 0, bottom: 0, right: 0 }, scrollY: true,
      onScroll: ({ maxY = 0 }) => {
        this.viewportHeight = measureHeight - maxY
        if (this.maxY) this.viewport.Fire()
      } },
      [ui.box({ h: measureHeight })])
  }

  // A scrolling column reports offsets after layout and coalesces wheel
  // input with our own scroll requests. Only during a jump, catch the first
  // wheel deltas directly. The next frame returns scrolling to the column.
  private interrupt() {
    if (!this.motion || !this.maxY || !this.viewportHeight) return
    let y = this.scrollY
    return ui.canvas({ key: "diff-wheel", pin: { left: 0, right: 0, top: 0, bottom: 0 }, shapes: [],
      onScroll: ({ dy = 0 }) => {
        if (!dy) return
        this.stopScroll()
        y = Math.max(0, Math.min(this.maxY, y - dy))
        this.scroll(y)
      } })
  }

  // The SDK can reveal a row within a scrolling parent. Put a subpixel
  // target at the desired viewport edge so even a partial line can scroll
  // into view. Alternate two indices for successive requests: the host
  // ignores repeated scrollToIndex values. The target takes no layout space.
  private anchor() {
    const request = this.request
    if (!request) return
    // A key repeat can trigger another layout between animation ticks.
    // Re-arm the anchor on every such render or Rune skips the next tick.
    if (request.index === undefined || this.motion instanceof PageScroll) {
      this.anchorIndex = 1 - this.anchorIndex
      request.index = this.anchorIndex
    }
    const edge = request.target > this.scrollY ? request.target + this.viewportHeight - anchorHeight : request.target
    const top = edge - request.index * anchorHeight
    return ui.virtualList({ key: `diff-anchor:${this.id}`, pin: { left: 0, top }, w: 1,
      scrollY: false, count: 2, estimatedRowHeight: 1, version: 0, scrollToIndex: request.index,
      renderRow: () => ui.box({ w: 1, h: anchorHeight }) })
  }

  // Rune's overlay scroll bar: the track starts below the sticky header.
  private scrollBar() {
    if (this.maxY <= 0) return
    const height = this.viewportHeight, track = height - headerHeight - 8
    if (track <= 32) return
    const thumb = Math.max(32, track * height / (height + this.maxY))
    const travel = track - thumb, offset = travel * Math.min(1, (this.request?.target ?? this.scrollY) / this.maxY)
    const color = this.ctx.services.Theme.IsDark() ? "#ffffff" : "#000000"
    return ui.box({ key: "scroll-bar", pin: { top: headerHeight + 4, right: 0, bottom: 4 }, w: 8, revealOnHover: true,
      // A hidden overlay must let a press reach the code underneath.
      onDrag: !this.hovered && this.dragOffset === undefined ? undefined : e => {
        if (e.phase === "up") { this.dragOffset = undefined; this.viewport.Fire(); return }
        const y = e.y ?? 0
        if (e.phase === "down") {
          this.stopScroll()
          if (y >= offset && y < offset + thumb) {
            this.dragOffset = y - offset
            return
          }
          this.dragOffset = thumb / 2
        }
        if (this.dragOffset === undefined || !travel) return
        const position = Math.max(0, Math.min(1, (y - this.dragOffset) / travel))
        this.scroll(position * this.maxY)
      } }, [
      ui.box({ pin: { right: 0, top: offset }, w: 8, h: thumb, pad: 2,
        onHover: e => {
          if (this.thumbHovered === !!e.entered) return
          this.thumbHovered = !!e.entered
          this.viewport.Fire()
        } }, [
        ui.box({ key: "thumb", w: 4, h: thumb - 4, radius: 2,
          fill: `${color}${this.thumbHovered || this.dragOffset !== undefined ? "33" : "14"}` }),
      ]),
    ])
  }

  private toggle(file: PatchFile) {
    const sticky = this.sticky() === file
    if (!this.collapsed.delete(file)) this.collapsed.add(file)
    this.rebuild()
    if (sticky) this.scrollTo = this.selection.rows.headers.get(file)?.row
    this.changed.Fire()
  }

  private header(file: PatchFile, p: Palette, display: Display, sticky = false) {
    const { path, status: kind } = file
    const slash = path.lastIndexOf("/") + 1
    const name = path.slice(slash), dir = path.slice(0, slash)
    const show = file.added + file.removed > 0
    const color = kind === "added" ? p.ink["diff-add"] : kind === "deleted" ? p.ink["diff-delete"] : "status-info"
    const action = this.collapsed.has(file) ? "Expand file" : "Collapse file"
    const label = `${path}, ${status[kind]}${show ? `, +${file.added}, -${file.removed}` : ""}, ${action}`
    const open = display.openFile && (display.file || this.files.length === 1)
    const title = { size: 13, weight: 440, lineHeight: 16, tracking: -.04, tabular: true }
    const count = { size: 11, weight: 440, lineHeight: 11, tracking: .05, dir: "ltr" } as const
    const header = ui.frame({ key: "file-header", ...instant, direction: "row", w: "full",
      px: 16, py: 8, gap: 8, align: "center", fill: "bg-base",
      border: "border-base", borderSides: [0, 0, 1, 0], role: "button", label, cursor: "pointer",
      onPress: () => this.toggle(file) }, [
      ui.row({ key: "title", minW: 0, grow: 1, shrink: true, gap: 6, align: "center" }, [
        ui.row({ key: "status", w: 16, h: 16, center: true }, [
          ui.text(kind === "added" ? "A" : kind === "deleted" ? "D" : "M",
            { ...title, size: 11, lineHeight: 11, weight: 530, color }),
        ]),
        ui.icon(`file:${name}`, { key: "file-icon", size: 16 }),
        ui.text(name, { ...title, key: "name", weight: 530, color: "text-chrome", noWrap: true }),
        !!dir && ui.text(dir, { ...title, key: "dir", minW: 0, shrink: true, truncate: true, fadeOut: true, color: "text-muted" }),
      ]),
      ui.row({ key: "counts", gap: 8, align: "center" }, [
        show && ui.text(`+${file.added}`, { ...count, key: "adds", color: "status-success" }),
        show && ui.text(`-${file.removed}`, { ...count, key: "dels", color: "status-danger" }),
      ]),
      !!open && ui.box({ pin: { top: 0, left: 36, right: 66 }, h: headerHeight, cursor: "pointer", role: "button",
        label: `Open working file: ${path}`, help: `Open working file: ${path}`, onPress: () => display.openFile!(path) }),
    ])
    return ui.row({ key: sticky ? "sticky" : undefined, w: "full", h: headerHeight, align: "center",
      pin: sticky ? { top: 0, left: 0, right: 0 } : undefined }, [header])
  }

  private drag(index: number, side: Side, e: UiEvent, focus?: () => void) {
    const state = this.selection
    if (e.phase === "down") {
      this.stopScroll()
      focus?.()
      this.characters.clear()
      state.down(index, side, !!e.shift)
    } else if (e.phase === "move") {
      if (!state.move(e.y ?? 0)) return
    } else if (e.phase !== "up" || !state.up(!!e.cancelled)) return
    this.changed.Fire()
  }

  private measure(row: Line, side: Side) {
    const split = this.selection.rows.split, width = this.width ?? 600
    const cell = split && !single(row.file) ? (width - 1) / 2 : width
    return new LineLayout(text(row, side), cell - gutterWidth(row.file, split) - padding.pl - padding.pr)
  }

  private dragText(row: Line, index: number, side: Side, layout: LineLayout, e: UiEvent, focus?: () => void) {
    const { x = 0, y = 0 } = e
    const state = this.characters
    if (e.phase === "down") {
      this.stopScroll()
      focus?.()
      // Rune makes the rich text selectable; its surrounding padding only
      // participates in hover. fx is relative to the whole code cell.
      if (x < padding.pl || e.fx && e.fx > 0 && x > x / e.fx - padding.pr) return this.clearText()
      if (!state.down(index, side, text(row, side), layout, x, y, !!e.shift)) return
    } else if (e.phase === "move") {
      if (!state.move(this.selection.rows, this.heights, x, y,
        (line, column, i) => i === index ? layout : this.measure(line, column))) return
    } else {
      if (e.phase === "up") state.up()
      return
    }
    this.changed.Fire()
  }

  private clearText() {
    if (!this.characters.range) return
    this.characters.clear()
    this.changed.Fire()
  }

  private line(row: Line, index: number, p: Palette, display: Display) {
    const { split, focus } = display
    const { file, run, offset } = row
    const state = this.selection
    const paired = split && !single(file)
    const numberW = numberWidth(file)
    const context = run.before === run.after
    const changes = !context && offset < run.before.length && offset < run.after.length
      ? words(run.before[offset], run.after[offset]) : {}
    let height = 24
    const cell = (side: Side) => {
      const n = row[side]
      if (n === undefined) return ui.box({ key: side, grow: 1, minW: 0, fill: p.empty })
      const add = side === "new"
      const cursor = state.cursor?.row === index && (!split || state.cursor.side === side)
      const selected = state.includes(index, split ? side : undefined)
      const fill = cursor ? p.hover : selected ? p.selected : context ? p.bg : add ? p.add : p.del
      const bar = context ? undefined : add ? p.added : p.removed
      const number = (column: Side) => ui.row({
        key: split ? "n" : column === "old" ? "no" : "nn", w: numberW, minH: 24,
        ...numberPadding, justify: "end", align: "start", cursor: "pointer", fill: split ? fill : undefined,
        onDrag: e => this.drag(index, column, e, focus),
      }, [
        row[column] !== undefined && ui.text(String(row[column]), { ...font,
          color: selected ? p.ink.plain : bar ?? "text-faint" }),
      ])
      const stripe = ui.box({ key: "bar", w: stripeWidth, fill: bar })
      const layout = this.measure(row, side)
      const span = !split || side === this.characters.range?.side ? this.characters.span(row, index) : undefined
      const body = code(row, side, layout, p, fill, changes[side], span,
        e => this.dragText(row, index, side, layout, e, focus),
        e => {
          if (e.entered && this.characters.hover(state.rows, side)) this.changed.Fire()
        })
      height = Math.max(height, body.height)
      const label = `${context ? "Line" : add ? "Added, line" : "Removed, line"} ${n}: ${text(row, side).slice(0, 4096)}`
      return ui.row({ key: split ? side : "line", w: split ? undefined : "full", grow: split ? 1 : undefined,
        minW: 0, minH: 24, align: "stretch", role: "listitem", label, fill, hover: p.hover, hoverGroup: true }, [
        cursor && ui.box({ pin: { top: 0, right: 0, left: 0, bottom: 0 }, border: "border-focus", borderWidth: 1 }),
        ...(bothNumbers(file, split) ? [
          ui.row({ key: "gutter", fill, align: "stretch" }, [stripe, number("old"), number("new")]),
        ] : [stripe, number(side)]),
        body.node,
      ])
    }
    const node = paired ? ui.row({ minH: 24, w: "full", align: "stretch" }, [
      cell("old"), ui.box({ key: "divider", w: 1, fill: "border-base" }), cell("new"),
    ]) : cell(row.new === undefined ? "old" : "new")
    this.measured(index, height)
    return node
  }

  render(display: Display = {}) {
    const state = this.selection
    const { file, center, split = false, width, height, revealLine, reducedMotion = false } = display
    const different = !this.id || this.file !== file
    const reflow = different || state.rows.split !== split
    const resized = this.width !== width
    this.width = width
    if (reflow) {
      // Rune suppresses identical onScroll events by path, even on a return
      // visit. Give each visit a fresh path so we always get the scroll extent.
      // Keep it stable for context, layout changes and hunk jumps.
      if (!this.id || this.file?.path !== file?.path) {
        this.id = ++sequence
        this.hovered = false
        this.first = this.last = 0
        this.scrollY = this.maxY = 0
      }
      this.file = file
      this.rebuild(split, different)
      if (different) this.scrollTo = undefined
      if (revealLine && file) this.scrollTo = state.rows.find(file, "new", revealLine)?.row
    } else if (resized) {
      this.resetHeights()
      this.characters.clear()
    }
    const jump = center?.hunk !== this.centered
    if (reflow || resized || jump) {
      this.centered = center?.hunk
      if (center && jump) {
        this.characters.clear()
        state.reflow(state.rows, true)
      }
      // A layout change keeps the current edit centered without replaying
      // its navigation animation, including when remote context arrives.
      if (center) this.centerHunk(center, reducedMotion || !jump)
      else this.stopScroll()
    }
    const rows = state.rows
    const p = palette(this.ctx.services.Theme, this.ctx.services.Windows)
    const selected = !!(state.cursor || state.range || this.characters.range)
    const version = `${this.layout}:${this.changed.Version()}:${p.key}:${!!this.before}:${selected}`
    this.viewport.Version()
    const sticky = this.sticky()
    const standalone = !display.focus
    const key = `jello-diff:${this.id}`
    // JJ Diff needs Rune's offscreen measurements to match ours for hunk
    // centering. Invalidate both on reflow, never on a hunk jump.
    const listKey = standalone ? `diff-rows:${this.id}` : `diff-rows:${this.id}:${this.layout}`
    const props = standalone ? { ...display, focus: () => this.ctx.services.Layout.Focus(key) } : display
    if (rows.count > 1_000_000) return ui.text("Too many lines to display. Select a single file.", { pad: 12 })
    const list = ui.virtualList({ key: listKey, ...instant, mt: this.before,
      label: "Diff", role: "list", w: "full", scrollY: false, minH: 0, estimatedRowHeight: lineHeight,
      count: rows.count, version, scrollToIndex: this.scrollTo,
      onVisibleRows: rows.headers.size === 1 ? undefined : ({ first = 0, last = 0 }) => {
        if (state.rows !== rows) return
        const before = this.sticky()
        this.first = first
        this.last = last
        if (this.sticky() !== before) this.viewport.Fire()
      },
      renderRow: index => {
        const row = rows.at(index)
        if (!row) return ui.box({})
        if (row.type !== "line") this.measured(index, row.type === "file" ? headerHeight : row.type === "gap" ? 32 : 40)
        if (row.type === "file") return !index && this.before ? ui.box({ h: headerHeight }) : this.header(row.file, p, props)
        if (row.type === "gap") {
          const label = `${row.hidden} unmodified ${row.hidden === 1 ? "line" : "lines"}`
          return ui.row({ w: "full", h: 32, px: 7.8, fill: p.gap, align: "center", label,
            onPress: () => this.clearText() }, [
            ui.text(label, { key: "count", size: 13, weight: 440, tracking: -.04, lineHeight: 32, color: "text-faint" }),
          ])
        }
        if (row.type === "note") return ui.row({ w: "full", h: 40, align: "center", onPress: () => this.clearText(),
          pl: gutterWidth(row.file, split) + padding.pl }, [ui.text(row.text, small)])
        return this.line(row, index, p, props)
      },
    })
    return ui.frame({ key, ...instant, dir: "ltr", w: "full", h: height, grow: height ? undefined : 1, minH: 0,
      clip: true, fill: p.bg, hoverGroup: true, onPress: () => this.clearText(),
      onHover: e => {
        this.hovered = !!e.entered
        if (this.maxY) this.viewport.Fire()
      },
      focusable: standalone, keys: standalone ? this.keys() : undefined,
      onKey: standalone ? e => this.key(e.keyName ?? "") : undefined }, [
      this.measureViewport(),
      ui.col({ key: `scroll:diff-rows:${this.id}`, scrollY: true, w: "full", grow: 1, minH: 0,
        onScroll: ({ y = 0, maxY = 0 }) => {
          if (state.rows !== rows || this.scrollY === y && this.maxY === maxY) return
          // A late event for the last frame must not discard the next
          // animation target before anchor() has rendered it.
          if (this.scrollY !== y && this.request?.index !== undefined) this.request = undefined
          this.scrollY = y
          this.maxY = maxY
          // The frame task already requests a redraw with the next target.
          if (!(this.motion instanceof PageScroll)) this.viewport.Fire()
        } }, [list, this.after > 0 && ui.box({ key: "end-space", h: this.after }), this.anchor()]),
      this.interrupt(),
      sticky && this.header(sticky, p, props, true),
      this.scrollBar(),
    ])
  }
}
