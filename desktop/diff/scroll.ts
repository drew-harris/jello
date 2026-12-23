import { lineHeight } from "./layout"

export const headerHeight = 33
const hunkDuration = .1
type Range = { start: number; end: number }

export class PageScroll {
  private position: number
  private velocity: number
  private readonly reach: number
  private sincePress = 0
  private readonly repeatGap?: number
  private readonly releaseAfter?: number
  readonly to: number

  constructor(from: number, amount: number, maxY: number, private reduced: boolean, previous?: PageScroll) {
    // The host reports scroll offsets after layout. Continue from our last
    // frame on repeat, but reverse from the visible position without coasting.
    const forward = previous && (previous.to - previous.position) * amount > 0 ? previous : undefined
    this.position = forward?.position ?? from
    this.velocity = forward?.velocity ?? 0
    // Cruise at about two viewports per second. At 60 Hz this keeps a
    // typical 600-point viewport moving by less than one line per frame.
    this.reach = Math.abs(amount) * .24
    // Frame shortcuts have no key-up event. Two quick taps still travel a
    // full page; after three rapid presses, stop when a repeat goes missing.
    if (forward && forward.sincePress <= .12) {
      this.repeatGap = forward.sincePress
      if (forward.repeatGap !== undefined) {
        // Key events can arrive in batches. Keep the longer recent interval.
        this.releaseAfter = Math.max(.025, this.repeatGap, forward.repeatGap)
      }
    }
    const base = forward?.to ?? from
    const pagePending = !reduced && Math.abs(base - this.position) > Math.abs(amount)
    this.to = Math.max(0, Math.min(maxY, pagePending ? base : base + amount))
  }

  step(seconds: number, maxY: number) {
    const end = Math.min(maxY, this.to)
    if (this.reduced) return { done: true, target: end }

    // Limit jumps after a stalled frame. Small integration steps keep the
    // cruising speed consistent across 30, 60 and 120 Hz displays.
    const elapsed = Math.min(seconds, 1 / 30)
    this.position = Math.min(this.position, maxY)
    this.sincePress += seconds
    // Allow a frame for the next key event to arrive after the frame task.
    if (this.releaseAfter !== undefined && this.sincePress > this.releaseAfter + elapsed + .001)
      return { done: true, target: this.position }

    const steps = Math.max(1, Math.ceil(elapsed * 120))
    const dt = elapsed / steps
    const rate = 36
    const decay = Math.exp(-rate * dt)
    for (let i = 0; i < steps; i++) {
      // A critically damped spring with a bounded pull. Repeats extend
      // the destination without accelerating past the cruising speed.
      const distance = end - this.position
      const pull = Math.max(-this.reach, Math.min(this.reach, distance))
      const change = (this.velocity - rate * pull) * dt
      this.position += pull * (1 - decay) + change * decay
      this.velocity = (this.velocity - rate * change) * decay
      const remaining = end - this.position
      if (Math.abs(remaining) < .5 || distance * remaining <= 0) return { done: true, target: end }
    }
    return { done: false, target: this.position }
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
    this.elapsed = reduced ? hunkDuration : 0
  }

  step(seconds: number, y: number, height: number, content: number, heights: ReadonlyMap<number, number>) {
    this.elapsed += seconds
    const progress = Math.min(1, this.elapsed / hunkDuration)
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
