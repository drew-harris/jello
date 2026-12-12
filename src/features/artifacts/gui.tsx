import { CodeBlock, Style, usePlugin, type MountedSession, type Plugin } from "@opencode/plugin/gui"
import { createMemo, createSignal, ErrorBoundary, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { FileDiff, parsePatchFiles, type FileDiffMetadata } from "@pierre/diffs"
import type { definition } from "../../gui/definition"
import { repositoryServices } from "../../shared/gui/repository"
import { queryData } from "../../shared/gui/query"
import { errorMessage } from "../../shared/errors"
import { languages, parseCard, type Card, type Comparison, type Quote } from "./model"
import { patchQuery, quoteQuery, sessionQuery } from "./queries"
import { SourcePreview, sourceCSS } from "./source"
import { DiffRenderer } from "../jj/diff/view"
import type { DiffAnnotation } from "../jj/diff/comments"
import { openRevisionDiff } from "../jj/diff/navigation"
import { running } from "../side/model"
import css from "./style.css?inline"

export const setupArtifacts: Plugin.Setup<typeof definition> = ctx => {
  ctx.add(Style, css)
  ctx.add(Style, sourceCSS)
  ctx.add(CodeBlock, artifactBlocks)
}

export const artifactBlocks: CodeBlock = {
  languages,
  render(props) {
    const card = parseCard(props.language, props.code)
    if (!card) return
    return <ErrorBoundary fallback={<pre>{props.code}</pre>}>
      <Show keyed when={props.session} fallback={<pre>{props.code}</pre>}>
        {session => <Artifact session={session} card={card} />}
      </Show>
    </ErrorBoundary>
  },
}

// A long conversation can have hundreds of blocks, including cached timelines.
// Only observe queries for cards near the visible portion of the conversation.
function Artifact(props: { session: MountedSession; card: Card }) {
  const card = props.card
  let element!: HTMLElement
  const [visible, show] = createSignal(false)
  onMount(() => {
    const observer = new IntersectionObserver(entries => show(entries.some(e => e.isIntersecting)), { rootMargin: "200px" })
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  })
  return <section ref={element} class="jello-card" aria-label={`Jello ${card.type}`}>
    {card.type === "session" ? <SessionLink session={props.session} id={card.sessionId} caption={card.title} visible={visible()} />
      : card.type === "stack" ? <Chain session={props.session} card={card} visible={visible()} />
      : card.type === "quote" ? <QuoteView session={props.session} card={card} visible={visible()} />
      : <DiffView session={props.session} card={card} visible={visible()} />}
  </section>
}
type View<T> = { session: MountedSession; card: T; visible: boolean }

function SessionLink(props: { session: MountedSession; id: string; caption?: string; visible: boolean }) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const { client } = repositoryServices(ctx).queries
  const query = useQuery(() => ({ ...sessionQuery(props.session, props.id), enabled: props.visible, refetchInterval: 30_000 }), () => client)
  const live = () => {
    const verified = queryData(query)
    if (!verified || query.error) return
    const latest = props.session.server.data.session.get(props.id)
    return latest?.projectID === verified.projectID && latest.time.updated >= verified.time.updated ? latest : verified
  }
  return <Show when={live()} fallback={<small>{query.isFetching ? "Finding session…" : "Session unavailable"}</small>}>
    {info => <button class="jello-card-session" type="button" title={info().location.directory}
      onClick={() => ctx.tabs.open({ server: props.session.server.id, id: info().id }, { focus: true })}>
      <span aria-hidden="true"><ui.Icon name="speech-bubble" size="small" /></span>
      <strong>{info().title || "Untitled session"}</strong>
      <Show when={props.caption && props.caption !== info().title}><span>{props.caption}</span></Show>
      <small>{info().time.archived ? "Archived" : running(info()) ? "Running" : info().outcome ?? "Idle"} · {info().location.directory.split("/").at(-1)}</small>
      <span aria-hidden="true"><ui.Icon name="arrow-up-right" size="small" /></span>
    </button>}
  </Show>
}

function useFile(session: MountedSession) {
  const ctx = usePlugin()
  const { client } = repositoryServices(ctx).queries
  let disposed = false
  onCleanup(() => { disposed = true })
  return async (path: string, start: number, end: number) => {
    try {
      // Validate even unopened frames and deleted-file links on the server.
      const checked = await client.fetchQuery({ ...quoteQuery(session, { path, start, end }), staleTime: 0 })
      if (disposed || ctx.sessions.current()?.visit !== session.visit || ctx.sessions.current()?.directory !== session.directory) return
      if (checked.end < end) throw new Error("This range no longer exists in the working file.")
      const screen = ctx.screen.current()
      if (!screen || screen.file.resolve(path) !== path) throw new Error("Workspace path unavailable.")
      // A base bypasses fuzzy search but still lets the host parse and reveal
      // the range. An exact link treats a line suffix as part of the filename.
      const html = /\.html?$/i.test(path)
      if (html) screen.file.selection.set(path, { start, end })
      const link = html ? { href: path, exact: true } : { href: `${path}#L${start}-L${end}`, base: "" }
      if (!ctx.links.open({ ...link, session })) throw new Error("No workspace file handler is available.")
    } catch (error) {
      if (!disposed) ctx.toast.show({ title: "Cannot open file", description: errorMessage(error), variant: "error" })
    }
  }
}

function Toolbar(props: { path: string; start?: number; end?: number; expanded: boolean; toggle(): void; children?: JSX.Element }) {
  const ui = usePlugin().ui
  return <header class="jello-card-toolbar">
    <button type="button" class="jello-card-title" title={props.path} aria-expanded={props.expanded} onClick={props.toggle}>
      <span aria-hidden="true"><ui.Icon name={props.expanded ? "chevron-down" : "chevron-right"} size="small" /></span>
      <strong>{props.path.split("/").at(-1)}</strong>
      <Show when={props.start}><small>:{props.start}{props.end !== props.start ? `–${props.end}` : ""}</small></Show>
    </button>
    {props.children}
  </header>
}
function Actions(props: { wrap: boolean; toggle(): void; copy?: string; label: string; open(): void; refresh(): void }) {
  const ctx = usePlugin()
  const ui = ctx.ui
  return <div class="jello-card-actions">
    <button type="button" aria-pressed={props.wrap} onClick={props.toggle}>Wrap</button>
    <ui.IconButton icon="refresh" label="Refresh preview" onClick={props.refresh} />
    <ui.IconButton icon="copy" label={props.label} disabled={!props.copy} onClick={() => void ctx.system.copy(props.copy ?? "")} />
    <ui.IconButton icon="open-file" label="Open working file" onClick={props.open} />
  </div>
}

function QuoteView(props: View<Quote>) {
  const { client } = repositoryServices(usePlugin()).queries
  const [expanded, expand] = createSignal(true)
  const [wrap, setWrap] = createSignal(true)
  const card = props.card
  const open = useFile(props.session)
  const query = useQuery(() => ({ ...quoteQuery(props.session, card), enabled: props.visible && expanded() }), () => client)
  const data = () => queryData(query)
  return <>
    <Toolbar {...card} expanded={expanded()} toggle={() => expand(!expanded())}>
      <Actions wrap={wrap()} toggle={() => setWrap(!wrap())} copy={data()?.text} label="Copy source"
        open={() => void open(card.path, card.start, card.end)} refresh={() => void query.refetch({ cancelRefetch: false })} />
    </Toolbar>
    <Show when={expanded()}>
      <Show when={query.error}>{err => <p role="alert">{errorMessage(err())}</p>}</Show>
      <Show when={data()} fallback={<Show when={query.isFetching}><small>Loading source…</small></Show>}>
        {loaded => <>
          <Show when={loaded().end < card.end}><small>File ends at line {loaded().end}. Requested lines may have changed.</small></Show>
          <SourcePreview session={props.session} text={loaded().text} start={loaded().start} path={card.path} highlights={card.highlights} wrap={wrap()} />
        </>}
      </Show>
    </Show>
  </>
}

function highlightCSS(file: FileDiffMetadata, highlights: Comparison["highlights"]) {
  const selectors = []
  for (const h of file.hunks) for (let i = h.additionStart; i < h.additionStart + h.additionCount; i++) {
    if (highlights.some(([a, b]) => i >= a && i <= b))
      selectors.push(`[data-code]:not([data-deletions]) [data-line="${i}"]:not([data-line-type=change-deletion])`)
  }
  return selectors.length ? `${selectors.join(",")} { box-shadow: inset 3px 0 var(--text-interactive-base); background: color-mix(in srgb, var(--text-interactive-base) 14%, transparent); }` : ""
}
function InlineDiff(props: { file: FileDiffMetadata; split: boolean; wrap: boolean; highlights: Comparison["highlights"] }) {
  const viewer = new FileDiff<DiffAnnotation["metadata"]>()
  return <div class="jello-card-patch">
    <DiffRenderer viewer={viewer} file={props.file} layout={props.split ? "split" : "unified"} wrap={props.wrap}
      css={highlightCSS(props.file, props.highlights)} />
  </div>
}
function DiffView(props: View<Comparison>) {
  const ctx = usePlugin<typeof definition>()
  const { client } = repositoryServices(ctx).queries
  const card = props.card
  if (card.scope === "change" && !card.head) return <p>Change preview requires a full head ID from jello_references.</p>
  const [expanded, expand] = createSignal(true)
  const [wrap, setWrap] = createSignal(ctx.stores.jjDiff.value.wrap)
  const [split, setSplit] = createSignal(ctx.stores.jjDiff.value.layout === "split")
  const open = useFile(props.session)
  const query = useQuery(() => ({ ...patchQuery(props.session, card), enabled: props.visible && expanded() }), () => client)
  const data = () => queryData(query)
  const file = createMemo(() => {
    const value = data()
    if (!value?.patch) return
    return parsePatchFiles(value.patch, JSON.stringify([props.session.key, props.session.directory, card.path, value.commitID,
      value.baseCommitID, card.start, card.end]), true).flatMap(p => p.files)[0]
  })
  const totals = () => file()?.hunks.reduce((t, h) => ({ plus: t.plus + h.additionLines, minus: t.minus + h.deletionLines }), { plus: 0, minus: 0 })
  const review = () => {
    const value = data()
    if (!value) return
    const head = card.head ?? value.head
    openRevisionDiff(ctx, props.session, { directory: props.session.directory, file: card.path,
      ...(/^[k-z]/.test(head) ? { changeID: head } : { commitID: head }),
      ...(card.base ? { baseID: card.base } : { againstMain: card.scope === "pr" }) })
  }
  return <>
    <Toolbar {...card} expanded={expanded()} toggle={() => expand(!expanded())}>
      <Show when={totals()}>{t => <small class="jello-card-totals"><span>+{t().plus}</span> −{t().minus}</small>}</Show>
      <button type="button" aria-pressed={split()} onClick={() => setSplit(!split())}>{split() ? "Unified" : "Split"}</button>
      <Actions wrap={wrap()} toggle={() => setWrap(!wrap())} copy={data()?.patch} label="Copy patch"
        open={() => void open(card.path, card.start ?? 1, card.end ?? 1)} refresh={() => void query.refetch({ cancelRefetch: false })} />
    </Toolbar>
    <Show when={expanded()}>
      <Show when={query.error}>{err => <p role="alert">{errorMessage(err())}</p>}</Show>
      <Show when={data()} fallback={<Show when={query.isFetching}><small>Loading comparison…</small></Show>}>
        {value => <>
          <div class="jello-card-meta"><small>{card.base ? "Range" : card.scope === "pr" ? "Branch" : "Change"} · {value().baseCommitID ? `${value().baseCommitID!.slice(0, 8)} → ` : ""}{value().commitID.slice(0, 8)}</small>
            <button type="button" onClick={review}>Open JJ Diff</button></div>
          <Show when={file()?.hunks.length} fallback={<p>{value().note ?? "Rename, mode change or empty file. No text hunks."}</p>}>
            <InlineDiff file={file()!} highlights={card.highlights} wrap={wrap()} split={split()} />
          </Show>
        </>}
      </Show>
    </Show>
  </>
}

function Chain(props: View<Extract<Card, { type: "stack" }>>) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const open = useFile(props.session)
  const [expanded, expand] = createSignal(new Set<number>())
  const frames = props.card.frames
  const all = frames.flatMap((f, i) => f.path ? [i] : [])
  const toggle = (i: number) => expand(old => { const next = new Set(old); if (!next.delete(i)) next.add(i); return next })
  return <>
    <header class="jello-card-toolbar">
      <strong>{props.card.title || "Call chain"}</strong>
      <Show when={all.length}><button type="button" onClick={() => expand(new Set(expanded().size === all.length ? [] : all))}>
        {expanded().size === all.length ? "Collapse all" : "Expand all"}</button></Show>
      <ui.IconButton label="Copy call chain" icon="copy" onClick={() => void ctx.system.copy(frames.map(f =>
        `${"  ".repeat(f.depth)}${f.symbol}${f.tag ? ` [${f.tag}]` : ""}${f.path ? ` · ${f.path}:${f.line}` : ""}${f.note ? ` — ${f.note}` : ""}`).join("\n"))} />
    </header>
    <ol class="jello-card-chain"><For each={frames}>{(frame, index) => <li style={{ "padding-left": `min(${frame.depth * 14}px, 22%)` }}>
      <div class="jello-card-frame">
        <Show when={frame.path} fallback={<strong>{frame.symbol}</strong>}>
          <button type="button" aria-expanded={expanded().has(index())} onClick={() => toggle(index())}>
            <span aria-hidden="true"><ui.Icon name={expanded().has(index()) ? "chevron-down" : "chevron-right"} size="small" /></span>
            <strong>{frame.symbol}</strong>
          </button>
          <button type="button" class="jello-card-path" title={frame.path} onClick={() => void open(frame.path!, frame.line!, frame.line!)}>
            {frame.path}:{frame.line}</button>
        </Show>
        <small>{frame.tag}</small>
      </div>
      <Show when={frame.note}><p>{frame.note}</p></Show>
      <Show when={expanded().has(index())}>
        <QuoteView session={props.session} visible={props.visible} card={{ type: "quote", path: frame.path!, start: Math.max(1, frame.line! - 3),
          end: Math.min(1_000_000, frame.line! + 4), highlights: [[frame.line!, frame.line!]] }} />
      </Show>
    </li>}</For></ol>
  </>
}
