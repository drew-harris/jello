/*!
 * Jello's TypeScript port of OpenCode Desktop 2.6.7 (opencode-code-view)
 * and Rune 591bc516 (rune-headless/diff and rune-kit-core/diff).
 *
 * MIT License
 * Copyright (c) 2026 Anomaly
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { alignment } from "./words.ts"

export type Side = "old" | "new"
export type Counts = { added: number; removed: number }
// A run is either unchanged (both arrays are the same object), or a block
// of replacements. Keep one copy of the text and materialize cells on demand.
type Lines = {
  old: number
  new: number
  before: string[]
  after: string[]
}
// Offsets within the hunk, and the hunk's total heights in logical rows.
// Compute both during the batched parse, outside the synchronous render.
type Sizes = { unified: number; split: number }
export type Run = Lines & Sizes
export type Hunk = Counts & Sizes & {
  first: number
  end: number
  runs: Run[]
  eof?: Partial<Record<Side, number>>
  syntax?: Record<Side, string[]>
}
export type PatchFile = Counts & {
  path: string
  status: "added" | "deleted" | "modified" | "renamed" | "copied"
  hunks: Hunk[]
  digits: number
  note?: string
}

// Git quotes paths with C escapes and encodes non-ASCII bytes in octal.
function unquote(name: string) {
  if (!name.startsWith('"') || !name.endsWith('"')) return name
  const escapes: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" }
  return name.slice(1, -1).replace(/(?:\\[0-7]{1,3})+|\\(.)/g, (s, ch) => {
    if (ch) return escapes[ch] ?? ch
    const bytes = s.replace(/\\([0-7]{1,3})/g, (_, n) => "%" + (parseInt(n, 8) & 255).toString(16).padStart(2, "0"))
    try { return decodeURIComponent(bytes) } catch { return "\ufffd" }
  })
}

function path(raw: string) {
  const name = raw.startsWith('"') ? /^"(?:[^"\\]|\\.)*"/.exec(raw)?.[0] ?? raw : raw.split("\t", 1)[0].trimEnd()
  return name === "/dev/null" ? "" : unquote(name).replace(/^[ab]\//, "")
}

function gitPaths(raw: string) {
  // Check the middle first: " b/" can occur in the path itself.
  const half = Math.floor(raw.length / 2)
  const middle = raw.startsWith("a/") && raw.startsWith(" b/", half) && raw.slice(2, half) === raw.slice(half + 3)
  const at = raw.startsWith('"') ? /^"(?:[^"\\]|\\.)*"/.exec(raw)?.[0].length
    : middle ? half : raw.search(/ "?b\//)
  if (!at || at < 0) return ["", ""]
  return [path(raw.slice(0, at)), path(raw.slice(at + 1))]
}

function fileHeader(lines: string[]) {
  let [from, to] = lines[0].startsWith("diff --git ") ? gitPaths(lines[0].slice(11)) : ["", ""]
  let oldMode: string | undefined, newMode: string | undefined
  let status: PatchFile["status"] = "modified"
  let binary = false
  for (const line of lines) {
    if (line.startsWith("--- ")) from = path(line.slice(4))
    else if (line.startsWith("+++ ")) to = path(line.slice(4))
    else if (line.startsWith("old mode ")) oldMode = line.slice(9)
    else if (line.startsWith("new mode ")) newMode = line.slice(9)
    else if (line.startsWith("new file mode ")) status = "added"
    else if (line.startsWith("deleted file mode ")) status = "deleted"
    else if (line.startsWith("rename from ") || line.startsWith("copy from ")) from = unquote(line.slice(line.indexOf("from ") + 5))
    else if (line.startsWith("rename to ")) { status = "renamed"; to = unquote(line.slice(10)) }
    else if (line.startsWith("copy to ")) { status = "copied"; to = unquote(line.slice(8)) }
    else if (line.startsWith("Binary files ") || line === "GIT binary patch") binary = true
  }
  if (status === "modified") {
    if (!from) status = "added"
    else if (!to) status = "deleted"
    else if (from !== to) status = "renamed"
  }
  const note = binary ? "Binary file not shown"
    : status === "renamed" || status === "copied" ? "File moved without changes"
    : status === "added" || status === "deleted" ? "Empty file"
    : oldMode && newMode && oldMode !== newMode ? "File mode changed" : "No changes"
  const file: PatchFile = { path: to || from, status, added: 0, removed: 0, digits: 3, note, hunks: [] }
  return file
}

function push(hunk: Hunk, run: Lines) {
  hunk.runs.push({ ...run, unified: hunk.unified, split: hunk.split })
  const a = run.before.length, b = run.after.length
  hunk.unified += run.before === run.after ? a : a + b
  hunk.split += Math.max(a, b)
}

// Matches rune-headless/diff/pairs.rs: an offset may split a replacement
// into three blocks. The resulting order applies to unified view too.
function append(hunk: Hunk, run: Lines) {
  const { before, after } = run
  const offset = alignment(before, after)
  if (!offset) return push(hunk, run)
  const d = Math.max(0, -offset), a = Math.max(0, offset)
  const n = Math.min(before.length, after.length)
  push(hunk, { old: run.old, new: run.new, before: before.slice(0, d), after: after.slice(0, a) })
  push(hunk, { old: run.old + d, new: run.new + a, before: before.slice(d, d + n), after: after.slice(a, a + n) })
  if (before.length > d + n || after.length > a + n)
    push(hunk, { old: run.old + d + n, new: run.new + a + n, before: before.slice(d + n), after: after.slice(a + n) })
}

// Parse the git-format patch JJ already returned. Count both sides instead
// of guessing from prefixes: a source line can itself look like --- or +++.
// Yield between batches on large remote reads, never inside a render.
export async function parsePatch(patch: string, pause?: () => Promise<unknown>, syntax?: string) {
  const files: PatchFile[] = []
  const marks = syntax?.split("\n")
  let side = 0
  let added = 0, removed = 0
  // JJ runs with --color=never, but git patches can also carry ANSI styling
  // and hyperlinks. Strip CSI, OSC, ST-terminated strings and short escapes.
  if (patch.includes("\x1b")) patch = patch.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]?|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|[ -/]*[0-~]|$)/g, "")
  if (patch.includes("\r")) patch = patch.replace(/\r(?=\n|$)/g, "")
  const lines = patch.split("\n")
  let i = 0, yieldAt = 4096
  while (i < lines.length) {
    if (!lines[i].startsWith("diff --git ") &&
      !(lines[i].startsWith("--- ") && lines[i + 1]?.startsWith("+++ ") && lines[i + 2]?.startsWith("@@ "))) {
      i++
      continue
    }
    const start = i++
    while (i < lines.length && !lines[i].startsWith("@@ ") && !lines[i].startsWith("diff --git ")) i++
    const file = fileHeader(lines.slice(start, i))
    if (!file.path) throw new Error("Cannot read the path of a changed file.")
    files.push(file)
    while (lines[i]?.startsWith("@@ ")) {
      if (i >= yieldAt && pause) { await pause(); yieldAt = i + 4096 }
      const meta = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i++])
      if (!meta) throw new Error(`Cannot read the patch for ${file.path}.`)
      let left = Number(meta[2] ?? 1), right = Number(meta[4] ?? 1)
      let old = left ? Math.max(1, Number(meta[1])) : Number(meta[1]) + 1
      let next = right ? Math.max(1, Number(meta[3])) : Number(meta[3]) + 1
      const hunk: Hunk = { first: old, end: old, added: 0, removed: 0, unified: 0, split: 0, runs: [] }
      let run: Lines | undefined
      while (i < lines.length) {
        const line = lines[i], sign = line[0]
        if (sign === "\\") {
          const prev = lines[i - 1][0]
          hunk.eof ??= {}
          if (prev !== "+") hunk.eof.old = old - 1
          if (prev !== "-") hunk.eof.new = next - 1
          i++
          continue
        }
        const context = sign === " " || (!line && i < lines.length - 1)
        if ((!context && sign !== "+" && sign !== "-") || (!left && sign !== "+") || (!right && sign !== "-")) break
        if (!run || context !== (run.before === run.after)) {
          if (run) append(hunk, run)
          const before: string[] = []
          run = { old, new: next, before, after: context ? before : [] }
        }
        if (sign !== "+") { old++; left-- }
        if (sign !== "-") { next++; right-- }
        if (sign === "+") hunk.added++
        if (sign === "-") hunk.removed++
        const dest = sign === "+" ? run.after : run.before
        dest.push(line.slice(1))
        if (++i >= yieldAt && pause) { await pause(); yieldAt = i + 4096 }
      }
      if (run) append(hunk, run)
      if (marks && side + 1 < marks.length) {
        const before = marks[side++], after = marks[side++]
        if (before || after) hunk.syntax = { old: before.split("\t"), new: after.split("\t") }
      }
      hunk.end = old
      file.hunks.push(hunk)
      file.digits = Math.max(file.digits, String(Math.max(old, next) - 1).length)
      file.added += hunk.added
      file.removed += hunk.removed
    }
    if (file.hunks.length) file.note = undefined
    added += file.added
    removed += file.removed
    if (files.length % 256 === 0 && pause) await pause()
  }
  if (!files.length && patch.trim()) throw new Error("No readable file changes in this patch.")
  return { files, added, removed }
}
