import { createHash } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { familyTree, inboxPageSize, member, receiptID, running, type Family, type InboxReply, type InboxRequest,
  type Link, type Member, type Neighbors, type Receipt, type SessionsPage } from "./model.ts"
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
  async function members(tree: { id: string; depth: number }[], parents: Map<string, string>,
    current: Awaited<ReturnType<typeof session>>, signal?: AbortSignal) {
    const result: Member[] = []
    for (let i = 0; i < tree.length; i += 8) {
      signal?.throwIfAborted()
      result.push(...await Promise.all(tree.slice(i, i + 8).map(async ({ id, depth }) => {
        const s = id === current.id ? current : await session(id, signal).catch(() => undefined)
        const row = member(id, s, parents.get(id), depth)
        if (id === current.id) row.unread = false
        return row
      })))
    }
    signal?.throwIfAborted()
    return result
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
  // Serialize backfill, publication and removal per inbox. Only the order
  // index is disposable; the journal and tips still drive incremental Relay.
  const inboxWrite = <T>(parent: string, work: () => Promise<T>) => exclusive(`inbox:${parent}`, work)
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
    // One read for the routed composer's immediate relatives. No transcript,
    // receipt, or full-family hydration. The order key is only an inbox hint.
    async neighbors(current: string, signal?: AbortSignal): Promise<Neighbors> {
      const [info, all] = await Promise.all([session(current, signal), scan<Link>(links, signal)])
      const link = all.find(l => l.child === current)
      const tree = all.filter(l => l.parent === current).map(l => ({ id: l.child, depth: 1 }))
      if (link) tree.unshift({ id: link.parent, depth: 0 })
      const [rows, hint] = await Promise.all([
        members(tree, new Map(all.map(l => [l.child, l.parent])), info, signal),
        tree.length > (link ? 1 : 0) && ctx.storage.scan({ prefix: order(current), limit: 1 }),
      ])
      return { sessionID: current, projectID: project, ...(link ? { parent: rows.shift(), link } : {}),
        sideIDs: all.map(l => l.child), children: rows, inbox: !!hint && hint.entries.length > 0 }
    },
    async sessions(cursor?: string, signal?: AbortSignal): Promise<SessionsPage> {
      const [page, all] = await Promise.all([
        ctx.session.list(cursor ? { cursor, limit: 100 } :
          { project, parentID: null, archived: false, order: "desc", limit: 100 }, { signal }),
        scan<Link>(links, signal),
      ])
      signal?.throwIfAborted()
      const parents = new Map(all.map(l => [l.child, l.parent]))
      const rows = page.data.filter(s => s.projectID === project && !s.parentID && !s.time.archived)
        .map(s => member(s.id, s, parents.get(s.id)))
      return { rows, ...(page.cursor.next && page.data.length ? { next: page.cursor.next } : {}) }
    },
    async family(current: string, signal?: AbortSignal): Promise<Family> {
      const [info, all] = await Promise.all([session(current, signal), scan<Link>(links, signal)])
      const link = all.find(l => l.child === current)
      const [rows, last] = await Promise.all([
        members(familyTree(current, all), new Map(all.map(l => [l.child, l.parent])), info, signal),
        link && latest(link, signal),
      ])
      signal?.throwIfAborted()
      return { members: rows, ...(link ? { link } : {}), ...(last ? { latest: last } : {}) }
    },
    async inbox({ sessionID, after, known }: InboxRequest, signal?: AbortSignal): Promise<InboxReply> {
      await session(sessionID, signal)
      await inboxWrite(sessionID, () => ensureIndex(sessionID, signal))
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
    async dismiss(parent: string, source: string, to: string) {
      await session(parent)
      return inboxWrite(parent, async () => {
        await ensureIndex(parent)
        const receipt = await ctx.storage.get(receiptKey(parent, source, to)) as Receipt | undefined
        if (!receipt || receipt.parent !== parent) throw new Error("Relay unavailable. Refresh the inbox.")
        await ctx.storage.remove(orderKey(receipt))
        return true
      })
    },
    async clearInbox(parent: string, signal?: AbortSignal) {
      await session(parent, signal)
      return inboxWrite(parent, async () => {
        await ensureIndex(parent, signal)
        let after: string | undefined
        do {
          signal?.throwIfAborted()
          const page = await ctx.storage.scan({ prefix: order(parent), after, limit: 50 })
          await Promise.all(page.entries.map(({ key }) => ctx.storage.remove(key)))
          after = page.next
        } while (after)
        return true
      })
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
        const [previous, child, target] = await Promise.all([latest(link), session(source), session(parent)])
        if (saved || (previous?.id ?? "") !== receipt.previous || (from !== link.boundary && previous?.to !== from))
          throw new Error("Relay cursor changed. Refresh before retrying.")
        if (child.time.archived || running(child) || target.time.archived) throw new Error("Session running or archived. Refresh and retry.")
        // Publish hints before the journal write. Readers verify the receipt
        // exists, so failed writes cannot advance the cursor or show a relay.
        await inboxWrite(parent, async () => {
          await ensureIndex(parent)
          await index(receipt)
          await ctx.storage.set(tipKey(source), previous ? [to, previous.to] : [to])
          await ctx.storage.set(key, receipt)
        })
        return receipt
      })
    },
  }
}

export async function setupSide(ctx: Plugin.Context) {
  const store = sideStore(ctx)
  const registration = await ctx.rpc.register(Side, {
    neighbors: (input, context) => store.neighbors((input as { sessionID: string }).sessionID, context.signal),
    sessions: (input, context) => store.sessions((input as { cursor?: string }).cursor, context.signal),
    family: (input, context) => store.family((input as { sessionID: string }).sessionID, context.signal),
    inbox: (input, context) => store.inbox(input as InboxRequest, context.signal),
    async dismiss(input) {
      const { sessionID, source, to } = input as { sessionID: string; source: string; to: string }
      await store.dismiss(sessionID, source, to)
      await registration.events.emit("changed", { parent: sessionID }).catch(() => {})
      return true
    },
    async clearInbox(input, context) {
      const { sessionID } = input as { sessionID: string }
      await store.clearInbox(sessionID, context.signal)
      await registration.events.emit("changed", { parent: sessionID }).catch(() => {})
      return true
    },
    async link(input) {
      const saved = await store.link(input as Link)
      await registration.events.emit("changed", { child: saved.child, parent: saved.parent }).catch(() => {})
      return saved
    },
    async accept(input) {
      const saved = await store.accept(input as Receipt)
      await registration.events.emit("changed", { child: saved.source, parent: saved.parent }).catch(() => {})
      return saved
    },
  })
}
