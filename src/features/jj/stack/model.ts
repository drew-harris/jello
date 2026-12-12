import type { TreeCommit } from "../tree/model"
import type { DiffTarget } from "../diff/tab"

export interface Change extends TreeCommit {
  added: number
  removed: number
  conflicting: string[]
}
export interface Stack {
  changes: Change[] // newest first, following actual parent edges
  base: string
  branch: string
  protectedNames: string[]
  warning?: string
}
export interface StackWrite {
  action: "create" | "rename" | "move" | "remove" | "insert" | "describe" | "edit" | "abandon"
  commitID: string
  name?: string
  value?: string
  expected: string
}

export const identity = (row: Change) => row.divergent ? row.commitID : row.changeID
export const boundaries = (stack: Stack, row: Change) => row.bookmarks.filter(name => !stack.protectedNames.includes(name))
export const signature = (stack: Stack) => JSON.stringify([stack.branch, stack.base, stack.changes.map(c => [c.commitID, c.bookmarks, c.current, c.immutable])])
export const slug = (row: Change, prefix = "") => prefix + (row.description.split("\n")[0].toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "") || row.changeID.slice(0, 8))

export function groups(stack: Stack) {
  const result: { name: string; start: number; rows: Change[]; base: string; added: number; removed: number }[] = []
  stack.changes.forEach((row, i) => {
    const name = boundaries(stack, row).join(" · ")
    if (!i || name) result.push({ name, start: i, rows: [], base: "", added: 0, removed: 0 })
    const group = result[result.length - 1]
    group.rows.push(row)
    group.added += row.added
    group.removed += row.removed
    const next = stack.changes[i + 1]
    group.base = next ? boundaries(stack, next).join(" · ") || identity(next).slice(0, 8) : stack.branch
  })
  return result
}

export function range(directory: string, stack: Stack, a: number, b: number, group?: string): DiffTarget {
  const head = stack.changes[Math.min(a, b)]
  const bottom = stack.changes[Math.max(a, b)]
  if (!head || !bottom) throw new Error("Select a contiguous range.")
  return { directory, changeID: head.changeID, commitID: head.commitID, divergent: head.divergent,
    ...(a !== b || group ? { startID: identity(bottom), group } : {}) }
}

// The same rules drive the drag preview and authoritative write validation.
export function preview(stack: Stack, op: StackWrite): Stack {
  if (stack.warning) throw new Error(stack.warning)
  if (signature(stack) !== op.expected) throw new Error("Stack changed. Refresh and try again.")
  const index = stack.changes.findIndex(row => row.commitID === op.commitID)
  const row = stack.changes[index]
  if (!row || row.immutable) throw new Error("Select a mutable Change.")
  const { action, name = "", value = "" } = op
  if (["describe", "edit", "abandon", "insert"].includes(action)) return stack
  if (!name || stack.protectedNames.includes(name)) throw new Error("Protected or missing bookmark.")
  const from = stack.changes.findIndex(c => c.bookmarks.includes(name))
  if (action === "create" || action === "rename") {
    const next = action === "create" ? name : value
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}$/.test(next) || stack.protectedNames.includes(next)
      || stack.changes.some(c => c.bookmarks.includes(next))) throw new Error("Choose a new, unprotected bookmark name.")
  }
  if (action === "move") {
    if (from < 0 || from === index || stack.changes[from].immutable
      || stack.changes.slice(Math.min(index, from), Math.max(index, from) + 1)
        .some(c => c !== stack.changes[from] && c.bookmarks.length)) throw new Error("Cannot cross or replace a boundary.")
  } else if (action === "create" ? row.bookmarks.length : from !== index) throw new Error("Bookmark target changed.")
  const changes = stack.changes.map((c, i) => {
    if (i !== from && i !== index) return c
    const bookmarks = i !== index || action === "remove" ? [] : [action === "rename" ? value : name]
    return { ...c, bookmarks, bookmarkLabels: [...bookmarks, ...c.remoteBookmarkLabels ?? []] }
  })
  return { ...stack, changes }
}
