import type { SessionInfo } from "@opencode/client"

export type Link = {
  child: string
  parent: string
  boundary: string
  count: number
  fresh: boolean
}
export type Receipt = {
  id: string
  source: string
  parent: string
  previous: string
  from: string
  to: string
  count: number
  mode: "direct" | "compacted" | "truncated"
  files: string[]
  summary: string
  created: number
}
export type Member = {
  id: string
  parent?: string
  fork?: boolean
  title: string
  directory: string
  updated: number
  archived: boolean
  busy: boolean
  unread: boolean
  failed: boolean
  missing: boolean
  depth: number
}
export type Neighbors = {
  sessionID: string
  projectID: string
  sideIDs?: string[]
  parent?: Member
  link?: Link
  children: Member[]
  inbox: boolean
}
export type SessionsPage = { rows: Member[]; next?: string }
export type Family = {
  members: Member[]
  link?: Link
  latest?: Receipt
}

export const inboxPageSize = 8
export type InboxRequest = { sessionID: string; after?: string; known?: string }
export type InboxPage = { receipts: Receipt[]; next?: string; version?: string }
export type InboxReply = InboxPage | { unchanged: true }

export function running(s: SessionInfo) {
  return (s.time.busy ?? 0) > (s.time.idle ?? 0)
}

export function member(id: string, s?: SessionInfo, parent?: string, depth = 0): Member {
  return { id, depth, ...(parent ? { parent } : {}), ...(s?.fork ? { fork: true } : {}),
    title: s?.title || (s ? "Untitled" : "Unavailable"), directory: s?.location.directory ?? "",
    updated: s?.time.updated ?? 0, busy: !!s && running(s), archived: !!s?.time.archived, missing: !s,
    unread: !!s?.time.idle && s.time.idle > (s.time.viewed ?? 0), failed: s?.outcome === "failed" }
}

export function inheritance(link: Link) {
  if (link.fresh) return "Started without history"
  if (link.count) return `${link.count} inherited message${link.count === 1 ? "" : "s"}`
  return link.boundary ? "Inherited settled history" : "No inherited messages"
}

export const pillLimit = 8

// A parent can be archived, deleted, or on a page we haven't loaded. Keep
// the child reachable at the top level until the parent is available.
export function sessionTree(rows: Member[], family: Member[]) {
  const all = new Map([...rows, ...family].map(row => [row.id, row]))
  const children = new Map<string, Member[]>()
  for (const row of all.values()) {
    const key = row.parent && all.has(row.parent) ? row.parent : ""
    const list = children.get(key) ?? []
    list.push(row)
    children.set(key, list)
  }
  const result: Member[] = []
  const seen = new Set<string>()
  function add(parent: string, depth: number) {
    const list = children.get(parent) ?? []
    for (const row of list.sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id))) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      result.push({ ...row, depth })
      add(row.id, depth + 1)
    }
  }
  add("", 0)
  return result
}

export function receiptID(source: string, from: string, to: string) {
  return JSON.stringify([source, from, to])
}

export function familyTree(current: string, links: Link[]) {
  const parents = new Map(links.map(link => [link.child, link.parent]))
  const children = new Map<string, string[]>()
  for (const link of links) {
    const row = children.get(link.parent) ?? []
    row.push(link.child)
    children.set(link.parent, row)
  }
  let root = current
  const seen = new Set<string>()
  while (parents.has(root)) {
    if (seen.has(root)) throw new Error("Invalid side chat family.")
    seen.add(root)
    root = parents.get(root)!
  }
  const list: { id: string; depth: number }[] = []
  function visit(id: string, depth: number) {
    list.push({ id, depth })
    for (const child of children.get(id) ?? []) visit(child, depth + 1)
  }
  visit(root, 0)
  return list
}

export function relayBlock(family: Family) {
  if (!family.link) return "Only a side chat can relay."
  const source = family.members.find(m => m.id === family.link!.child)
  const parent = family.members.find(m => m.id === family.link!.parent)
  if (!source || source.missing || source.archived) return "Side chat is unavailable."
  if (source.busy) return "Wait for the side chat to finish."
  if (!parent || parent.missing || parent.archived) return "Parent is unavailable or archived."
  return ""
}
