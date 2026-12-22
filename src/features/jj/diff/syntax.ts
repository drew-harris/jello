// Syntax role order on the wire. The server supplies token boundaries only;
// switching themes, columns and files never requires another remote read.
export const inks = [
  "plain", "comment", "string", "keyword", "primitive", "property", "type", "constant",
  "punctuation", "operator", "regexp", "info", "variable", "diff-add", "diff-delete",
] as const
export type Ink = typeof inks[number]
export type PatchSource = { patch: string; syntax?: string }

// One UTF-16 unit per run: low 4 bits = role, remaining bits = length - 1.
// Stay clear of control characters and the surrogate range. Tabs separate
// lines; each hunk contributes two newline-terminated sides in patch order.
export function pack(ink: number, length: number) {
  let out = ""
  while (length > 0) {
    const take = Math.min(length, 3200)
    out += String.fromCharCode(32 + (take - 1) * 16 + ink)
    length -= take
  }
  return out
}

export function unpack(marks: string, visit: (ink: Ink, end: number) => void) {
  let end = 0
  for (let i = 0; i < marks.length; i++) {
    const value = marks.charCodeAt(i) - 32
    end += 1 + (value >> 4)
    visit(inks[value & 15] ?? "plain", end)
  }
}
