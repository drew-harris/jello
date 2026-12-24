import { inks, pack, unpack, type Ink } from "./syntax.ts"

// Desktop uses Rune's universal lexer for Blood. @pierre/highlights doesn't
// expose it, so share these lexical rules with the GUI's visible-line fallback.
const keywords = new Set(`as async await break const continue defer else enum extern fails fn for if impl
  import in is let loop match move mut namespace needs priv pub return self static struct test trait
  type unsafe use var where while`.split(/\s+/))

function classify(token: string, call: boolean): Ink {
  if (token.startsWith("//")) return "comment"
  if (/^["'`]/.test(token)) return "string"
  if (token.startsWith("@")) return "property"
  if (keywords.has(token)) return "keyword"
  if (/^\d|^(?:true|false|none|None|Some|Ok|Err|[A-Z][A-Z0-9_]+)$/.test(token)) return "constant"
  if (/^[A-Z]|^(?:str|bool|char|byte|[iu](?:8|16|32|64|128|size)|f32|f64|void)$/.test(token)) return "type"
  if (/^[a-z_]/.test(token)) return call ? "primitive" : "plain"
  return /^[=+\-*/%&|!<>?^~]/.test(token) ? "operator" : "punctuation"
}

export function bloodLine(line: string, state = { depth: 0 }) {
  const tokens = /\/\/.*|\/\*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|@?\w+|[^\s]/gu
  const brackets = /\/\*|\*\//g
  let end = 0, marks = ""
  while (end < line.length) {
    const pattern = state.depth ? brackets : tokens
    pattern.lastIndex = end
    const match = pattern.exec(line)
    if (!match) {
      if (state.depth) marks += pack(inks.indexOf("comment"), line.length - end)
      break
    }
    const token = match[0]
    const kind = state.depth || token === "/*" ? "comment" : classify(token, line[pattern.lastIndex] === "(")
    if (token === "/*") state.depth++
    if (token === "*/") state.depth--
    marks += pack(inks.indexOf(kind), pattern.lastIndex - end)
    end = pattern.lastIndex
  }
  return marks
}

// Pack one excerpt's lines in order so block comments carry across rows.
export function bloodMarks(text: string) {
  const state = { depth: 0 }
  return text.split(/\r?\n/).map(line => bloodLine(line, state))
}

// Convert one packed line into bounded runs for lightweight preview surfaces.
export function unpackBlood(line: string, marks: string, visit: (ink: Ink, text: string) => void) {
  let start = 0
  unpack(marks, (ink, end) => {
    if (end > start) visit(ink, line.slice(start, end))
    start = end
  })
  if (start < line.length) visit("plain", line.slice(start))
}
