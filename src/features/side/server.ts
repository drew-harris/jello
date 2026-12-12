import { createHash } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { familyTree, inboxPageSize, receiptID, running, type Family, type InboxReply, type InboxRequest,
  type Link, type Member, type Receipt } from "./model.ts"
import { Side } from "./rpc.ts"

// Receipts are the cursor journal. One plugin-storage write accepts an interval
// and advances the cursor, so a disconnected client can safely repeat it.
export function sideStore(ctx: Pick<Plugin.Context, "session" | "storage" | "location">) {
  const project = ctx.location.project.id
  const prefix = `side/v1/${encodeURIComponent(project)}/`
  const links = prefix + "link/"
  const linkKey = (child: string) => links + encodeURIComponent(child)
  const inboxKey = (parent: string) => prefix + `inbox/${encodeURIComponent(parent)}/`
  const sourceKey = (parent: string, child: string) => inboxKey(parent) + encodeURIComponent(child) + "/"
  const receiptKey = (parent: string, source: string, to: string) => sourceKey(parent, source) + encodeURIComponent(to)
  const tipKey = (child: string) => prefix + `tip/${encodeURIComponent(child)}`
  const order = (parent: string) => prefix + `order/${encodeURIComponent(parent)}/`
  // Ascending key scans yield the newest receipts first, with a stable tie-breaker.
  const orderKey = (r: Receipt) => order(r.parent) + String(Number.MAX_SAFE_INTEGER - r.created).padStart(16, "0")
    + `/${encodeURIComponent(r.source)}/${encodeURIComponent(r.to)}`
  const index = (r: Receipt) => ctx.storage.set(orderKey(r), { source: r.source, to: r.to })

  async function* pages<T>(prefix: string, signal?: AbortSignal, limit = 100) {
    let after: string | undefined
    do {
      signal?.throwIfAborted()
      const page = await ctx.storage.scan({ prefix, after, limit })
      signal?.throwIfAborted()
      yield page.entries.map(e => e.value as T)
      after = page.next
    } while (after)
  }
  async function scan<T>(prefix: string, signal?: AbortSignal) {
    const result: T[] = []
    for await (const page of pages<T>(prefix, signal)) result.push(...page)
    return result
  }
  async function ensureIndex(parent: string, signal?: AbortSignal) {
    const ready = prefix + `indexed/${encodeURIComponent(parent)}`
    if (await ctx.storage.get(ready)) return
    // Backfill pre-index journals once. Interrupted passes are safe to repeat.
    for await (const page of pages<Receipt>(inboxKey(parent), signal, inboxPageSize))
      await Promise.all(page.map(index))
    await ctx.storage.set(ready, true)
  }
  async function session(sessionID: string, signal?: AbortSignal) {
    const info = await ctx.session.get({ sessionID }, { signal })
    if (info.projectID !== project || info.id !== sessionID) throw new Error("Session is outside this project.")
    return info
  }
  const legacyTips = new Map<string, string[]>()
  async function latest(link: Link, signal?: AbortSignal) {
    const tips = await ctx.storage.get(tipKey(link.child)) as string[] | undefined
    for (const to of tips ?? legacyTips.get(link.child) ?? []) {
      const last = await ctx.storage.get(receiptKey(link.parent, link.child, to)) as Receipt | undefined
      if (last) return last
    }
    // Old journals and interrupted writes may have no committed tip. Follow
    // previous IDs, never wall-clock order, to recover the relay cursor.
    const next = new Map<string, Pick<Receipt, "id" | "to">>()
    for await (const page of pages<Receipt>(sourceKey(link.parent, link.child), signal, inboxPageSize)) {
      for (const { previous, id, to } of page) {
        if (next.has(previous)) throw new Error("Relay history changed. Refresh the family panel.")
        next.set(previous, { id, to })
      }
    }
    let previous = ""
    let last: Pick<Receipt, "id" | "to"> | undefined
    for (const _ of next) {
      last = next.get(previous)
      if (!last) throw new Error("Relay history changed. Refresh the family panel.")
      previous = last.id
    }
    if (!last) return
    legacyTips.set(link.child, [last.to])
    return await ctx.storage.get(receiptKey(link.parent, link.child, last.to)) as Receipt
  }
  const writes = new Map<string, Promise<unknown>>()
  function exclusive<T>(child: string, work: () => Promise<T>) {
    const task = (writes.get(child) ?? Promise.resolve()).catch(() => {}).then(work)
    writes.set(child, task)
    return task.finally(() => { if (writes.get(child) === task) writes.delete(child) })
  }
  return {
    link(link: Link) {
      return exclusive(link.child, async () => {
        const [child, parent] = await Promise.all([session(link.child), session(link.parent)])
        if (child.id === parent.id || child.parentID || parent.parentID
          || (link.fresh ? child.fork || link.boundary || link.count : child.fork?.sessionID !== parent.id))
          throw new Error("Not an independent side chat.")
        const saved = await ctx.storage.get(linkKey(child.id)) as Link | undefined
        if (saved) {
          if (saved.parent !== link.parent || saved.boundary !== link.boundary) throw new Error("Side chat already registered.")
          return saved
        }
        if (link.fresh && familyTree(parent.id, await scan<Link>(links)).some(m => m.id === child.id))
          throw new Error("Session already belongs to this family.")
        await ctx.storage.set(linkKey(child.id), link)
        return link
      })
    },
    async family(current: string, signal?: AbortSignal): Promise<Family> {
      const info = await session(current, signal)
      const all = await scan<Link>(links, signal)
      const link = all.find(l => l.child === current)
      const members: Member[] = []
      const tree = familyTree(current, all)
      for (let i = 0; i < tree.length; i += 8) {
        signal?.throwIfAborted()
        members.push(...await Promise.all(tree.slice(i, i + 8).map(async ({ id, depth }) => {
          const s = id === current ? info : await session(id, signal).catch(() => undefined)
          return { id, depth, title: s?.title || (s ? "Untitled" : "Unavailable"), directory: s?.location.directory ?? "",
            updated: s?.time.updated ?? 0, busy: !!s && running(s), archived: !!s?.time.archived, missing: !s,
            unread: !!s?.time.idle && s.time.idle > (s.time.viewed ?? 0) && current !== id, failed: s?.outcome === "failed" }
        })))
      }
      const last = link && await latest(link, signal)
      signal?.throwIfAborted()
      return { members, ...(link ? { link } : {}), ...(last ? { latest: last } : {}) }
    },
    async inbox({ sessionID, after, known }: InboxRequest, signal?: AbortSignal): Promise<InboxReply> {
      await session(sessionID, signal)
      await ensureIndex(sessionID, signal)
      signal?.throwIfAborted()
      const page = await ctx.storage.scan({ prefix: order(sessionID), after, limit: inboxPageSize })
      signal?.throwIfAborted()
      // Accepted receipts are immutable. Validate a cached page using just its
      // index keys and continuation, without reading or sending the bodies.
      const version = createHash("sha256").update(JSON.stringify([page.next, ...page.entries.map(e => e.key)])).digest("hex")
      if (known === version) return { unchanged: true }
      const rows = await Promise.all(page.entries.map(async ({ key, value }) => {
        const { source, to } = value as Pick<Receipt, "source" | "to">
        const r = await ctx.storage.get(receiptKey(sessionID, source, to)) as Receipt | undefined
        if (r && orderKey(r) === key) return r
      }))
      signal?.throwIfAborted()
      const receipts = rows.filter((r): r is Receipt => !!r)
      // A hinted write may still commit, so never cache a partial page.
      return { receipts, ...(page.next ? { next: page.next } : {}), ...(receipts.length === rows.length ? { version } : {}) }
    },
    accept(receipt: Receipt) {
      const { source, parent, id, from, to } = receipt
      return exclusive(source, async () => {
        const link = await ctx.storage.get(linkKey(source)) as Link | undefined
        if (!link || link.parent !== parent || id !== receiptID(source, from, to) || !to || !receipt.count || !receipt.summary)
          throw new Error("Invalid relay interval.")
        const key = receiptKey(parent, source, to)
        const saved = await ctx.storage.get(key) as Receipt | undefined
        if (saved?.id === id) return saved
        await ensureIndex(parent)
        const [previous, child, target] = await Promise.all([latest(link), session(source), session(parent)])
        if (saved || (previous?.id ?? "") !== receipt.previous || (from !== link.boundary && previous?.to !== from))
          throw new Error("Relay cursor changed. Refresh before retrying.")
        if (child.time.archived || running(child) || target.time.archived) throw new Error("Session running or archived. Refresh and retry.")
        // Publish hints before the journal write. Readers verify the receipt
        // exists, so failed writes cannot advance the cursor or show a relay.
        await index(receipt)
        await ctx.storage.set(tipKey(source), previous ? [to, previous.to] : [to])
        await ctx.storage.set(key, receipt)
        return receipt
      })
    },
  }
}

export async function setupSide(ctx: Plugin.Context) {
  const store = sideStore(ctx)
  await ctx.rpc.register(Side, {
    family: (input, context) => store.family((input as { sessionID: string }).sessionID, context.signal),
    inbox: (input, context) => store.inbox(input as InboxRequest, context.signal),
    link: input => store.link(input as Link),
    accept: input => store.accept(input as Receipt),
  })
}
