import { graphRowID, layoutHistory, type GraphRow } from "../tree/layout"
import type { TreeCommit } from "../tree/model"
import type { DiffTarget } from "../diff/tab"

export const presets = [
  ["Default log", ""],
  ["Working copy and ancestors", "::@"],
  ["My changes", "mine() & mutable()"],
  ["All mutable changes", "mutable()"],
  ["Bookmarks", "bookmarks()"],
  ["Workspaces", "working_copies()"],
  ["Conflicts", "conflicts()"],
  ["All revisions", "all()"],
] as const

export function logView(commits: TreeCommit[], search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const filtered = !words.length ? commits : commits.filter(c => {
    const haystack = [c.changeID, c.commitID, c.author, c.description, ...c.bookmarks, ...c.bookmarkLabels ?? [],
      ...c.workspaceNames ?? [], ...c.workspaceRoots ?? [],
      c.current ? "@" : "", c.conflict ? "conflict" : "", c.empty ? "empty" : "", c.divergent ? "divergent" : ""].join(" ").toLowerCase()
    return words.every(word => haystack.includes(word))
  })
  // Rebuild the graph for visible revisions: a hidden parent ends in a stub,
  // never a fabricated connection to the next matching row.
  return layoutHistory(filtered)
}

export function workspaces(c: TreeCommit) {
  return (c.workspaceNames ?? []).map((name, i) => {
    const root = c.workspaceRoots?.[i]
    const label = root && /^jello-.*-[0-9a-f-]{36}$/.test(name) ? root.split(/[\\/]/).pop() || name : name
    return { name, root, label }
  })
}

export function cursorIndex(rows: GraphRow[], selected: string) {
  const exact = rows.findIndex(r => r.id === selected)
  if (exact >= 0) return exact
  const current = rows.findIndex(r => r.commit.current)
  return current >= 0 ? current : rows.length ? 0 : -1
}

export function relatives(rows: GraphRow[], row: GraphRow, parent: boolean) {
  if (parent) return row.commit.parents.flatMap(id => rows.filter(r => r.commit.commitID === id))
  return rows.filter(r => r.commit.parents.includes(row.commit.commitID))
}

export function target(directory: string, head: TreeCommit, base?: TreeCommit, file?: string): DiffTarget {
  // A pinned comparison must match the preview even after @ is rewritten.
  if (base && base.commitID !== head.commitID)
    return { directory, file, commitID: head.commitID, baseID: base.commitID }
  return { directory, file, commitID: head.commitID, changeID: head.changeID, divergent: head.divergent }
}

export function rebaseProblem(source: TreeCommit, destination: TreeCommit, commits: TreeCommit[]) {
  if (source.immutable || /^0+$/.test(source.commitID)) return "The source is immutable."
  if (!commits.some(c => c.commitID === source.commitID)) return "Source changed. Cancel and select it again."
  if (source.commitID === destination.commitID) return "Choose a different destination."
  if (source.parents.length === 1 && source.parents[0] === destination.commitID) return "Already on this parent."
}

export const isRoot = (row: TreeCommit) => /^0+$/.test(row.commitID)
export const short = (row: TreeCommit) => graphRowID(row).slice(0, 8)
export const subject = (row: TreeCommit) => isRoot(row) ? "Root" : row.description.split("\n")[0] || "No description"

export function geometry(width: number, height: number, below: boolean, ratio: number) {
  const vertical = width < 730 || below
  const span = vertical ? height : width
  const minSize = vertical ? 110 : 316
  const minPreview = vertical ? 128 : 320
  const maxSize = Math.max(minSize, span - minPreview - 6)
  const extent = Math.min(Math.max(minSize, Math.round(span * ratio)), maxSize)
  return { vertical, span, minSize, maxSize, extent, logWidth: vertical ? width : extent }
}
