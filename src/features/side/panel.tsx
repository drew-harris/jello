import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { Family, InboxPage, Member, Receipt } from "./model"

function available(member?: Member) {
  return !!member && !member.missing && !member.archived
}

function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`
}

function Age(props: { time: number; now: number }) {
  const age = () => {
    const minutes = Math.floor((props.now - props.time) / 60_000)
    if (minutes < 1) return "just now"
    if (minutes < 60) return `${minutes}m ago`
    if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
    return `${Math.floor(minutes / 1440)}d ago`
  }
  return <time datetime={new Date(props.time).toISOString()} title={new Date(props.time).toLocaleString()}>{age()}</time>
}

function ChatLink(props: { member?: Member; open(id: string): void }) {
  const ui = usePlugin().ui
  return <Show when={props.member?.missing ? undefined : props.member} fallback={<span>Unavailable</span>}>
    {member => <button type="button" class="jello-side-link" onClick={() => props.open(member().id)}
      title={`${member().title}\n${member().directory}`}>
      <span class="jello-side-title">{member().title}</span>
      <Show when={member().archived}><small>Archived</small></Show>
      <span aria-hidden="true"><ui.Icon name="arrow-up-right" size="small" /></span>
    </button>}
  </Show>
}

function RelayDetails(props: { receipt: Receipt; now: number; latest?: boolean }) {
  const ui = usePlugin().ui
  const [expanded, setExpanded] = createSignal(false)
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <span aria-hidden="true"><ui.Icon name={expanded() ? "chevron-down" : "chevron-right"} size="small" /></span>
      <span class="jello-side-copy">
        <Show when={props.latest}><strong>Latest relay · </strong></Show>
        <Age time={props.receipt.created} now={props.now} /> · <span classList={{ "jello-side-warning": props.receipt.mode === "truncated" }}>{props.receipt.mode}</span>
        {props.receipt.previous ? " · Incremental" : ""} · {count(props.receipt.count, "message")} · {count(props.receipt.files.length, "file")}
        <Show when={!expanded()}><span class="jello-side-title">{props.receipt.summary.slice(0, 160)}</span></Show>
      </span>
    </summary>
    <Show when={expanded()}>
      <p class="jello-side-summary">{props.receipt.summary}</p>
      <Show when={props.receipt.files.length}>
        <ul aria-label="Files in relay">
          <For each={props.receipt.files}>{file => <li><code>{file}</code></li>}</For>
        </ul>
      </Show>
    </Show>
  </details>
}

export function FamilyPanel(props: {
  session: MountedSession
  family: Family | undefined
  inbox: InboxPage | undefined
  page: number
  inboxLoading: boolean
  inboxError: string
  retryInbox(): void
  newer(): void
  older(after: string): void
  loading: boolean
  error: string
  reason: string
  pending: boolean
  retry(): void
  fork(): void
  fresh(): void
  relay(archive: boolean): void
  archive(ids: string[]): void
  attach(receipt: Receipt): void
}) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 60_000)
  onCleanup(() => clearInterval(timer))
  const open = (id: string) => ctx.tabs.open({ server: props.session.server.id, id }, { focus: true })
  // Key both lists by ID so refreshes keep keyboard focus and expanded receipts.
  const members = createMemo(() => new Map(props.family?.members.map(m => [m.id, m])))
  const inbox = createMemo(() => new Map(props.inbox?.receipts.map(r => [r.id, r])))
  const current = () => members().get(props.session.id)
  const parent = () => members().get(props.family?.link?.parent ?? "")
  const targets = createMemo(() => props.family?.members.filter(available) ?? [])
  const different = (m?: Member) => !!m?.directory && m.directory !== props.session.directory
  const blocked = () => props.pending || !available(current())
  const relayDisabled = () => blocked() || !available(parent()) || !!props.reason
  const status = () => {
    if (props.pending) return "Working…"
    if (props.loading) return props.family ? "Refreshing…" : "Loading…"
    return ""
  }

  return <section class="jello-side-panel" aria-label="Side chats">
    <header class="jello-side-line">
      <h2>Side chats</h2>
      <small role="status">{status()}</small>
    </header>
    <Show when={props.error}>
      <div class="jello-side-line" role="alert">
        <span>{props.error}</span>
        <ui.Button size="small" disabled={props.loading || props.pending} onClick={() => props.retry()}>Retry</ui.Button>
      </div>
    </Show>
    <Show when={props.family}>{family => <>
      <div class="jello-side-line">
        <ui.Button size="small" icon="fork" disabled={blocked()} onClick={() => props.fork()}>Fork side chat</ui.Button>
        <Show when={family().link}>
          <ui.Button size="small" icon="new-session" disabled={blocked() || !available(parent())}
            onClick={() => props.fresh()}>Start fresh</ui.Button>
        </Show>
      </div>
      <p>Fork copies this chat’s history. <Show when={family().link}>Start fresh keeps the same parent without copying messages. </Show>
        Chats in this directory share files and edits.</p>

      <Show when={family().link}>{link => <section aria-label="Relay to parent">
        <div class="jello-side-line"><h3>Parent</h3><ChatLink member={parent()} open={open} /></div>
        <p>{link().fresh ? "Started fresh" : "Forked"} · {count(link().count, "message")} inherited</p>
        <Show when={different(parent())}>
          <p class="jello-side-warning"><span aria-hidden="true"><ui.Icon name="warning" size="small" /></span>
            The parent uses a different directory. Relaying won’t copy your edits.</p>
        </Show>
        <div class="jello-side-line">
          <ui.Button size="small" icon="arrow-undo-down" disabled={relayDisabled()} onClick={() => props.relay(false)}>Relay to parent</ui.Button>
          <ui.Button size="small" disabled={relayDisabled()} onClick={() => props.relay(true)}>Relay &amp; archive</ui.Button>
        </div>
        <p>{props.reason || "Relay saves new work in the parent’s inbox. Attach it there to include it in a prompt."}</p>
        <Show when={family().latest}>{latest => <RelayDetails latest receipt={latest()} now={now()} />}</Show>
      </section>}</Show>

      <section aria-label="Chat family">
        <h3>Family</h3>
        <ol>
          <For each={[...members().keys()]}>{id => {
            const member = () => members().get(id)!
            const selected = () => id === props.session.id
            return <li class="jello-side-row" aria-level={member().depth + 1} aria-current={selected()}
              style={{ "margin-inline-start": `min(${member().depth * 14}px, 35%)` }}>
              <button type="button" class="jello-side-chat" disabled={member().missing || selected()}
                title={`${member().title}\n${member().directory}`} onClick={() => open(id)}>
                <span aria-hidden="true"><ui.Icon name={member().depth ? "branch-out" : "comment"} size="small" /></span>
                <span class="jello-side-copy">
                  <span class="jello-side-title">{member().title}</span>
                  <span class="jello-side-meta">
                    <Show when={selected()}><strong>Current</strong></Show>
                    <Show when={id === family().link?.parent}><span>Parent</span></Show>
                    <Show when={member().missing}><span>Missing</span></Show>
                    <Show when={member().archived}><span>Archived</span></Show>
                    <Show when={member().busy}><span class="jello-side-running">Running</span></Show>
                    <Show when={member().unread}><strong>Unread</strong></Show>
                    <Show when={member().failed}><span class="jello-side-failed">Failed</span></Show>
                    <Show when={member().updated > 0}><Age time={member().updated} now={now()} /></Show>
                  </span>
                  <Show when={different(member())}><small class="jello-side-warning">Different directory: {member().directory}</small></Show>
                </span>
              </button>
              <Show when={available(member())}>
                <ui.Tooltip value="Archive only this chat">
                  <ui.IconButton icon="archive" label={`Archive only ${member().title}`} disabled={props.pending}
                    onClick={() => props.archive([id])} />
                </ui.Tooltip>
              </Show>
            </li>
          }}</For>
        </ol>
        <Show when={targets().length > 1}>
          <div class="jello-side-line">
            <ui.Button size="small" variant="ghost-muted" icon="archive" disabled={props.pending}
              onClick={() => props.archive(targets().map(m => m.id))}>Archive family ({targets().length})</ui.Button>
            <small>Includes {count(targets().filter(m => m.depth > 0).length, "descendant")}</small>
          </div>
        </Show>
      </section>

      <section aria-label="Relay inbox">
        <div class="jello-side-line">
          <h3>Relay inbox</h3>
          <Show when={props.page > 1 || props.inbox?.next}>
            <ui.Button size="small" variant="ghost-muted" disabled={props.page === 1 || props.inboxLoading || props.pending}
              onClick={() => props.newer()}>Newer</ui.Button>
            <small>Page {props.page}</small>
            <ui.Button size="small" variant="ghost-muted" disabled={!props.inbox?.next || props.inboxLoading || props.pending}
              onClick={() => props.inbox?.next && props.older(props.inbox.next)}>Older</ui.Button>
          </Show>
          <Show when={props.inboxLoading}><small role="status">Loading…</small></Show>
        </div>
        <Show when={props.inboxError}>
          <div class="jello-side-line" role="alert">
            <span>{props.inboxError}</span>
            <ui.Button size="small" disabled={props.inboxLoading} onClick={() => props.retryInbox()}>Retry inbox</ui.Button>
          </div>
        </Show>
        <Show when={props.inbox && !inbox().size && !props.inboxLoading}>
          <p>{props.page > 1 || props.inbox?.next ? "No relays on this page." : "No relays yet."}</p>
        </Show>
        <Show when={inbox().size}>
          <p>Attach Relay adds a quote to your draft. Nothing is sent automatically.</p>
          <For each={[...inbox().keys()]}>{id => {
            const receipt = () => inbox().get(id)!
            const source = () => members().get(receipt().source)
            return <article aria-label={`Relay from ${source()?.title ?? receipt().source}`}>
              <div class="jello-side-line">
                <ChatLink member={source()} open={open} />
                <ui.Button size="small" icon="outline-quote" disabled={blocked()}
                  onClick={() => props.attach(receipt())}>Attach Relay</ui.Button>
              </div>
              <RelayDetails receipt={receipt()} now={now()} />
            </article>
          }}</For>
        </Show>
      </section>
    </>}</Show>
  </section>
}
