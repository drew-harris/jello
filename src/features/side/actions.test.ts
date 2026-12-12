import { strict as assert } from "node:assert"
import { test } from "node:test"
import type { Plugin, StorageScanOptions } from "@opencode/plugin"
import type { OpenCodeClient, SessionInfo, SessionMessageInfo } from "@opencode/client"
import type { SessionScreen } from "@opencode/plugin/gui"
import { archive, attachRelay, familyFor, inboxFor, registerSide, relay, sameVisit, sendInitial, startSide } from "./actions"
import { sideStore } from "./server"
import { inboxPageSize, receiptID, type InboxRequest, type Link, type Receipt } from "./model"

function fixture() {
  const data = new Map<string, unknown>()
  const sessions = new Map<string, SessionInfo>()
  const history = new Map<string, SessionMessageInfo[]>()
  const sent: string[] = []
  const faults = { prompt: false, archive: false, ack: false, commit: false, link: false, queued: false }
  function create(id: string) {
    const s: SessionInfo = { id, projectID: "project", cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      location: { directory: "/work" }, time: { created: 1, updated: 1 } }
    sessions.set(id, s)
    history.set(id, [])
    return s
  }
  const parent = create("ses_root")
  parent.time.busy = 10
  parent.revert = { messageID: "msg_undo" }
  function message(id: string, text: string, key = "msg_" + crypto.randomUUID()) {
    history.get(id)!.push({ type: "user", id: key, text, time: { created: 1 } })
  }
  message(parent.id, "inherited")
  message(parent.id, "undone", "msg_undo")
  const session = {
    get: async ({ sessionID }: { sessionID: string }) => {
      const s = sessions.get(sessionID)
      if (!s) throw new Error("deleted")
      return s
    },
    active: async () => ({ [parent.id]: { type: "running" } }),
    inbox: { list: async () => faults.queued ? [{ type: "user" }] : [] },
    create: async () => create("ses_fresh"),
    fork: async ({ sessionID, before }: { sessionID: string; before?: string }) => {
      const s = create("ses_" + sessions.size)
      const source = history.get(sessionID)!
      s.fork = { sessionID, boundary: before ? { type: "before", messageID: before } : { type: "through", messageID: source.at(-1)!.id } }
      for (const entry of source) {
        if (entry.id === before) break
        if (entry.type === "user") message(s.id, entry.text)
      }
      return s
    },
    prompt: async ({ sessionID, id, text }: { sessionID: string; id: string; text: string }) => {
      if (history.get(sessionID)!.some(m => m.id === id)) return
      sent.push(sessionID)
      message(sessionID, text, id)
      if (faults.prompt) throw new Error("unconfirmed")
    },
    update: async ({ sessionID }: { sessionID: string }) => {
      if (faults.archive) throw new Error("archive failed")
      sessions.get(sessionID)!.time.archived = 10
    },
  }
  const reads: string[] = []
  const storage = {
    get: async (key: string) => { reads.push(key); return data.get(key) },
    set: async (key: string, value: unknown) => {
      if (faults.commit && key.includes("/inbox/")) throw new Error("journal unavailable")
      if (faults.link && key.includes("/link/")) throw new Error("registration unavailable")
      data.set(key, structuredClone(value))
    },
    scan: async ({ prefix, after, limit = 100 }: StorageScanOptions) => {
      const keys = [...data.keys()].filter(k => k.startsWith(prefix) && (!after || k > after)).sort()
      const page = keys.slice(0, limit)
      reads.push(...page)
      return { entries: page.map(key => ({ key, value: data.get(key) })), next: keys.length > limit ? page.at(-1) : undefined }
    },
  }
  const context = { storage, session, location: { project: { id: "project" } } } as unknown as Plugin.Context
  let store = sideStore(context)
  const client = {
    session,
    message: { list: async ({ sessionID }: { sessionID: string }) => ({ data: history.get(sessionID)!.toReversed(), cursor: {} }) },
    rpc: () => ({ ...store, family: ({ sessionID }: { sessionID: string }) => store.family(sessionID),
      inbox: (input: InboxRequest, options: { signal: AbortSignal }) => store.inbox(input, options.signal),
      accept: async (receipt: Receipt) => {
        const result = await store.accept(receipt)
        if (faults.ack) throw new Error("lost acknowledgement")
        return result
      } }),
  } as unknown as OpenCodeClient
  const request = (id: string) => ({ client, id, directory: "/work", signal: new AbortController().signal })
  const fork = (id: string, text: string, freshParent?: string) => startSide(request(id),
    { text, promptID: `msg_${text}`, freshParent, created() {}, linked() {} })
  return { parent, fork, request, sent, session, sessions, message, faults, data, reads,
    get store() { return store }, reload: () => { store = sideStore(context) } }
}

test("a host refusal to fork an empty session explains how to retry without creating a blank chat", async () => {
  const f = fixture()
  f.session.fork = async () => { throw { _tag: "InvalidRequestError", kind: "empty_session", message: "Invalid request" } }
  await assert.rejects(f.fork(f.parent.id, "diagnose"), /Send a message in this chat first/)
  assert.equal(f.sessions.size, 1)
  assert.deepEqual(f.sent, [])
})

test("a failed registration retains the original boundary even if the child is used before retry", async () => {
  const f = fixture()
  const parent = f.request(f.parent.id)
  let saved: Link | undefined
  f.faults.link = true
  await assert.rejects(startSide(parent, { text: "later", promptID: "msg_retry", created() {}, linked() {},
    beforeLink: link => { saved = link } }), /registration unavailable/)
  assert.ok(saved)
  assert.deepEqual(f.sent, [])
  f.message(saved.child, "new child work")
  f.faults.link = false
  f.reload()
  await registerSide(parent, saved)
  await registerSide(parent, saved)
  const source = f.request(saved.child)
  f.faults.queued = true
  await assert.rejects(archive(source, [saved.child]), /queued/)
  await assert.rejects(relay(source, async () => true), /queued/)
  f.faults.queued = false
  f.parent.location.directory = "/other"
  assert.equal(await relay(source, async () => false), undefined)
  assert.equal((await familyFor(source)).latest, undefined)
  const accepted = await relay(source, async () => true)
  assert.match(accepted!.summary, /Different directories/)
  assert.match(accepted!.summary, /new child work/)
  assert.doesNotMatch(accepted!.summary, /inherited/)
  assert.equal(f.sessions.size, 2)
})

test("busy, reverted parent; routing changed and admission failed after native fork", async () => {
  const f = fixture()
  const visit = { visit: {}, directory: "/work" }
  f.faults.prompt = true
  const start = f.fork(f.parent.id, "diagnose")
  const switched = { visit: {}, directory: "/work" }
  await assert.rejects(start, /unconfirmed/)
  assert.equal(sameVisit(visit, switched), false)
  const family = await familyFor(f.request("ses_1"))
  assert.equal(family.link?.count, 1)
  assert.notEqual(family.link?.boundary, "msg_undo")
  f.faults.prompt = false
  await sendInitial(f.request(f.parent.id), "ses_1", "msg_diagnose", "diagnose")
  assert.deepEqual(f.sent, ["ses_1"])
  assert.ok(f.parent.time.busy)
  assert.deepEqual(f.parent.revert, { messageID: "msg_undo" })
})

test("nested incremental handoff, duplicate acceptance, lost acknowledgement, reload, manual draft and archive failure", async () => {
  const f = fixture()
  const child = await f.fork(f.parent.id, "diagnose")
  const nested = await f.fork(child.id, "nested")
  await f.session.fork({ sessionID: child.id }) // unrelated native fork
  const source = f.request(child.id)
  const yes = async () => true
  assert.deepEqual((await familyFor(source)).members.map(m => m.depth), [0, 1, 2])
  const sub = await relay(f.request(nested.id), yes)
  assert.equal(sub?.parent, child.id)
  assert.ok(!sub?.summary.includes("diagnose"))
  f.faults.ack = true
  const [first, duplicate] = await Promise.all([relay(source, yes), relay(source, yes)])
  assert.ok(first)
  assert.equal(first?.id, duplicate?.id)
  assert.ok(first?.summary.includes("diagnose") && !first.summary.includes("inherited"))
  f.reload()
  await assert.rejects(relay(source, yes), /Nothing new/)
  f.message(child.id, "verified")
  const next = await relay(source, yes)
  assert.equal(next?.previous, first.id)
  assert.ok(next?.summary.includes("verified") && !next.summary.includes("diagnose"))
  f.faults.archive = true
  await assert.rejects(archive(source, [child.id]), /archive failed/)
  const inbox = await inboxFor(f.request(f.parent.id))
  assert.equal(inbox.receipts.length, 2)
  assert.deepEqual(f.sent, [child.id, nested.id])
  const draft = new Map<string, string>()
  const composer = { quotable: () => true, attach: (p: { commentID: string; text: string }) => draft.set(p.commentID, p.text),
    focus() {} } as unknown as SessionScreen["composer"]
  assert.equal(attachRelay(composer, nested.id, first), false)
  attachRelay(composer, f.parent.id, first)
  attachRelay(composer, f.parent.id, first)
  assert.deepEqual([...draft.values()], [first.summary])
  assert.deepEqual(f.sent, [child.id, nested.id])
  await assert.rejects(archive(source, [f.parent.id, child.id]), /running work/)
  await assert.rejects(archive(source, ["ses_3"]), /targets changed/)
  const fresh = await f.fork(child.id, "", f.parent.id)
  assert.equal((await familyFor(f.request(fresh.id))).link?.count, 0)
  f.sessions.delete(f.parent.id)
  await assert.rejects(relay(source, yes), /unavailable/)
})

function receipt(link: Link, to: string, created: number, previous?: Receipt): Receipt {
  const from = previous?.to ?? link.boundary
  return { source: link.child, parent: link.parent, from, to, created, previous: previous?.id ?? "",
    id: receiptID(link.child, from, to), summary: `relay ${to}`, count: 1, files: [to], mode: "direct" }
}

test("inbox pages stay bounded across sources, tied timestamps, new arrivals and server reload", async () => {
  const f = fixture()
  const parent = f.request(f.parent.id)
  const a = await f.fork(parent.id, "a")
  const b = await f.fork(parent.id, "b")
  const links = [(await f.store.family(a.id)).link!, (await f.store.family(b.id)).link!]
  const all: Receipt[] = []
  for (let i = 0; i < inboxPageSize * 3 + 1; i++) {
    const r = receipt(links[i % 2], `msg_${i}`, Math.floor(i / 3), all[i - 2])
    all.push(await f.store.accept(r))
  }
  f.reload()
  f.reads.length = 0
  const family = await familyFor(parent)
  assert.ok(!("inbox" in family))
  assert.equal(f.reads.filter(k => k.includes("/inbox/") || k.includes("/order/")).length, 0)
  assert.equal((await f.store.family(a.id)).latest?.id, all.at(-1)?.id)
  assert.equal(f.reads.filter(k => k.includes("/inbox/")).length, 1)

  f.reads.length = 0
  const first = await inboxFor(parent)
  assert.equal(first.receipts.length, inboxPageSize)
  assert.equal(f.reads.filter(k => k.includes("/inbox/")).length, inboxPageSize)
  assert.ok(first.next)
  f.reads.length = 0
  const unchanged = await f.store.inbox({ sessionID: parent.id, known: first.version })
  assert.deepEqual(unchanged, { unchanged: true })
  assert.deepEqual(await inboxFor(parent, undefined, first), first)
  assert.equal(f.reads.filter(k => k.includes("/inbox/")).length, 0)

  const newest = await f.store.accept(receipt(links[0], "new", 100, all.at(-1)))
  assert.deepEqual((await inboxFor(parent, undefined, first)).receipts[0], newest)
  const seen = [...first.receipts]
  let after: string | undefined = first.next
  while (after) {
    const page = await inboxFor(parent, after)
    assert.ok(page.receipts.length <= inboxPageSize && page.next !== after)
    seen.push(...page.receipts)
    after = page.next
  }
  assert.deepEqual(seen.map(r => r.created), all.map(r => r.created).reverse())
  assert.deepEqual(seen.map(r => r.id).sort(), all.map(r => r.id).sort())
})

test("existing journals backfill once; interrupted writes never become latest or appear in the inbox", async () => {
  const f = fixture()
  const child = await f.fork(f.parent.id, "diagnose")
  const link = (await f.store.family(child.id)).link!
  const old = receipt(link, "old", 500)
  const last = receipt(link, "last", 300, old) // clock moved backwards
  for (const r of [old, last]) f.data.set(`side/v1/project/inbox/${r.parent}/${r.source}/${r.to}`, r)
  f.reload()
  const parent = f.request(f.parent.id)
  assert.deepEqual((await inboxFor(parent)).receipts, [old, last])
  assert.deepEqual((await f.store.family(child.id)).latest, last)
  f.reload()
  f.reads.length = 0
  assert.deepEqual((await inboxFor(parent)).receipts, [old, last])
  assert.equal(f.reads.filter(k => k.includes("/inbox/")).length, 2)

  const next = receipt(link, "retry", 600, last)
  f.faults.commit = true
  await assert.rejects(f.store.accept(next), /journal unavailable/)
  f.reload()
  assert.deepEqual((await f.store.family(child.id)).latest, last)
  assert.deepEqual((await inboxFor(parent)).receipts, [old, last])
  f.faults.commit = false
  const accepted = await f.store.accept({ ...next, created: 700 })
  assert.deepEqual(await f.store.accept(next), accepted)
  assert.deepEqual((await f.store.family(child.id)).latest, accepted)
  assert.deepEqual((await inboxFor(parent)).receipts, [accepted, old, last])
  await assert.rejects(f.store.accept(receipt(link, "stale", 800, last)), /cursor changed/)
})
