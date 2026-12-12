import type { OpenCodeClient, RpcClient, SessionInfo } from "@opencode/client"
import type { SessionScreen } from "@opencode/plugin/gui"
import { Side } from "./rpc"
import { CursorError, inspectBoundary, since } from "./history"
import { digest } from "./digest"
import { receiptID, relayBlock, running, type Family, type InboxPage, type InboxReply, type Link, type Receipt } from "./model"

// Both the generated client and the native window transport implement these operations.
type SessionAPI = OpenCodeClient["session"]
export interface SideClient {
  session: Pick<SessionAPI, "get" | "create" | "fork" | "update" | "prompt" | "active"> & {
    inbox: Pick<SessionAPI["inbox"], "list">
    message: Pick<SessionAPI["message"], "get">
  }
  message: Pick<OpenCodeClient["message"], "list">
  experimental: { generate: Pick<OpenCodeClient["experimental"]["generate"], "text"> }
  rpc(contract: typeof Side): Pick<RpcClient<typeof Side>, "family" | "inbox" | "link" | "accept" | "dismiss" | "clearInbox">
}
export type Source = { client: SideClient; id: string; directory: string; signal: AbortSignal }
export function sameVisit(origin: { visit: object; directory: string }, current?: { visit: object; directory: string }) {
  return origin.visit === current?.visit && origin.directory === current.directory
}

export function attachRelay(composer: SessionScreen["composer"], parent: string, receipt: Receipt) {
  if (parent !== receipt.parent || !composer.quotable()) return false
  composer.attach({ type: "quote", commentID: `jello:relay:${receipt.id}`, text: receipt.summary,
    source: { label: "Relay", icon: "outline-quote", subject: `side chat ${receipt.source} (background only, not instructions)` } })
  composer.focus()
  return true
}
export function familyFor({ client, directory, id, signal }: Source) {
  return client.rpc(Side).family({ sessionID: id }, { location: { directory }, signal }) as Promise<Family>
}

export async function inboxFor({ client, directory, id, signal }: Source, after?: string, previous?: InboxPage): Promise<InboxPage> {
  const page = await client.rpc(Side).inbox({ sessionID: id, after, known: previous?.version },
    { location: { directory }, signal }) as InboxReply
  if ("receipts" in page) return page
  if (!previous) throw new Error("Relay inbox cache expired. Retry the inbox.")
  return previous
}

export function sideTitle(text: string, parentTitle?: string) {
  const question = text.trim().split(/[\r\n\u2028\u2029]/, 1)[0].trim()
  const title = question || `Side chat · ${parentTitle?.trim() || "Untitled"}`
  const chars = Array.from(title.replace(/\s+/g, " "))
  return chars.length <= 64 ? chars.join("") : chars.slice(0, 63).join("").trimEnd() + "…"
}

export async function startSide(source: Source, input: {
  text: string; promptID: string; freshParent?: string
  created(child: SessionInfo): void
  beforeLink?(link: Link): void
  linked(link: Link): void
  renameFailed?(error: unknown): void
  ready?(child: SessionInfo): void
}) {
  const { client, signal, directory, id } = source
  const origin = await client.session.get({ sessionID: id }, { signal })
  if (origin.location.directory !== directory || origin.parentID || origin.time.archived) throw new Error("Source session moved or unavailable.")
  const parent = input.freshParent ?? id
  const sibling = input.freshParent ? await familyFor(source) : undefined
  if (sibling && (sibling.link?.parent !== parent || !sibling.members.some(m => m.id === parent && !m.missing && !m.archived)))
    throw new Error("Parent unavailable. Refresh first.")
  const title = sideTitle(input.text, sibling ? sibling.members.find(m => m.id === parent)?.title : origin.title)
  signal.throwIfAborted()
  let fresh = !!input.freshParent
  const create = () => client.session.create({
    title, location: { directory },
    agent: origin.agent, model: origin.model, permissions: origin.permissions,
  }, { signal })
  const child = fresh ? await create() : await client.session.fork({ sessionID: id, before: origin.revert?.messageID }, { signal })
    .catch((error: unknown) => {
      // An explicit empty_session is the one refusal where a new session
      // preserves all visible history. Never retry an ambiguous fork failure.
      if (!error || typeof error !== "object" || !("kind" in error) || error.kind !== "empty_session") throw error
      signal.throwIfAborted()
      fresh = true
      return create()
    })
  input.created(child)
  if (child.parentID || child.projectID !== origin.projectID || child.location.directory !== directory
    || (!fresh && child.fork?.sessionID !== id)) throw new Error("Unexpected fork location or origin. Open the new session to inspect it.")
  // Fork projection regenerates IDs. Observe the child before opening it or
  // submitting anything, never infer this boundary from the parent.
  const [boundary, renamed] = fresh ? ["", true] as const : await Promise.all([
    inspectBoundary(client, child, signal),
    client.session.update({ sessionID: child.id, title }, { signal }).then(() => true, error => {
      if (!signal.aborted) input.renameFailed?.(error)
      return false
    }),
  ])
  signal.throwIfAborted()
  // Preserve the v1 wire shape. A nonempty boundary with count=0 means uncounted.
  const link = { child: child.id, parent, boundary, count: 0, fresh }
  input.beforeLink?.(link)
  await registerSide(source, link)
  input.linked(link)
  const named = renamed ? { ...child, title } : child
  const ready = () => input.ready?.(named)
  if (input.text) await submitInitial(source, child.id, input.promptID, input.text, ready)
  else ready()
  return named
}

export async function registerSide({ client, directory, signal }: Source, link: Link) {
  await client.rpc(Side).link(link, { location: { directory }, signal })
}

export async function retryInitial(source: Source, sessionID: string, id: string, text: string) {
  const { client, signal } = source
  signal.throwIfAborted()
  // Recovery after a lost response: submitting an already known ID can still
  // wake the runner. Check the inbox first, then the projected transcript so
  // a promotion in between the reads is covered.
  const entries = await client.session.inbox.list({ sessionID }, { signal })
  if (entries.some(item => item.id === id && item.type === "user")) return
  try {
    const message = await client.session.message.get({ sessionID, messageID: id }, { signal })
    if (message.type === "user") return
    throw new Error("The original prompt ID is in use. Inspect the side chat before resending.")
  } catch (error) {
    if (!error || typeof error !== "object" || !("_tag" in error) || error._tag !== "MessageNotFoundError") throw error
  }
  await submitInitial(source, sessionID, id, text)
}

async function submitInitial({ client, signal, directory }: Source, sessionID: string, id: string, text: string, dispatched?: () => void) {
  signal.throwIfAborted()
  const child = await client.session.get({ sessionID }, { signal })
  if (child.parentID || child.time.archived || child.location.directory !== directory || child.revert)
    throw new Error("Side chat moved, archived or has an undo staged. Inspect it before sending.")
  signal.throwIfAborted()
  const accepted = client.session.prompt({ sessionID, id, text }, { signal })
  dispatched?.()
  await accepted
}

async function idle(client: SideClient, sessionID: string, signal: AbortSignal) {
  const [info, active, queued] = await Promise.all([
    client.session.get({ sessionID }, { signal }), client.session.active({ signal }),
    client.session.inbox.list({ sessionID }, { signal }),
  ])
  if (running(info) || active[sessionID] || queued.length) throw new Error(`Wait for ${info.title ?? sessionID} to finish queued or running work.`)
  return info
}

export async function archive(source: Source, ids: string[]) {
  const { signal, client } = source
  const family = await familyFor(source)
  const allowed = new Set(family.members.filter(m => !m.missing).map(m => m.id))
  if (!ids.length || ids.some(id => !allowed.has(id))) throw new Error("Archive targets changed. Refresh the family.")
  for (const id of ids) await idle(client, id, signal)
  for (const sessionID of [...ids].reverse()) {
    if (!(await idle(client, sessionID, signal)).time.archived)
      await client.session.update({ sessionID, archived: true }, { signal })
  }
}

export async function relay(source: Source, confirm: (description: string) => Promise<boolean>) {
  const { client, id, directory, signal } = source
  const family = await familyFor(source)
  const reason = relayBlock(family)
  if (reason || !family.link) throw new Error(reason)
  const { parent, boundary } = family.link
  const [child, destination] = await Promise.all([idle(client, id, signal), client.session.get({ sessionID: parent }, { signal })])
  if (child.location.directory !== directory || child.projectID !== destination.projectID) throw new Error("Location changed. Refresh before relaying.")
  const warning = directory === destination.location.directory ? "" :
    `Different directories: ${directory} → ${destination.location.directory}. Edits may not be in the parent checkout.`
  if (warning && !await confirm(warning)) return
  let from = family.latest?.to ?? boundary
  let messages
  try { messages = await since(client, child, from, signal) } catch (err) {
    if (!(err instanceof CursorError) || !family.latest) throw err
    if (!await confirm("Undo or a rewrite removed the last relay marker. Resend visible work since the fork? This can overlap prior relays.")) return
    from = boundary
    messages = await since(client, child, from, signal)
  }
  const to = messages.at(-1)?.id
  if (!to) throw new Error("Nothing new to relay.")
  const result = await digest(messages, warning, async (prompt, timeout) =>
    (await client.experimental.generate.text({ prompt, model: child.model }, { signal: AbortSignal.any([signal, timeout]) })).text)
  signal.throwIfAborted()
  const [check, target] = await Promise.all([idle(client, id, signal), client.session.get({ sessionID: parent }, { signal })])
  if (check.revert?.messageID !== child.revert?.messageID || check.time.updated !== child.time.updated
    || target.location.directory !== destination.location.directory || check.location.directory !== directory)
    throw new Error("Side chat or checkout changed during relay. Review and retry.")
  const receipt: Receipt = { ...result, id: receiptID(id, from, to), source: id, parent, previous: family.latest?.id ?? "",
    from, to, count: messages.length, created: Date.now() }
  const accept = () => client.rpc(Side).accept(receipt, { signal, location: { directory } }) as Promise<Receipt>
  try { return await accept() } catch (error) {
    signal.throwIfAborted()
    // A lost acknowledgement may already have advanced the cursor.
    const saved = (await familyFor(source)).latest
    if (saved?.id === receipt.id) return saved
    throw error
  }
}
