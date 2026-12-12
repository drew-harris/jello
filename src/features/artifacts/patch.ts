// A nonempty unified range names its first line; an empty one names the gap
// after the preceding line. Track both sides as the number of lines before it.
function range(before: number, count: number) {
  return `${count ? before + 1 : before},${count}`
}

function sliceHunk(hunk: string, start: number, end: number) {
  const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@([^\n]*\n)/.exec(hunk)
  if (!header) return ""
  let oldBefore = Number(header[1]) - (header[2] === "0" ? 0 : 1)
  let newBefore = Number(header[3]) - (header[4] === "0" ? 0 : 1)
  if (newBefore > end || Math.max(1, newBefore + Number(header[4] ?? 1)) < start) return ""

  // Keep each "\ No newline ..." marker attached to its source row.
  const rows = hunk.slice(header[0].length).split(/(?<=\n)(?!\\)/)
  const kept: string[] = []
  let oldCount = 0
  let newCount = 0
  let changed = false
  function include(row: string, line: number) {
    if (line < start) {
      if (row[0] !== "+") oldBefore++
      if (row[0] !== "-") newBefore++
    } else if (line <= end) {
      if (row[0] !== "+") oldCount++
      if (row[0] !== "-") newCount++
      if (row[0] !== " ") changed = true
      kept.push(row)
    }
  }

  let line = newBefore
  for (let i = 0; i < rows.length && line <= end;) {
    if (rows[i][0] !== "-") {
      include(rows[i++], ++line)
      continue
    }

    // Pair replacements by position, anchoring surplus removals to the last
    // replacement. With no additions the anchor stays on the preceding line.
    const first = i
    while (rows[i]?.[0] === "-") i++
    let additions = 0
    while (rows[i + additions]?.[0] === "+") additions++
    for (let j = first; j < i; j++) {
      include(rows[j], Math.max(1, line + Math.min(j - first + 1, additions)))
    }
  }

  if (!changed) return ""
  return `@@ -${range(oldBefore, oldCount)} +${range(newBefore, newCount)} @@${header[5]}${kept.join("")}`
}

/**
 * Clip one JJ file patch to an inclusive, one-based range on the new side.
 * Pure deletions belong to the preceding survivor (including at EOF), or
 * line 1 at BOF and for a completely deleted file. Binary and metadata-only
 * changes have no line coordinates and pass through intact.
 */
export function slicePatch(patch: string, start = 1, end = Infinity): string {
  if (start > end || end < 1) return ""
  if (start <= 1 && end === Infinity) return patch
  // Only LF starts a patch row; source text can contain other JS line separators.
  const hunks = patch.split(/(?<=\n)(?=@@ -)/)
  const header = patch.startsWith("@@ -") ? "" : hunks.shift()!
  if (!hunks.length) return patch
  const body = hunks.map((hunk) => sliceHunk(hunk, start, end)).join("")
  return body ? header + body : ""
}
