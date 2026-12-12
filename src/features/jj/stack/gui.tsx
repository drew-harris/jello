import { Command, MenuItem, Panel, Style, usePlugin, type MountedSession, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { createEffect, createMemo, createSignal, Index, onCleanup, onMount, Show } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import type { definition } from "../../../gui/definition"
import { createViewVisibility, queryData } from "../../../shared/gui/query"
import { repositoryServices, sessionRepository } from "../../../shared/gui/repository"
import { errorMessage } from "../../../shared/errors"
import { createAsyncAction } from "../../../shared/gui/async-action"
import { createJJMutations } from "../mutations"
import { stackQuery } from "../queries"
import { openRevisionDiff } from "../diff/navigation"
import { RevisionFiles } from "../tree/files"
import { groups, identity, preview, range, signature, slug, type Change, type Stack, type StackWrite } from "./model"
import { stackWriter } from "./writes"
import css from "./style.css?inline"

export const setupStack: Plugin.Setup<typeof definition> = ctx => {
  const tab: PanelTab = { id: "stack", title: "Stack", closable: "compact", tabbable: true }
  const key = `${ctx.id}:stack`
  const [focus, request] = createSignal(0)
  const open = () => {
    const session = ctx.sessions.current()
    if (!session) return
    const { client } = repositoryServices(ctx).queries
    void client.prefetchQuery(stackQuery(client, sessionRepository(session), session.server.client))
    ctx.layout.open(key, session)
    request(n => n + 1)
  }
  ctx.add(Style, css)
  ctx.add(Command, (): Command => ({ id: "jj.stack", title: "Open Stack", slash: { name: "stack" }, group: "JJ",
    bind: "mod+alt+j", section: "session", enabled: !!ctx.sessions.current(), run: open }))
  ctx.add(MenuItem, (): MenuItem => ({ menu: "session.panel", title: "Stack", id: "jj.stack", icon: "branch",
    keybind: `${ctx.id}.jj.stack`, opened: !!ctx.sessions.current() && ctx.layout.state(key, ctx.sessions.current()!) !== "closed", run: open }))
  ctx.add(Panel, { id: "stack", region: "side", list: input => input.open.includes(tab.id) ? [tab] : [],
    enter: () => request(n => n + 1),
    render: props => <Show keyed when={props.session}>
      {session => <StackPanel session={session} focus={focus()} />}
    </Show> })
}

function Editor(props: { title: string; initial: string; multiline?: boolean; save(value: string): Promise<void>; close(): void }) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const [value, set] = createSignal(props.initial)
  const action = createAsyncAction({ toast: ctx.toast })
  let field!: HTMLInputElement | HTMLTextAreaElement
  onMount(() => { field.focus(); field.select() })
  const submit = () => void action.run(async () => { await props.save(value().trim()); props.close() })
  return <ui.Dialog title={props.title} footer={<div class="jello-jj-actions">
    <ui.Button onClick={props.close} disabled={action.pending()}>Cancel</ui.Button>
    <ui.Button variant="contrast" busy={action.pending()} onClick={submit}>Save</ui.Button>
  </div>}>
    <form class="jello-stack-form" onSubmit={e => { e.preventDefault(); submit() }}>
      <Show when={props.multiline} fallback={<input ref={el => { field = el }} value={value()} aria-label="Bookmark name" onInput={e => set(e.currentTarget.value)} />}>
        <textarea ref={el => { field = el }} rows={6} aria-label="Description" value={value()} onInput={e => set(e.currentTarget.value)} />
      </Show>
      <Show when={action.error()}><p role="alert">{action.error()}</p></Show>
    </form>
  </ui.Dialog>
}

function Totals(props: { added: number; removed: number }) {
  return <span class="jello-stack-totals"><span>+{props.added}</span> −{props.removed}</span>
}

export function StackPanel(props: { session: MountedSession; focus: number }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const session = props.session
  const repository = sessionRepository(session)
  const { directory } = repository
  const { queries } = repositoryServices(ctx)
  const writes = createJJMutations(queries, repository, session.server.client)
  const options = stackQuery(queries.client, repository, session.server.client)
  const prefs = ctx.stores.jjStack(session)
  const saved = () => prefs.value?.directory === directory ? prefs.value : { directory, selected: "", collapsed: [] }
  let panel!: HTMLElement
  const visible = createViewVisibility(() => panel)
  const [pending, show] = createSignal<Stack>()
  const [failure, fail] = createSignal("")
  const [drag, setDrag] = createSignal<{ name: string; stack: Stack; to?: Change }>()
  let pointer: { id: number; x: number; y: number; name: string; moved: boolean } | undefined
  let listElement!: HTMLDivElement
  const remote = useQuery(() => ({ ...options, enabled: visible() && !pending() && !drag() }), () => queries.client)
  const stack = () => pending() ?? queryData(remote)
  const writer = stackWriter(writes.stack, value => {
    if (value) void queries.client.cancelQueries({ queryKey: options.queryKey })
    else if (pending() && !failure()) queries.client.setQueryData(options.queryKey, pending())
    show(value)
  }, error => {
    if (error) fail(errorMessage(error))
    queries.invalidate(options.queryKey)
  })
  onCleanup(writer.dispose)
  const selected = () => stack()?.changes.find(c => identity(c) === saved().selected) ?? stack()?.changes.find(c => c.current)
  const select = (row: Change) => prefs.set({ ...saved(), selected: identity(row) })
  const toggle = (name: string) => {
    const collapsed = new Set(saved().collapsed)
    if (!collapsed.delete(name)) collapsed.add(name)
    prefs.set({ ...saved(), collapsed: [...collapsed] })
  }
  const operation = (s: Stack, action: StackWrite["action"], row: Change, name?: string, value?: string): StackWrite =>
    ({ action, commitID: row.commitID, expected: signature(s), ...(name ? { name } : {}), ...(value !== undefined ? { value } : {}) })
  const submit = async (s: Stack, op: StackWrite, dialog = false) => {
    const current = ctx.sessions.current()
    if (!panel.isConnected || current?.visit !== session.visit || current.directory !== directory) {
      if (dialog) throw new Error("Session changed. Reopen Stack to edit this Change.")
      return
    }
    fail("")
    try { await writer.submit(s, op) } catch (err) { fail(errorMessage(err)); if (dialog) throw err }
  }
  const edit = (action: "rename" | "create" | "describe", row: Change, name = "") => {
    const s = stack()!
    const multiline = action === "describe"
    const prefix = typeof ctx.options.jjStackPrefix === "string" ? ctx.options.jjStackPrefix : ""
    const initial = multiline ? row.description.trimEnd() : name || slug(row, prefix)
    ctx.dialogs.open(dialog => <Editor title={multiline ? "Describe Change" : name ? "Rename bookmark" : "Start group"}
      initial={initial} multiline={multiline} close={dialog.close}
      save={value => submit(s, operation(s, action, row, action === "create" ? value : name, value), true)} />)
  }
  const confirm = async (row: Change, name?: string) => {
    const s = stack()!
    const list = groups(s)
    const i = list.findIndex(g => g.name === name)
    const title = name ? "Remove bookmark" : "Abandon Change"
    const description = name ? `${list[i].rows.length} Change(s) join ${list[i - 1]?.name || "Local WIP"} (${list[i].rows.length + (list[i - 1]?.rows.length ?? 0)} total). Forget ${name} locally and untrack its remotes. Keep files and history.`
      : `Abandon ${identity(row).slice(0, 8)} and its edits? JJ rebases descendants onto its parent.`
    const op = operation(s, name ? "remove" : "abandon", row, name)
    if (await ctx.dialogs.confirm({ title, description, confirm: title, danger: true })) await submit(s, op)
  }
  const list = createMemo(() => stack() ? groups(stack()!) : [])
  const dragInfo = createMemo(() => {
    const d = drag()
    if (!d?.to) return "Drop on a Change · Esc cancels"
    try {
      const next = preview(d.stack, operation(d.stack, "move", d.to, d.name))
      const before = groups(d.stack)
      const after = groups(next)
      const names = new Set([...before, ...after].map(g => g.name))
      const count = (list: typeof before, name: string) => list.find(g => g.name === name)?.rows.length ?? 0
      return [...names].filter(name => count(before, name) !== count(after, name))
        .map(name => `${name || "Local WIP"}: ${count(before, name)} → ${count(after, name)}`).join(" · ")
    } catch (e) { return errorMessage(e) }
  })
  const movePointer = (event: PointerEvent) => {
    if (!pointer || pointer.id !== event.pointerId) return
    if (!pointer.moved && Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) < 5) return
    pointer.moved = true
    const s = drag()?.stack ?? stack()!
    const bounds = listElement.getBoundingClientRect()
    if (event.clientY < bounds.top + 18) listElement.scrollTop -= 12
    if (event.clientY > bounds.bottom - 18) listElement.scrollTop += 12
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-stack-target]")
    const to = row && listElement.contains(row) ? s.changes.find(c => c.commitID === row.dataset.stackTarget) : undefined
    if (!drag() || drag()?.to !== to) setDrag({ name: pointer.name, stack: s, to })
  }
  const finishDrag = (event: PointerEvent) => {
    if (pointer?.id !== event.pointerId) return
    const d = drag()
    setDrag(undefined)
    pointer.id = -1
    if (event.type === "pointerup" && d?.to) void submit(d.stack, operation(d.stack, "move", d.to, d.name))
  }
  const nudge = (name: string, delta: number) => {
    const s = stack()!
    const to = s.changes[s.changes.findIndex(c => c.bookmarks.includes(name)) + delta]
    if (to) void submit(s, operation(s, "move", to, name))
  }
  const diff = (row: Change) => openRevisionDiff(ctx, session, { directory, ...row })
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape" && pointer) { pointer.id = -1; setDrag(undefined) }
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ctx.dialogs.active() || !panel.contains(document.activeElement)
      || e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable=true]")) return
    const row = selected()
    const s = stack()
    if (!row || !s) return
    if (["ArrowDown", "ArrowUp", "j", "k"].includes(e.key)) {
      const rows = list().filter(g => !saved().collapsed.includes(g.name)).flatMap(g => g.rows)
      const down = e.key === "ArrowDown" || e.key === "j"
      const index = rows.indexOf(row)
      const next = rows[index < 0 ? down ? 0 : rows.length - 1 : index + (down ? 1 : -1)]
      if (next) { select(next); panel.querySelector<HTMLElement>("[aria-current=true]")?.focus() }
    } else if (e.repeat || drag() || pending()) return
    else if (e.key === "d" || e.key === "Enter" && e.target instanceof HTMLElement && e.target.matches(".jello-stack-subject")) diff(row)
    else if (!s.warning && !row.immutable && e.key === "n") void submit(s, operation(s, "insert", row))
    else if (!s.warning && !row.immutable && e.key === "m") edit("describe", row)
    else if (!s.warning && !row.immutable && e.key === "e" && !row.current) void submit(s, operation(s, "edit", row))
    else if (!s.warning && !row.immutable && e.key === "a") void confirm(row)
    else if (!s.warning && !row.immutable && e.key === "b" && !row.bookmarks.length) edit("create", row)
    else return
    e.preventDefault()
  }
  createEffect(() => {
    if (!props.focus || !visible()) return
    const frame = requestAnimationFrame(() => { if (!ctx.dialogs.active() && !panel.contains(document.activeElement)) panel.focus() })
    onCleanup(() => cancelAnimationFrame(frame))
  })
  return <section ref={panel} class="jello-stack" aria-label="Stack" tabindex={0} onKeyDown={key}>
    <header><strong>Stack</strong>
      <small role="status">{pending() ? "Saving…" : remote.isFetching ? "Loading…" : ""}</small>
      <button onClick={() => ctx.layout.open(`${ctx.id}:jj`, session)}>JJ Tree</button>
      <ui.IconButton icon="refresh" label="Refresh Stack" disabled={!!pending() || !!drag()} onClick={() => { fail(""); void remote.refetch({ cancelRefetch: false }) }} />
      <button disabled={!!pending() || !!stack()?.warning || !selected() || selected()?.immutable}
        title="Insert after selection (n)" onClick={() => void submit(stack()!, operation(stack()!, "insert", selected()!))}>+ Change</button>
    </header>
    <Show when={failure() || (remote.error ? errorMessage(remote.error) : "") || stack()?.warning}>
      {message => <p role="alert">{message()}</p>}
    </Show>
    <Show when={drag()}><p role="status" class="jello-stack-preview">{dragInfo()}</p></Show>
    <div class="jello-stack-list" ref={listElement}>
      <Show when={stack()?.changes.length === 0}>
        <p>No Changes above the common ancestor. Start a new Change in JJ Tree.</p>
      </Show>
      <Index each={list()}>{g => {
        const first = () => g().rows[0]
        const disabled = () => !!stack()?.warning || first().immutable
        const collapsed = () => saved().collapsed.includes(g().name)
        return <>
          <div class="jello-stack-group">
            <button aria-expanded={!collapsed()} data-drag-handle={!!g().name && !disabled()}
              onPointerDown={e => {
                if (e.button !== 0 || !e.isPrimary) return
                pointer = undefined
                if (!g().name || disabled()) return
                e.currentTarget.setPointerCapture(e.pointerId)
                pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, name: g().name, moved: false }
              }}
              onPointerMove={movePointer} onPointerUp={finishDrag} onLostPointerCapture={finishDrag}
              onClick={e => { if (!e.detail || !pointer?.moved) toggle(g().name); pointer = undefined }}
              title="Drag or Alt+↑/↓ to move" onKeyDown={e => {
                if (g().name && !disabled() && e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
                  e.preventDefault(); nudge(g().name, e.key === "ArrowUp" ? -1 : 1)
                }
              }}>
              <span aria-hidden="true"><ui.Icon name={collapsed() ? "chevron-right" : "chevron-down"} size="small" /></span>
              <strong>{g().name || "Local WIP"}</strong>
            </button>
            <small>{g().rows.length} · on {g().base}</small><Totals {...g()} />
            <button onClick={() => openRevisionDiff(ctx, session, range(directory, stack()!, g().start, g().start + g().rows.length - 1, g().name || "Local WIP"))}>Diff group</button>
            <Show when={g().name && !disabled()}>
              <div class="jello-stack-more"><button onClick={() => edit("rename", first(), g().name)}>Rename</button>
                <button onClick={() => void confirm(first(), g().name)}>Remove bookmark</button></div>
            </Show>
          </div>
          <Show when={!collapsed()}>
            <Index each={g().rows}>{row => <>
              <div class="jello-stack-row" data-current={row().current} data-stack-target={row().commitID}
                data-drop={drag()?.to === row()} onFocusIn={() => select(row())}>
                <button class="jello-stack-subject" title={`${row().description}\n${row().commitID}`} aria-current={selected() === row()}
                  onClick={() => select(row())} onDblClick={() => diff(row())}>
                  <code>{row().current ? "@" : "○"} {identity(row()).slice(0, 8)}</code>
                  <span>{row().description.split("\n")[0] || "No description"}</span>
                </button>
                <small>{[row().empty && "empty", row().immutable && "locked", row().conflict && "conflict", row().divergent && "divergent",
                  ...row().bookmarkLabels ?? []].filter(Boolean).join(" ")}</small>
                <Totals {...row()} />
                <div class="jello-stack-more">
                  <button onClick={() => diff(row())}>Diff</button>
                  <Show when={!stack()?.warning && !row().immutable}>
                    <button onClick={() => edit("describe", row())}>Describe</button>
                    <button disabled={row().current} onClick={() => void submit(stack()!, operation(stack()!, "edit", row()))}>Edit</button>
                    <Show when={!row().bookmarks.length}><button onClick={() => edit("create", row())}>Start group</button></Show>
                    <button onClick={() => void confirm(row())}>Abandon Change</button>
                  </Show>
                </div>
              </div>
              <Show when={row().current && !row().empty}><RevisionFiles session={session} {...row()} /></Show>
            </>}</Index>
          </Show>
        </>
      }}</Index>
      <Show when={stack()}>{s => <footer>{s().branch} · common ancestor {s().base.slice(0, 8)}</footer>}</Show>
    </div>
  </section>
}
