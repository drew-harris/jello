import { Command, ComposerPill, MenuItem, Panel, Slot, Style, usePlugin, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/solid-query"
import type { SessionInfo } from "@opencode/client"
import type { definition } from "../../gui/definition"
import { createViewVisibility, queryData, readQueryOptions } from "../../shared/gui/query"
import { repositoryServices } from "../../shared/gui/repository"
import { errorMessage } from "../../shared/errors"
import { archive, attachRelay, familyFor, inboxFor, registerSide, relay, retryInitial, sameVisit, startSide, type Source } from "./actions"
import { CursorError, hasNew } from "./history"
import { inheritance, pillLimit, relayBlock, type Family, type InboxPage, type Receipt, type SessionsPage } from "./model"
import { createNavigation, familyKey, liveMember, projectKey, seedNavigation, state } from "./navigation"
import { Side } from "./rpc"
import { createSidebarFilter } from "./sidebar"
import { FamilyPanel } from "./panel"
import css from "./style.css?inline"

const source = (s: MountedSession, signal: AbortSignal): Source =>
  ({ id: s.id, directory: s.directory, client: s.server.client, signal })
const noRecovery = { child: "", text: "", promptID: "", directory: "", linked: false }
type Work = (request: Source) => Promise<void>

export const setupSide: Plugin.Setup<typeof definition> = ctx => {
  const { queries } = repositoryServices(ctx)
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  const [working, setWorking] = createSignal(new Map<string, string>())
  const [inboxVisit, setInboxVisit] = createSignal<object>()
  const ui = ctx.ui
  const prefs = ctx.stores.sidePills
  onCleanup(() => lifecycle.abort())
  const tab: PanelTab = { id: "side-chats", title: "Sessions", closable: "compact" }
  const key = `${ctx.id}:${tab.id}`
  const current = (s: MountedSession) => !signal.aborted && sameVisit(s, ctx.sessions.current())
  const active = () => {
    const s = ctx.sessions.current()
    if (s && !s.server.data.session.get(s.id)?.parentID) return s
  }
  const sidebar = createSidebarFilter(() => ctx.servers.list())
  ctx.add(Style, () => prefs.value.hideInSidebar === false ? undefined : sidebar.css())
  const neighbors = createNavigation(queries, active, sidebar.record)
  const open = (s: MountedSession, inbox = false) => {
    if (!current(s)) return
    setInboxVisit(inbox ? s.visit : undefined)
    ctx.layout.open(key, s)
  }
  const visit = (s: MountedSession, id: string) => {
    if (current(s)) ctx.tabs.open({ server: s.server.id, id }, { focus: true })
  }
  const act = async (s: MountedSession, title: string, work: Work) => {
    if (!current(s) || working().has(s.key)) return
    setWorking(old => new Map(old).set(s.key, title))
    const toast = ctx.toast.show({ variant: "loading", title, persistent: true })
    try { await work(source(s, signal)) }
    catch (err) {
      if (!signal.aborted) ctx.toast.show({ variant: "error", title: "Side chat action failed", description: errorMessage(err) })
    } finally {
      toast.dismiss()
      setWorking(old => { const next = new Map(old); next.delete(s.key); return next })
      if (!signal.aborted) queries.invalidate(["jello.side", s.server.id, s.project?.id])
    }
  }
  const fork = async (session: MountedSession, text = "", freshParent?: string) => {
    if (!current(session)) return
    const recovery = ctx.stores.sideRecovery(session)
    if (working().has(session.key) || !recovery.ready() || recovery.value?.promptID) {
      const composer = ctx.screen.current()?.composer
      if (text && composer && !composer.text()) composer.insert(`/side ${text}`)
      if (text || !recovery.ready()) ctx.toast.show({ title: !recovery.ready() ? "Chat still loading · retry shortly" : "Side chat already pending",
        persistent: !!text, description: text ? "Your new question was not sent." : undefined,
        actions: text ? [{ label: "Copy question", run: () => void ctx.system.copy(text) }] : [] })
      if (!working().has(session.key) && recovery.value?.promptID) open(session)
      return
    }
    return act(session, "Opening side chat…", async request => {
      const promptID = `msg_${crypto.randomUUID()}`
      let created: SessionInfo | undefined
      let linked = false
      let opened = false
      const show = (child: SessionInfo) => {
        if (signal.aborted || opened) return
        opened = true
        if (!session.server.data.session.get(child.id)) session.server.data.session.remember(child)
        ctx.tabs.open({ server: session.server.id, id: child.id }, { focus: current(session) })
      }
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
            sidebar.record(session.server.id, [link.child])
            if (text) recovery.set({ ...input, child: link.child, linked: true })
            if (!signal.aborted) seedNavigation(queries, session, link)
          },
          ready: show,
          renameFailed: error => ctx.toast.show({ variant: "error", title: "Couldn’t name side chat", description: errorMessage(error) }),
        })
        if (recovery.value?.promptID === promptID) recovery.set(noRecovery)
        if (text && !signal.aborted) ctx.toast.show({ title: "Sent text to side chat", description: "Attachments stay in the parent draft. Both chats share files." })
      } catch (err) {
        if (signal.aborted) return
        ctx.toast.show({ variant: "error", persistent: true,
          title: !created ? "Fork failed" : linked ? "Side chat opened · initial prompt unconfirmed" : "Fork opened · could not record side chat",
          description: `${errorMessage(err)}${recovery.value?.promptID ? " Recover from /sessions in the original chat." : ""}`,
          actions: text ? [{ label: "Copy input", run: () => void ctx.system.copy(text) }] : [] })
        if (created) show(created)
        else if (text) open(session)
      }
    })
  }
  const handoff = (s: MountedSession, finish: boolean) => act(s, "Relaying new work…", async request => {
    const receipt = await relay(request, async description => current(s) && await ctx.dialogs.confirm({
      title: "Review Relay", description, confirm: "Relay",
    }) && current(s))
    if (!receipt || signal.aborted) return
    const parent = () => ctx.tabs.open({ server: s.server.id, id: receipt.parent }, { focus: true })
    ctx.toast.show({ variant: "success", title: "Saved in parent Relay inbox",
      description: "Choose Attach Relay in the parent to include it in a draft.",
      actions: [{ label: "Open parent", run: parent }] })
    if (!finish) return
    try { await archive(request, [s.id]) } catch (err) {
      if (!signal.aborted) ctx.toast.show({ variant: "error", title: "Relay saved · archive failed", description: errorMessage(err) })
      return
    }
    if (current(s)) parent()
  })
  ctx.add(Style, css)
  ctx.add(Command, (): Command => ({
    id: "side.new", title: "New Side Chat", group: "Session", section: "session", bind: "mod+alt+n", editable: true,
    slash: { name: "side", arguments: true }, enabled: !!active(),
    description: "Fork with shared files · optional text only; attachments stay in this draft",
    run(input) {
      const session = active()
      if (session) return fork(session, input?.trim())
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "side.sessions", title: "Toggle Sessions", group: "Session", section: "session", slash: { name: "sessions" },
    description: "Project conversations, side chats and Relay inbox", enabled: !!active(),
    run() {
      const s = active()
      if (s) { setInboxVisit(undefined); ctx.layout.toggle(key, s) }
    },
  }))
  ctx.add(ComposerPill, { id: "side.back", show(input) {
    const s = input.session
    const parent = neighbors()?.parent
    if (!prefs.value.back || !current(s) || !parent) return
    return { label: `Back · ${parent.title}`, title: `Back to ${parent.title}`, icon: "arrow-left",
      run: () => parent.missing ? open(s) : visit(s, parent.id) }
  } })
  ctx.add(ComposerPill, { id: "side.create", show(input) {
    const s = input.session
    if (!prefs.value.create || !current(s) || s.server.data.session.get(s.id)?.time.archived) return
    const pending = working().get(s.key)
    const recovery = ctx.stores.sideRecovery(s)
    if (!pending && recovery.value?.promptID) return { label: "Recover side chat", icon: "warning", tone: "warning", run: () => open(s) }
    return { label: pending ?? "Side chat", title: "New side chat · shared files, separate draft", icon: "plus",
      run: () => void fork(s) }
  } })
  for (let i = 0; i < pillLimit; i++) ctx.add(ComposerPill, { id: `side.child.${i}`, show(input) {
    const s = input.session
    if (!prefs.value.children || !current(s)) return
    const child = neighbors()?.children[i]
    if (!child) return
    const status = state(child)
    return { label: child.title, title: `${child.title} · ${status}`,
      icon: child.busy ? "status-active" : child.failed ? "circle-exclamation" : "circle-check",
      tone: child.busy ? "warning" : child.failed ? "danger" : "success", run: () => visit(s, child.id) }
  } })
  ctx.add(ComposerPill, { id: "side.more", show(input) {
    const s = input.session
    const more = (neighbors()?.children.length ?? 0) - pillLimit
    if (current(s) && prefs.value.children && more > 0)
      return { label: `+${more} more`, title: "Show all sessions", run: () => open(s) }
  } })
  ctx.add(ComposerPill, { id: "side.relay", show(input) {
    const s = input.session
    const parent = neighbors()?.parent
    if (!prefs.value.relay || !current(s) || !parent || parent.missing || parent.archived || s.server.data.session.get(s.id)?.time.archived) return
    const wait = working().get(s.key) ?? (s.server.data.session.status(s.id) === "running" ? "Wait for this side chat to finish" : "")
    if (wait) return { label: "Relay", title: `Relay to ${parent.title}`, icon: "arrow-undo-down", rows: [{ id: "wait", label: wait }] }
    return { label: "Relay", title: `Relay to ${parent.title}`, icon: "arrow-undo-down", rows: [
      { id: "save", label: "Relay to parent", icon: "arrow-undo-down", run: () => void handoff(s, false) },
      { id: "finish", label: "Relay & archive", icon: "archive", run: () => void handoff(s, true) },
    ] }
  } })
  ctx.add(ComposerPill, { id: "side.inbox", show(input) {
    const s = input.session
    if (prefs.value.relay && current(s) && neighbors()?.inbox)
      return { label: "Relay inbox", title: "Review or attach a saved Relay", icon: "outline-quote", run: () => open(s, true) }
  } })
  ctx.add(Slot, { at: "session.header", render: input =>
    <Show when={input.active && current(input.session) && neighbors()?.link}>{link => {
      const label = () => `${inheritance(link())} · Parent: ${neighbors()?.parent?.title ?? "Unavailable"} · ${
        neighbors()?.parent?.directory === input.session.directory ? "Shared files" : "Check parent directory"}`
      return <ui.Tooltip value={label()}>
        <Show when={!input.compact} fallback={<ui.IconButton icon="branch-out" label={label()} onClick={() => open(input.session)} />}>
          <ui.Button variant="ghost-muted" size="small" icon="branch-out" onClick={() => open(input.session)}>
            {link().boundary ? "Side chat · Inherited history" : "Fresh side chat"}
          </ui.Button>
        </Show>
      </ui.Tooltip>
    }}</Show> })
  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = active()
    if (session) return { id: tab.id, title: tab.title, menu: "session.panel", icon: "bullet-list",
      opened: ctx.layout.state(key, session) !== "closed", run: () => open(session) }
  })
  ctx.add(Panel, { id: tab.id, region: "side", list: input => input.open.includes(tab.id) ? [tab] : [],
    render: props => <Show keyed when={props.session}>
      {session => <SideView session={session} current={() => current(session)}
        pending={working().has(session.key)} fork={parent => void fork(session, "", parent)}
        act={work => void act(session, "Updating sessions…", work)} relay={finish => void handoff(session, finish)}
        inboxOpen={inboxVisit() === session.visit} toggleInbox={() => setInboxVisit(old => old === session.visit ? undefined : session.visit)} />}
    </Show> })
}

function SideView(props: {
  session: MountedSession; current(): boolean; pending: boolean; fork(parent?: string): void
  inboxOpen: boolean; toggleInbox(): void; act(work: Work): void; relay(finish: boolean): void
}) {
  const ctx = usePlugin<typeof definition>()
  const s = props.session
  const recovery = ctx.stores.sideRecovery(s)
  const { queries } = repositoryServices(ctx)
  const pending = () => props.pending
  let root!: HTMLDivElement
  const visible = createViewVisibility(() => root)
  const enabled = () => props.current() && visible() && !pending()
  const project = useInfiniteQuery(() => ({
    queryKey: [...projectKey(s), "sessions"], enabled: enabled() && !props.inboxOpen, staleTime: 30_000, initialPageParam: "",
    queryFn: ({ signal, pageParam }) => s.server.client.rpc(Side).sessions({ cursor: pageParam || undefined },
      { location: { directory: s.directory }, signal }) as Promise<SessionsPage>,
    getNextPageParam: page => page.next,
  }), () => queries.client)
  const rows = createMemo(() => queryData(project)?.pages.flatMap(page => page.rows) ?? [])
  const options = () => readQueryOptions<Family & { reason: string }>(queries.client, familyKey(s), async signal => {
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
  }, { poll: () => false })
  const query = useQuery(() => ({ ...options(), enabled: enabled() }), () => queries.client)
  const family = createMemo(() => {
    const result = queryData(query)
    if (!result) return
    return { ...result, members: result.members.map(row => liveMember(s, row)) }
  })
  const [cursors, setCursors] = createSignal<string[]>([])
  const inbox = useQuery(() => {
    const after = cursors().at(-1)
    return {
      ...readQueryOptions<InboxPage>(queries.client, [...projectKey(s), "inbox", s.id, after ?? ""],
        (signal, previous) => inboxFor(source(s, signal), after, previous),
        { interval: 15_000, poll: () => !after }),
      enabled: enabled() && props.inboxOpen, placeholderData: keepPreviousData,
    }
  }, () => queries.client)
  const archiveIDs = (ids: string[]) => props.act(async request => {
    const many = ids.length > 1
    if (await ctx.dialogs.confirm({ title: many ? "Archive family?" : "Archive session?",
      description: many ? `Archive ${ids.length} sessions, including ${family()?.members.filter(m => m.depth && ids.includes(m.id)).length} descendants?` :
        `Archive ${family()?.members.find(m => m.id === ids[0])?.title ?? ids[0]}?`, confirm: "Archive", danger: true }) && props.current())
      await archive(request, ids)
  })
  const dismiss = (receipt?: Receipt) => props.act(async ({ client, id, directory, signal }) => {
    const options = { location: { directory }, signal }
    if (receipt) {
      await client.rpc(Side).dismiss({ sessionID: id, source: receipt.source, to: receipt.to }, options)
      if (queryData(inbox)?.receipts.length === 1 && !queryData(inbox)?.next)
        setCursors(old => old.slice(0, -1))
      return
    }
    if (!await ctx.dialogs.confirm({ title: "Clear Relay inbox?",
      description: "Dismiss all relays on every page of this session’s inbox? Attached quotes and Relay history will stay intact.",
      confirm: "Clear inbox", danger: true }) || !props.current()) return
    await client.rpc(Side).clearInbox({ sessionID: id }, options)
    setCursors([])
  })
  const attach = (receipt: Receipt) => {
    if (!props.current()) return
    const composer = ctx.screen.current()?.composer
    if (!composer || !attachRelay(composer, s.id, receipt)) {
      ctx.toast.show({ title: "Switch to the chat composer to attach a Relay." })
      return
    }
    ctx.toast.show({ title: "Relay attached to this draft", description: "Send the draft to include it. The receipt stays in the inbox." })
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
        <button disabled={pending()} onClick={() => {
          const saved = { ...item() }
          props.act(async request => {
            if (!saved.linked && saved.link) await registerSide(request, saved.link)
            if (saved.text) await retryInitial(request, saved.child, saved.promptID, saved.text)
            clear()
            if (props.current()) ctx.tabs.open({ server: s.server.id, id: saved.child }, { focus: true })
          })
        }}>Retry in existing child</button>
      </Show>
      <button disabled={pending()} onClick={clear}>Dismiss</button>
    </details>}</Show>
    <FamilyPanel session={s} family={family()} loading={query.isFetching || project.isFetching} pending={pending()}
      sessions={rows()} moreSessions={project.hasNextPage} loadMore={() => void project.fetchNextPage()}
      inboxOpen={props.inboxOpen} toggleInbox={props.toggleInbox}
      inbox={queryData(inbox)} page={cursors().length + 1} inboxLoading={inbox.isFetching}
      inboxError={inbox.error ? errorMessage(inbox.error) : ""}
      retryInbox={() => void inbox.refetch({ cancelRefetch: false })}
      newer={() => setCursors(old => old.slice(0, -1))} older={after => setCursors(old => [...old, after])}
      reason={pending() ? "Action pending…" : family()?.reason ?? "Loading…"}
      error={query.error ? errorMessage(query.error) : project.error ? errorMessage(project.error) : ""}
      retry={() => queries.invalidate(projectKey(s))}
      fork={() => props.fork()} fresh={() => { const id = family()?.link?.parent; if (id) props.fork(id) }}
      relay={props.relay} archive={archiveIDs} attach={attach} dismiss={dismiss} />
  </div>
}
