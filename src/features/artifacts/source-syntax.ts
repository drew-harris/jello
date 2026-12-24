import type { ThemedToken } from "@pierre/diffs"
import { bloodMarks, unpackBlood } from "../jj/diff/blood"
import type { Ink } from "../jj/diff/syntax"

// Match Pierre's CSS-variable tokens declared by source.css.
const colors: Record<Ink, string> = {
  plain: "var(--diffs-foreground)",
  comment: "var(--diffs-token-comment)",
  string: "var(--diffs-token-string)",
  keyword: "var(--diffs-token-keyword)",
  primitive: "var(--diffs-token-function)",
  property: "var(--diffs-token-constant)",
  type: "var(--diffs-token-function)",
  constant: "var(--diffs-token-constant)",
  punctuation: "var(--diffs-token-punctuation)",
  operator: "var(--diffs-token-keyword)",
  regexp: "var(--diffs-token-string)",
  info: "var(--diffs-token-link)",
  variable: "var(--diffs-token-parameter)",
  "diff-add": "var(--diffs-token-inserted)",
  "diff-delete": "var(--diffs-token-deleted)",
}

export function bloodSourceTokens(text: string): ThemedToken[][] {
  const lines = text.split(/\r?\n/)
  return bloodMarks(text).map((marks, index) => {
    const line = lines[index]
    if (!line) return []
    const tokens: ThemedToken[] = []
    let offset = 0
    unpackBlood(line, marks, (ink, content) => {
      tokens.push({ content, offset, color: colors[ink] })
      offset += content.length
    })
    return tokens
  })
}
