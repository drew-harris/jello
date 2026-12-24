import { For, Show, batch, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { cursorIndex, logView, presets, relatives, short, subject } from "../src/features/jj/log/model"
import { edgePath, laneX, ROW_HEIGHT, type GraphRow } from "../src/features/jj/tree/layout"
import type { TreeCommit, TreeHistory } from "../src/features/jj/tree/model"
import type { ChangedFile } from "../src/features/jj/changed-files"
import { AsyncCache } from "../src/shared/server/async-cache"
const colors = ["#a9dc76", "#78dce8", "#ab9df2", "#ffd866", "#ff6188", "#fc9867"]
function Graph(props: { row: GraphRow; lanes: number }) {
  const r = props.row
  const x = laneX(r.lane)
  return <svg aria-hidden="true" width={laneX(props.lanes)} height={ROW_HEIGHT}>
    <For each={r.edges}>{edge =>
      <path d={edgePath(edge.from, edge.to, 21, edge.missing ? 19 : ROW_HEIGHT)}
        stroke={colors[edge.color]} stroke-width="2" stroke-dasharray={edge.missing ? "3 3" : undefined} fill="none"/>
    }</For>
    <g transform={"translate(" + x + " 21)"} fill={colors[r.color]} stroke="#25262c" stroke-width="2">
      {r.commit.immutable ? <path d="M0 -8 L8 0 L0 8 L-8 0Z"/> : <circle r="6"/>}
      {r.commit.current && <circle r="9" fill="none" stroke={colors[r.color]}/>}
    </g>
  </svg>
}

export type Read = <T>(name: string, input: object, signal?: AbortSignal) => Promise<{root: string; host: string; data: T}>

export function Viewer(props: {read: Read; container?: HTMLElement}) {
  const read = props.read
  const keyboard = props.container ?? window
  const [history, setHistory] = createSignal<TreeHistory>({ commits: [], hasMore: false })
  const [identity, setIdentity] = createSignal("")
  const [time, setTime] = createSignal("")
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [search, setSearch] = createSignal("")
  const [revset, setRevset] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [limit, setLimit] = createSignal(100)
  const [selected, setSelected] = createSignal("")
  const [pin, setPin] = createSignal<TreeCommit>()
  const [patch, setPatch] = createSignal<string>()
  const [failure, setFailure] = createSignal("")
  const [files, setFiles] = createSignal<ChangedFile[]>()
  const [mode, setMode] = createSignal<"patch" | "files" | "status">("patch")
  const [visible, setVisible] = createSignal(!document.hidden)
  const [offset, setOffset] = createSignal(0)
  const [height, setHeight] = createSignal(500)
  const [retry, setRetry] = createSignal(0)
  let list!: HTMLDivElement, query!: HTMLInputElement, preview!: HTMLDivElement
  const graph = createMemo(() => logView(history().commits, search()))
  const rows = () => graph().rows
  const index = createMemo(() => cursorIndex(rows(), selected()))
  const head = () => rows()[index()]?.commit
  const base = createMemo(() => pin()?.commitID === head()?.commitID ? undefined : pin()?.commitID)
  const start = () => Math.max(0, Math.floor(offset() / ROW_HEIGHT) - 4)
  const windowRows = createMemo(() => rows().slice(start(), start() + Math.ceil(height() / ROW_HEIGHT) + 9))
  const patches = new AsyncCache<string>(600_000, 6)
  let active: AbortController | undefined, timer: number | undefined
  let failures = 0
  async function refresh() {
    window.clearTimeout(timer)
    if (!visible()) return
    active?.abort()
    const request = active = new AbortController()
    setBusy(true)
    try {
      const response = await read<TreeHistory>("log", { limit: limit(), revset: revset() }, request.signal)
      if (request.signal.aborted) return
      const { root, host, data } = response
      setIdentity(host + " · " + root)
      if (!props.container) document.title = root.split("/").at(-1) + " · Jello"
      if (JSON.stringify(data) !== JSON.stringify(history())) setHistory(data)
      setTime(new Date().toLocaleTimeString())
      setError("")
      failures = 0
    } catch (e) {
      if (!request.signal.aborted) {
        setError(String(e))
        failures++
      }
    } finally {
      if (!request.signal.aborted) {
        setBusy(false)
        timer = window.setTimeout(refresh, Math.min(60000, 5000 * 2 ** failures))
      }
    }
  }
  function apply(value: string) {
    batch(() => {
      setDraft(value)
      setRevset(value)
      setLimit(100)
      setSelected("")
      setSearch("")
      setHistory({ commits: [], hasMore: false })
      setError("")
    })
    void refresh()
  }
  function togglePin() {
    setPin(pin()?.commitID === head()?.commitID ? undefined : head())
    setMode("patch")
  }
  function select(row?: GraphRow) {
    if (row) setSelected(row.id)
  }
  createEffect(() => {
    const i = index()
    const top = i * ROW_HEIGHT
    if (i >= 0 && (top < list.scrollTop || top + ROW_HEIGHT > list.scrollTop + height()))
      list.scrollTop = Math.max(0, top - height() / 2)
  })
  let hasStatusValue = false
  const commit = createMemo(() => head()?.commitID)
  createEffect(() => {
    const id = commit(), from = base(), tab = mode()
    retry()
    if (!visible()) return
    if (tab === "status") time()
    if (tab !== "status" || !hasStatusValue) setPatch(undefined)
    hasStatusValue = tab === "status"
    setFailure("")
    setFiles(undefined)
    preview.scrollTop = 0
    if (!id && tab !== "status") return
    let stale = false
    const controller = new AbortController()
    const debounce = window.setTimeout(async () => {
      try {
        if (tab === "files") {
          const result = await read<ChangedFile[]>("files", { commitID: id }, controller.signal)
          if (!stale) setFiles(result.data)
        } else if (tab === "status") {
          const result = await read<{text: string}>("status", {}, controller.signal)
          if (!stale) setPatch(result.data.text)
        } else {
          const text = await patches.get(id + "/" + from, async () =>
            (await read<{patch: string}>("preview", { commitID: id, base: from })).data.patch)
          if (!stale) setPatch(text)
        }
      } catch (e) {
        if (!stale) setFailure(String(e))
      }
    }, 100)
    onCleanup(() => { stale = true; controller.abort(); window.clearTimeout(debounce) })
  })
  function key(e: KeyboardEvent) {
    const target = e.composedPath()[0]
    if (props.container) e.stopPropagation()
    if (e.metaKey || e.altKey || e.ctrlKey || e.defaultPrevented) return
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
      if (e.key === "Escape") target.blur()
      return
    }
    if (target instanceof HTMLButtonElement && [" ", "Enter"].includes(e.key)) return
    const current = rows()[index()]
    switch (e.key) {
      case "j": case "ArrowDown": select(rows()[index()+1]); break
      case "k": case "ArrowUp": select(rows()[index()-1]); break
      case "J": case "K": if (current) select(relatives(rows(), current, e.key === "J")[0]); break
      case "@": setSearch(""); select(rows().find(r => r.commit.current)); break
      case "/": query.focus(); break
      case " ": togglePin(); break
      case "Escape": if (pin()) setPin(undefined); else setSearch(""); break
      default: return
    }
    e.preventDefault()
  }
  onMount(() => {
    const resize = new ResizeObserver(() => setHeight(list.clientHeight))
    resize.observe(list)
    function visibility() {
      setVisible(!document.hidden)
      window.clearTimeout(timer)
      if (visible()) void refresh()
    }
    function focus() { if (!busy() && visible()) void refresh() }
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("focus", focus)
    keyboard.addEventListener("keydown", key as EventListener)
    void refresh()
    onCleanup(() => {
      resize.disconnect()
      active?.abort()
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("focus", focus)
      keyboard.removeEventListener("keydown", key as EventListener)
    })
  })
  return <main>
    <header><strong>Jello</strong><span title={identity()}>{identity() || "JJ Log"}</span>
      <small>{busy() ? "Reading…" : time()}</small><button onClick={() => { setRetry(x => x+1); void refresh() }}>Refresh</button>
    </header>
    <Show when={error()}><aside role="alert">{error()}</aside></Show>
    <section>
      <article>
        <form onSubmit={e => { e.preventDefault(); apply(draft()) }}>
          <select aria-label="Revset presets" value={revset()} onChange={e => apply(e.currentTarget.value)}>
            <For each={presets}>{p => <option value={p[1]}>{p[0]}</option>}</For>
            {!presets.some(p => p[1] === revset()) && <option value={revset()}>Custom</option>}
          </select>
          <input aria-label="Revset" placeholder="Revset" value={draft()} onInput={e => setDraft(e.currentTarget.value)}/>
          <button>Apply</button>
        </form>
        <nav><input ref={query} aria-label="Search" placeholder="/  Search loaded revisions" value={search()} onInput={e => setSearch(e.currentTarget.value)}/>
          <small>{rows().length} {rows().length === 1 ? "revision" : "revisions"}</small>
          {history().hasMore && limit() < 2000 && <button disabled={busy()} onClick={() => { setLimit(n => n+100); void refresh() }}>Load more</button>}
        </nav>
        <div class="list" ref={list} onScroll={e => setOffset(e.currentTarget.scrollTop)}>
          <div style={{height: rows().length * ROW_HEIGHT + "px", "padding-top": start() * ROW_HEIGHT + "px"}}>
            <For each={windowRows()}>{row => <button class="row" aria-pressed={row.id === rows()[index()]?.id}
              onClick={e => { select(row); if (props.container) props.container.focus({preventScroll:true}); else e.currentTarget.blur() }} title={row.commit.description}>
              <Graph row={row} lanes={graph().lanes}/>
              <span><b>{row.commit.current && "@ "}{short(row.commit)}</b> {subject(row.commit)}
                <small>{row.commit.conflict && "Conflict · "}{row.commit.empty && "Empty · "}{row.commit.author && row.commit.author + " · "}{row.commit.timestamp.slice(0,10)} <em>{(row.commit.bookmarkLabels ?? row.commit.bookmarks).join(" ")}</em></small>
              </span>
            </button>}</For>
            {!rows().length && <p>{busy() ? "Reading log…" : "No matching revisions"}</p>}
          </div>
        </div>
      </article>
      <article>
        <nav><For each={["patch","files","status"] as const}>{tab =>
          <button aria-pressed={mode() === tab} onClick={() => setMode(tab)}>{tab === "files" ? "Revision files" : tab === "status" ? "Status" : "Patch"}</button>
        }</For>
          <button class="pin" disabled={!head() && !pin()} onClick={() => pin() ? setPin(undefined) : togglePin()}>{pin() ? "Unpin " + pin()!.commitID.slice(0,8) : "Pin base"}</button>
        </nav>
        <div class="summary">{mode() === "status" ? "Working copy" : head() ? (mode() === "patch" && base() ? base()!.slice(0,8) + " → " : "") + head()!.commitID.slice(0,8) + " · " + subject(head()!) : "Select a revision"}</div>
        <div class="preview" ref={preview}>
          <Show when={!failure()} fallback={<aside role="alert">{failure()}</aside>}>
            <Show when={files() || patch() !== undefined} fallback={(head() || mode() === "status") && <p>Loading…</p>}>
              <Show when={files()} fallback={<Patch text={patch() ?? ""}/>}>{items =>
                <For each={items()} fallback={<p>No files changed</p>}>{file => <pre><b>{file.status}</b> {file.path}</pre>}</For>
              }</Show>
            </Show>
          </Show>
        </div>
      </article>
    </section>
    <footer>j / k navigate　 @ working copy　 Space pin　 Esc clear</footer>
  </main>
}

function Patch(props: { text: string }) {
  // Group consecutive lines to keep large patches cheap and selectable.
  const blocks = createMemo(() => {
    const groups: { kind: string; text: string }[] = []
    for (const line of props.text.split("\n")) {
      const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" :
        line.startsWith("@@") ? "hunk" : line.startsWith("diff --git") ? "file" : ""
      const last = groups.at(-1)
      if (last?.kind === kind) last.text += line + "\n"
      else groups.push({ kind, text: line + "\n" })
      if (groups.length > 5000) return [{ kind: "", text: props.text }]
    }
    return groups
  })
  return <Show when={props.text} fallback={<p>No changes</p>}>
    <pre><For each={blocks()}>{block => <span class={block.kind}>{block.text}</span>}</For></pre>
  </Show>
}
