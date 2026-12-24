import ui = require("@rune/ui")
import { sonokai } from "../src/gui/themes/sonokai"
import type { SymbolPosition } from "../src/features/intelligence/rpc"
import { bloodLine, unpackBlood } from "../src/features/jj/diff/blood"
import type { Ink } from "../src/features/jj/diff/syntax"

const keywords = new Set(("as async await break case catch class const continue default do else enum export extends " +
  "finally for from function if implements import in instanceof interface let new of private public readonly " +
  "return static switch throw try type typeof var void while yield").split(" "))

function bloodColor(ink: Ink, colors: Record<string, string>) {
  switch (ink) {
    case "plain": return
    case "comment": return colors["syntax-comment"]
    case "string":
    case "regexp": return colors["syntax-string"]
    case "keyword": return colors["syntax-keyword"]
    case "primitive": return colors["syntax-primitive"]
    case "property": return colors["syntax-property"]
    case "type": return colors["syntax-type"]
    case "constant": return colors["syntax-constant"]
    case "punctuation": return colors["syntax-punctuation"] ?? colors["syntax-comment"]
    case "operator": return colors["syntax-operator"] ?? colors["syntax-keyword"]
    case "info": return colors["syntax-info"] ?? colors["syntax-type"]
    case "variable": return colors["syntax-variable"]
    case "diff-add": return colors["syntax-string"]
    case "diff-delete": return colors["syntax-keyword"]
  }
}

// ui.code doesn't expose token events. Keep the original UTF-16 indices on
// rich-text links even when tabs, astral characters or wrapping shift the ink.
export function sourceLine(path: string, line: number, text: string, options: {
  wrap: boolean
  dark: boolean
  selected?: number
  choose?: (position: SymbolPosition, jump: boolean) => void
  marks?: string
}) {
  const { wrap, choose, selected, dark, marks } = options
  const style = { mono: true, size: 12, lineHeight: 20, wrap, noWrap: !wrap, selectable: true, grow: 1, minW: 0 }
  if (!text || text.length > 10000) return ui.text(text, style)
  const colors = sonokai[dark ? "dark" : "light"].overrides as Record<string, string>
  if (/\.blood$/i.test(path)) {
    const parts: UiRichSegment[] = []
    unpackBlood(text, marks ?? bloodLine(text), (ink, content) => {
      const color = bloodColor(ink, colors)
      parts.push(color ? { text: content, color: color as Color } : { text: content })
    })
    return ui.rich(parts, style)
  }
  if (!choose) return ui.text(text, style)
  const parts: UiRichSegment[] = []
  let offset = 0
  for (const match of text.matchAll(/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*|\d+/gu)) {
    const word = match[0]
    const start = match.index
    if (start > offset) parts.push({ text: text.slice(offset, start) })
    offset = start + word.length
    const color = word.startsWith("//") ? colors["syntax-comment"]
      : /^["'`]/.test(word) ? colors["syntax-string"]
      : /^\d|^(true|false|null|undefined)$/.test(word) ? colors["syntax-primitive"]
      : keywords.has(word) ? colors["syntax-keyword"]
      : text[offset] === "(" || /^[A-Z]/.test(word) ? colors["syntax-type"] : "text-base"
    const href = /^[/"'`\d]/.test(word) ? undefined : String(start)
    parts.push({ text: word, color: color as Color, href, underline: start === selected })
  }
  if (offset < text.length) parts.push({ text: text.slice(offset) })
  return ui.rich(parts, { ...style, onLink: e => {
    const segment = e.href && parts.find(p => p.href === e.href)
    if (segment) choose({ path, line, character: Number(e.href), expectedLine: text, text: String(segment.text) }, !!e.mod)
  } })
}
