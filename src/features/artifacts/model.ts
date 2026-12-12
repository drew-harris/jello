import { isRevisionID } from "../jj/diff/tab.ts"

export const languages = ["jello-quote", "jello-diff", "jello-stack", "jello-session"] as const
type Lines = [number, number][]
export type Quote = { type: "quote"; path: string; start: number; end: number; highlights: Lines }
export type Comparison = { type: "diff"; path: string; scope: "change" | "pr"; start?: number; end?: number;
  highlights: Lines; head?: string; base?: string }
export type Frame = { symbol: string; path?: string; line?: number; depth: number; tag?: string; note?: string }
type Chain = { type: "stack"; title?: string; frames: Frame[] }
type Session = { type: "session"; sessionId: string; title?: string }
export type Card = Quote | Comparison | Chain | Session
export type Excerpt = { text: string; start: number; end: number }
export type Patch = {
  patch: string
  head: string
  commitID: string
  baseCommitID?: string
  note?: string
}

function requireValid(test: unknown): asserts test {
  if (!test) throw new Error("Invalid Jello reference.")
}
function object(input: unknown, fields: string): asserts input is Record<string, unknown> {
  const keys = fields.split(" ")
  requireValid(input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).every(k => keys.includes(k)))
}
function text(value: unknown, limit = 240) {
  requireValid(typeof value === "string" && value.trim() && value.length <= limit && !/[\0-\x08\x0b-\x1f]/.test(value))
  return value
}
function optional(value: unknown, limit?: number) {
  return value === undefined ? undefined : text(value, limit)
}
export function relativePath(value: unknown) {
  const path = text(value, 2048)
  requireValid(path.trim() === path && !/[\\:\t\n]/.test(path) && !path.split("/").some(part => !part || part === "." || part === ".."))
  return path
}
function line(value: unknown) {
  requireValid(typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 1_000_000)
  return value
}
export function highlights(value: unknown, start = 1, end = 1_000_000): Lines {
  const items = value === undefined ? [] : Array.isArray(value) ? value : [value]
  requireValid(items.length <= 100)
  const ranges: Lines = []
  for (const item of items) {
    let low, high
    if (typeof item === "string") {
      const match = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(item)
      requireValid(match)
      low = line(Number(match[1]))
      high = line(Number(match[2] ?? match[1]))
    } else low = high = line(item)
    requireValid(low <= high)
    if (high >= start && low <= end) ranges.push([Math.max(low, start), Math.min(high, end)])
  }
  const result: Lines = []
  for (const pair of ranges.sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1)
    if (last && last[1] + 1 >= pair[0]) last[1] = Math.max(last[1], pair[1])
    else result.push(pair)
  }
  return result
}
function frame(value: unknown): Frame {
  object(value, "symbol path line depth tag note")
  const depth = value.depth ?? 0
  requireValid(typeof depth === "number" && Number.isInteger(depth) && depth >= 0 && depth <= 6)
  requireValid((value.path === undefined) === (value.line === undefined))
  return { symbol: text(value.symbol), tag: optional(value.tag, 40), note: optional(value.note, 800), depth,
    ...(value.path === undefined ? {} : { path: relativePath(value.path), line: line(value.line) }) }
}
function revision(value: unknown) {
  if (value === undefined) return
  const id = text(value, 64)
  requireValid(isRevisionID(id))
  return id
}

export function parseCard(language: string, code: string): Card | undefined {
  if (code.length > 16_384) return
  try {
    const value: unknown = JSON.parse(code)
    if (language === "jello-session") {
      object(value, "sessionId title")
      const sessionId = text(value.sessionId, 160)
      requireValid(/^ses_[\w-]+$/.test(sessionId))
      return { type: "session", sessionId, title: optional(value.title) }
    }
    if (language === "jello-stack") {
      object(value, "title frames")
      requireValid(Array.isArray(value.frames) && value.frames.length > 0 && value.frames.length <= 24)
      return { type: "stack", title: optional(value.title), frames: value.frames.map(frame) }
    }
    if (language !== "jello-quote" && language !== "jello-diff") return
    const quote = language === "jello-quote"
    object(value, `path startLine endLine line highlight${quote ? "" : " head base scope"}`)
    const path = relativePath(value.path)
    if (value.line !== undefined) requireValid(value.startLine === undefined && value.endLine === undefined)
    const start = value.line !== undefined ? line(value.line) : value.startLine === undefined ? undefined : line(value.startLine)
    const end = value.endLine === undefined ? start : line(value.endLine)
    requireValid(start && end ? end >= start && end - start < 400 : !start && !end)
    const marked = highlights(value.highlight, start, end)
    if (quote) {
      requireValid(start && end)
      return { type: "quote", path, start, end, highlights: marked }
    }
    const scope = value.scope === undefined ? "pr" : value.scope
    requireValid(scope === "change" || scope === "pr")
    const head = revision(value.head)
    const base = revision(value.base)
    requireValid(!base || (head && scope === "pr"))
    return { type: "diff", path, scope, start, end, head, base, highlights: marked }
  } catch { return }
}
