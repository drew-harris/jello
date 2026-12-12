import { Command, ComposerPill, MenuItem, Panel, Style, usePlugin, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { keepPreviousData, useQuery } from "@tanstack/solid-query"
import type { SessionInfo } from "@opencode/client"
import type { definition } from "../../gui/definition"
import { createAsyncAction } from "../../shared/gui/async-action"
import { createViewVisibility, queryData, readQueryOptions } from "../../shared/gui/query"
import { repositoryServices } from "../../shared/gui/repository"
import { errorMessage } from "../../shared/errors"
import { archive, attachRelay, familyFor, inboxFor, registerSide, relay, sameVisit, sendInitial, startSide, type Source } from "./actions"
import { CursorError, hasNew } from "./history"
import { relayBlock, type Family, type InboxPage, type Receipt } from "./model"
import { FamilyPanel } from "./panel"
import css from "./style.css?inline"

const source = (s: MountedSession, signal: AbortSignal): Source =>
  ({ id: s.id, directory: s.directory, client: s.server.client, signal })
const familyKey = (s: MountedSession) => ["jello.side", s.server.id, s.project?.id, s.id, s.directory] as const
const noRecovery = { child: "", text: "", promptID: "", directory: "", linked: false }

export const setupSide: Plugin.Setup<typeof definition> = ctx => {
  const { queries } = repositoryServices(ctx)
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  const [creating, setCreating] = createSignal(new Set<string>())
  onCleanup(() => lifecycle.abort())
  const tab: PanelTab = { id: "side-chats", title: "Side Chats", closable: "compact" }
  const key = `${ctx.id}:${tab.id}`
  const open = (s: MountedSession) => ctx.layout.open(key, s)
  const current = (s: MountedSession) => !signal.aborted && sameVisit(s, ctx.sessions.current())
  const fork = async (session: MountedSession, text = "", freshParent?: string) => {
    const recovery = ctx.stores.sideRecovery(session)
    if (creating().has(session.key) || recovery.value?.promptID) {
      if (text && current(session)) ctx.screen.current()?.composer.insert(`/side ${text}`)
      open(session)
      return
    }
    setCreating(old => new Set(old).add(session.key))
    const request = source(session, signal)
    const promptID = `msg_${crypto.randomUUID()}`
    const toast = ctx.toast.show({ variant: "loading", title: "Opening side chat…", persistent: true })
    let created: SessionInfo | undefined
    let linked = false
    const input = { text, promptID, directory: request.directory }
    try {
      // The host consumes slash text before running the command. Save it before
      // the first await so a disconnect/reload doesn't strand it in a lost draft.
      if (text) recovery.set({ ...input, child: "", linked: false })
      await startSide(request, { text, promptID, freshParent,
        created(child) {
          created = child
          if (text) recovery.set({ ...input, child: child.id, linked: false })
        },
        beforeLink(link) { recovery.set({ ...input, child: link.child, link, linked: false }) },
        linked(link) {
          linked = true
          if (text) recovery.set({ ...input, child: link.child, linked: true })
        },
      })
      if (recovery.value?.promptID === promptID) recovery.set(noRecovery)
      if (text && current(session)) ctx.toast.show({ title: "Sent text to side chat", description: "Any attachments stay in the parent draft. Both chats share files." })
    } catch (err) {
      if (signal.aborted) return
      ctx.toast.show({ variant: "error", persistent: true,
        title: !created ? "Fork failed" : linked ? "Side chat opened · initial prompt unconfirmed" : "Fork opened · could not record side chat",
        description: `${errorMessage(err)}${recovery.value?.promptID ? " Recovery is available in the original Side Chats panel." : ""}`,
        actions: text ? [{ label: "Copy input", run: () => void ctx.system.copy(text) }] : [] })
      if (current(session) && !created) open(session)
    } finally {
      toast.dismiss()
      setCreating(old => { const next = new Set(old); next.delete(session.key); return next })
      if (!signal.aborted && created) {
        queries.invalidate(["jello.side", session.server.id])
        if (!session.server.data.session.get(created.id)) session.server.data.session.remember(created)
        ctx.tabs.open({ server: session.server.id, id: created.id }, { focus: current(session) })
      }
    }
  }
  ctx.add(Style, css)
  ctx.add(Command, (): Command => ({
    id: "side.new", title: "New Side Chat", group: "Session", section: "session", bind: "mod+alt+n", editable: true,
    slash: { name: "side", arguments: true }, enabled: !!ctx.sessions.current(),
    description: "Fork with shared files · optional text only; attachments stay in this draft",
    run(input) {
      const session = ctx.sessions.current()
      if (session) return fork(session, input?.trim())
    },
  }))
  ctx.add(ComposerPill, { id: "side.family", show: ({ session }) => ({
    label: creating().has(session.key) ? "Forking…" : "Side chats", icon: "fork", title: "Side chats and Relay inbox",
    run: () => open(session),
  }) })
  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()
    if (session) return { id: tab.id, title: tab.title, menu: "session.panel", icon: "fork",
      opened: ctx.layout.state(key, session) !== "closed", run: () => open(session) }
  })
  ctx.add(Panel, { id: tab.id, region: "side", list: input => input.open.includes(tab.id) ? [tab] : [],
    render: props => <Show keyed when={props.session}>
      {session => <SideView session={session} signal={signal} current={() => current(session)}
        pending={creating().has(session.key)} fork={parent => void fork(session, "", parent)} />}
    </Show> })
}

function SideView(props: { session: MountedSession; signal: AbortSignal; current(): boolean; pending: boolean; fork(parent?: string): void }) {
  const ctx = usePlugin<typeof definition>()
  const s = props.session
  const recovery = ctx.stores.sideRecovery(s)
  const { queries } = repositoryServices(ctx)
  const action = createAsyncAction({ toast: ctx.toast })
  const pending = () => props.pending || action.pending()
  let root!: HTMLDivElement
  const visible = createViewVisibility(() => root)
  const options = readQueryOptions<Family & { reason: string }>(queries.client, familyKey(s), async signal => {
    const request = source(s, signal)
    const family = await familyFor(request)
    let reason = relayBlock(family)
    if (family.link && !reason) {
      const child = await request.client.session.get({ sessionID: s.id }, { signal })
      try {
        if (!await hasNew(request.client, child, family.latest?.to ?? family.link.boundary, signal)) reason = "Nothing new since the fork or last relay."
      } catch (err) {
        if (!(err instanceof CursorError && family.latest)) throw err
      }
    }
    return { ...family, reason }
  }, { interval: 15_000 })
  const query = useQuery(() => ({ ...options, enabled: visible() && !pending() }), () => queries.client)
  const family = () => queryData(query)
  const [cursors, setCursors] = createSignal<string[]>([])
  const inbox = useQuery(() => {
    const after = cursors().at(-1)
    return {
      ...readQueryOptions<InboxPage>(queries.client, [...familyKey(s), "inbox", after ?? ""],
        (signal, previous) => inboxFor(source(s, signal), after, previous),
        { interval: 15_000, poll: () => !after }),
      enabled: visible() && !pending(), placeholderData: keepPreviousData,
    }
  }, () => queries.client)
  const invalidate = () => queries.invalidate(["jello.side", s.server.id])
  const current = () => props.current() && sameVisit(s, ctx.sessions.current())
  const act = (work: (request: Source) => Promise<void>) => {
    if (!current() || pending()) return
    const request = source(s, props.signal)
    void action.run(async () => {
      try { await work(request) } finally { invalidate() }
    }, { failure: "Side chat action failed" })
  }
  const archiveIDs = (ids: string[]) => act(async request => {
    const many = ids.length > 1
    if (await ctx.dialogs.confirm({ title: many ? "Archive family?" : "Archive session?",
      description: many ? `Archive ${ids.length} sessions, including ${family()?.members.filter(m => m.depth && ids.includes(m.id)).length} descendants?` :
        `Archive ${family()?.members.find(m => m.id === ids[0])?.title ?? ids[0]}?`, confirm: "Archive", danger: true }) && current())
      await archive(request, ids)
  })
  const handoff = (finish: boolean) => act(async request => {
    const receipt = await relay(request, async description => current() && await ctx.dialogs.confirm({
      title: "Review Relay", description, confirm: "Relay",
    }) && current())
    if (!receipt || props.signal.aborted) return
    const open = () => ctx.tabs.open({ server: s.server.id, id: receipt.parent }, { focus: true })
    ctx.toast.show({ variant: "success", title: "Staged in parent Relay inbox",
      description: "Attach Relay to the next prompt from Side chats.", actions: [{ label: "Open parent", run: open }] })
    if (!finish) return
    try { await archive(request, [s.id]) } catch (err) {
      ctx.toast.show({ variant: "error", title: "Relay saved · archive failed", description: errorMessage(err) })
    }
    if (current()) open()
  })
  const [attached, mark] = createSignal("")
  const attach = (receipt: Receipt) => {
    const composer = ctx.screen.current()?.composer
    if (!current() || !composer || !attachRelay(composer, s.id, receipt)) return
    mark(receipt.id)
    ctx.toast.show({ title: "Relay attached to this draft", description: "Send the draft to include it." })
  }
  const recover = createMemo(() => !props.pending && recovery.value?.promptID ? recovery.value : undefined)
  const clear = () => recovery.set(noRecovery)
  return <div ref={root} style={{ height: "100%", overflow: "auto" }}>
    <Show when={recover()}>{item => <details open>
      <summary>Recover side chat</summary>
      <Show when={item().text}>
        <pre style={{ "white-space": "pre-wrap" }}>{item().text}</pre>
        <button onClick={() => void ctx.system.copy(item().text)}>Copy text</button>
      </Show>
      <Show when={(item().linked || item().link) && item().directory === s.directory}>
        <button disabled={pending()} onClick={() => act(async request => {
          const saved = item()
          if (!saved.linked && saved.link) await registerSide(request, saved.link)
          if (saved.text) await sendInitial(request, saved.child, saved.promptID, saved.text)
          clear()
          if (current()) ctx.tabs.open({ server: s.server.id, id: saved.child }, { focus: true })
        })}>Retry in existing child</button>
      </Show>
      <button disabled={pending()} onClick={clear}>Dismiss</button>
    </details>}</Show>
    <Show when={attached()}><small role="status">Relay added to this draft. Send when ready.</small></Show>
    <FamilyPanel session={s} family={family()} loading={query.isFetching} pending={pending()}
      inbox={queryData(inbox)} page={cursors().length + 1} inboxLoading={inbox.isFetching}
      inboxError={inbox.error ? errorMessage(inbox.error) : ""}
      retryInbox={() => void inbox.refetch({ cancelRefetch: false })}
      newer={() => setCursors(old => old.slice(0, -1))} older={after => setCursors(old => [...old, after])}
      reason={pending() ? "Action pending…" : family()?.reason ?? "Loading…"}
      error={action.error() || (query.error ? errorMessage(query.error) : "")}
      retry={() => { action.clearError(); void query.refetch({ cancelRefetch: false }) }}
      fork={() => props.fork()} fresh={() => { const id = family()?.link?.parent; if (id) props.fork(id) }}
      relay={handoff} archive={archiveIDs} attach={attach} />
  </div>
}
