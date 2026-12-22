import { lineHeight } from "./layout"

export const headerHeight = 33
const duration = .1
type Range = { start: number; end: number }

export class PageScroll {
  private elapsed: number
  readonly to: number

  constructor(private from: number, amount: number, maxY: number, reduced: boolean, previous?: PageScroll) {
    // Accumulate rapid taps, but reverse immediately from the visible position.
    const base = previous && (previous.to - from) * amount > 0 ? previous.to : from
    this.to = Math.max(0, Math.min(maxY, base + amount))
    this.elapsed = reduced ? duration : 0
  }

  step(seconds: number, maxY: number) {
    this.elapsed += seconds
    const progress = Math.min(1, this.elapsed / duration)
    const position = this.to - (this.to - this.from) * (1 - progress) ** 2
    return { done: progress === 1, target: Math.min(maxY, position) }
  }
}

// The virtual list estimates every unmeasured row at one line. Use the
// same coordinate space, including measured gaps, wrapped lines and notes.
export function hunkCenter(range: Range, heights: ReadonlyMap<number, number>) {
  let center = (range.start + range.end) * lineHeight / 2
  for (const [index, height] of heights) {
    if (index < range.start) center += height - lineHeight
    else if (index < range.end) center += (height - lineHeight) / 2
  }
  return center
}

export class HunkScroll {
  private elapsed: number
  private corrections = 0

  constructor(private range: Range, private from: number, reduced: boolean) {
    this.elapsed = reduced ? duration : 0
  }

  step(seconds: number, y: number, height: number, content: number, heights: ReadonlyMap<number, number>) {
    this.elapsed += seconds
    const progress = Math.min(1, this.elapsed / duration)
    const center = hunkCenter(this.range, heights) - (height + headerHeight) / 2
    // Animate at most one screen, skipping unrelated rows on long jumps.
    const distance = Math.max(-height, Math.min(height, center - this.from))
    const position = center - distance * (1 - progress) ** 2
    const target = Math.max(0, position)
    const close = Math.abs(target - y) < .5
    // A jump can reveal wrapped rows for the first time. Let the host
    // measure those rows and correct the destination, even at reduced motion.
    const done = progress === 1 && (close || ++this.corrections >= 4)
    return { done, target: close ? undefined : target,
      before: Math.max(0, -position), after: Math.max(0, height + position - content) }
  }
}
