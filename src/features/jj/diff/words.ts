// Rune's pairs.rs and words.rs (MIT, see patch.ts). Offsets here are UTF-16
// indices into the original line, before tab expansion and wrapping.
function similarity(a: string, b: string) {
  if (a === b) return 1
  const min = Math.min(a.length, b.length)
  let start = 0, end = 0
  while (start < min && a[start] === b[start]) start++
  while (start + end < min && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return (start + end) / Math.max(a.length, b.length)
}

// Positive offsets skip additions, negative offsets skip deletions.
export function alignment(before: string[], after: string[]) {
  const n = Math.min(before.length, after.length)
  const extra = after.length - before.length
  if (!n || !extra || n * (Math.abs(extra) + 1) > 4096) return 0
  const strip = (s: string) => s.replace(/\s+/g, "")
  const a = (extra > 0 ? before : after).map(strip)
  const b = (extra > 0 ? after : before).map(strip)
  let best = n / 2, at = 0
  for (let i = 0; i < n; i++) best += similarity(a[i], b[i])
  for (let j = 1; j <= Math.abs(extra) && best < n; j++) {
    let score = 0
    for (let i = 0; i < n; i++) score += similarity(a[i], b[i + j])
    if (score > best) { at = j; best = score }
  }
  return extra < 0 && at ? -at : at
}

export type Span = { start: number; end: number }
export type Words = { old?: Span; new?: Span }

// Same tokens as diffWordsWithSpace: Latin words, whitespace and individual
// punctuation / other code points. Repeated words match left to right.
function tokens(s: string) {
  return s.match(/[\w\u00ad\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02c6\u02c8-\u02d7\u02de-\u02ff\u1e00-\u1eff]+|\s+|./gu) ?? []
}

// Forward Myers, retaining only the first and last edit on each side of a
// path. Desktop paints the entire intervening span, including common words.
export function words(before: string, after: string): Words {
  if (before === after || before.length > 1000 || after.length > 1000) return {}
  const a = tokens(before), b = tokens(after)
  let prefix = 0
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++
  const range = (t: string[], from: number, to: number) => {
    if (from < 0 || to <= from) return
    const start = t.slice(0, from).join("").length
    return { start, end: start + t.slice(from, to).join("").length }
  }
  let m = a.length, n = b.length
  while (m > prefix && n > prefix && a[m - 1] === b[n - 1]) { m--; n-- }
  // Only trim a suffix if its first token cannot match earlier in either
  // line. This matters for repeated delimiters such as f(a, b) -> f(a).
  if (m < a.length && (a.slice(prefix, m).includes(a[m]) || b.slice(prefix, n).includes(a[m]))) {
    m = a.length
    n = b.length
  }
  const full = () => ({ old: range(a, prefix, m), new: range(b, prefix, n) })
  if (prefix === m || prefix === n || (m === prefix + 1 && n === prefix + 1)) return full()
  // Rune's outer_tokens_absent: when every endpoint must change, no
  // interior match can shorten the enclosing highlight.
  const hasEndpoint = (tokens: string[], until: number, first: string, last: string) => {
    for (let i = prefix; i < until; i++) if (tokens[i] === first || tokens[i] === last) return true
    return false
  }
  if (!hasEndpoint(a, m, b[prefix], b[n - 1]) && !hasEndpoint(b, n, a[prefix], a[m - 1])) return full()
  type Path = { x: number; del: number; delEnd: number; add: number; addEnd: number }
  const paths: (Path | undefined)[] = []
  const zero = n + 1
  paths[zero] = { x: prefix, del: -1, delEnd: -1, add: -1, addEnd: -1 }
  let budget = 65536
  for (let distance = 1; distance <= m + n - 2 * prefix; distance++) {
    const first = Math.max(-distance, distance - 2 * (n - prefix))
    const last = Math.min(distance, 2 * (m - prefix) - distance)
    for (let d = first; d <= last; d += 2) {
      // Bound work per visible pair even for adversarial minified lines.
      if (--budget < 0) return full()
      const remove = paths[zero + d - 1], insert = paths[zero + d + 1]
      let path: Path
      if (insert && insert.x - d <= n && (!remove || remove.x >= m || remove.x < insert.x)) {
        const y = insert.x - d
        path = { ...insert, add: insert.add < 0 ? y - 1 : insert.add, addEnd: y }
      } else if (remove && remove.x < m) {
        const x = remove.x + 1
        path = { ...remove, x, del: remove.del < 0 ? x - 1 : remove.del, delEnd: x }
      } else {
        paths[zero + d] = undefined
        continue
      }
      while (path.x < m && path.x - d < n && a[path.x] === b[path.x - d]) path.x++
      if (path.x === m && path.x - d === n)
        return { old: range(a, path.del, path.delEnd), new: range(b, path.add, path.addEnd) }
      paths[zero + d] = path
    }
  }
  return full()
}
