import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { useQuery } from "@tanstack/solid-query"
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js"
import { errorMessage } from "../../../shared/errors"
import { repositoryServices } from "../../../shared/gui/repository"
import { stackQuery } from "../queries"
import { openRevisionDiff } from "../diff/navigation"
import { parseDiffTabID, rangeTitle, type DiffTarget } from "../diff/tab"
import { groups, identity, range, type Stack } from "./model"

export function RangePicker(props: { session: MountedSession; tabID: string }) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const { client } = repositoryServices(ctx).queries
  const target = createMemo(() => parseDiffTabID(props.tabID)!)
  const [open, setOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal(0)
  const [cursor, setCursor] = createSignal(0)
  const [frozen, freeze] = createSignal<Stack>()
  let root!: HTMLDivElement
  let trigger!: HTMLButtonElement
  let dragging = false
  let interacting = false
  const options = createMemo(() => stackQuery(client, { server: props.session.server.id, directory: target().directory },
    props.session.server.client))
  const query = useQuery(() => ({ ...options(), enabled: open(), refetchInterval: false, refetchOnWindowFocus: false }), () => client)
  function close(restore = true) {
    dragging = interacting = false
    setOpen(false)
    freeze(undefined)
    if (restore) trigger.focus()
  }
  createEffect(on([() => props.tabID, () => props.session.id, () => props.session.server.id, () => props.session.directory], () => close(false)))
  const focus = (i: number) => root.querySelector<HTMLElement>(`[data-range="${i}"]`)?.focus()
  createEffect(() => {
    // Show the cache immediately. Accept a fresh snapshot until the user
    // starts selecting; a reconciled Solid store could otherwise move rows.
    if (!open() || !query.dataUpdatedAt || interacting) return
    const stack = client.getQueryData<Stack>(options().queryKey)
    if (!stack || stack === frozen()) return
    freeze(stack)
    const index = stack.changes.findIndex(c => c.changeID === target().changeID || c.commitID === target().commitID)
    setAnchor(Math.max(0, index))
    const bottom = target().againstMain ? stack.changes.length - 1 : stack.changes.findIndex(c => identity(c) === target().startID)
    setCursor(Math.max(0, index, bottom))
  })
  createEffect(on(frozen, value => {
    if (!value) return
    const frame = requestAnimationFrame(() => focus(cursor()))
    onCleanup(() => cancelAnimationFrame(frame))
  }))
  createEffect(() => {
    if (!open()) return
    const outside = (e: PointerEvent) => { if (!e.composedPath().includes(root)) close(false) }
    const cancel = () => { dragging = false }
    window.addEventListener("pointerdown", outside)
    window.addEventListener("pointerup", cancel)
    window.addEventListener("pointercancel", cancel)
    onCleanup(() => {
      window.removeEventListener("pointerdown", outside)
      window.removeEventListener("pointerup", cancel)
      window.removeEventListener("pointercancel", cancel)
    })
  })
  const choose = (selection: DiffTarget) => {
    close()
    openRevisionDiff(ctx, props.session, selection)
  }
  const apply = (i: number) => choose(range(target().directory, frozen()!, anchor(), i))
  const key = (e: KeyboardEvent) => {
    if (!open()) return
    e.stopPropagation()
    const count = frozen()?.changes.length
    if (e.key === "Escape") { e.preventDefault(); close() }
    else if (count && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault()
      interacting = true
      const i = Math.max(0, Math.min(count - 1, cursor() + (e.key === "ArrowUp" ? -1 : 1)))
      if (!e.shiftKey) setAnchor(i)
      setCursor(i)
      focus(i)
    }
  }
  return <div ref={root} class="jello-range" onKeyDown={key}
    onFocusOut={e => { if (e.relatedTarget instanceof Node && !root.contains(e.relatedTarget)) close(false) }}>
    <button ref={trigger} aria-label={`Select range: ${rangeTitle(target())}`} aria-expanded={open()}
      onClick={() => open() ? close() : setOpen(true)}>
      {rangeTitle(target())} <span aria-hidden="true"><ui.Icon name="chevron-down" size="small" /></span>
    </button>
    <Show when={open()}>
      <div class="jello-range-popup" role="group" aria-label="Review a range">
        <Show when={query.error}><p role="alert">{errorMessage(query.error)}
          <button onClick={() => { interacting = false; void query.refetch({ cancelRefetch: false }) }}>Retry</button>
        </p></Show>
        <Show when={frozen() && query.isFetching}><small role="status">Refreshing Stack…</small></Show>
        <Show when={frozen()} fallback={<Show when={query.isFetching}>Loading Stack…</Show>}>{s => <>
          <Show when={s().warning}><small>{s().warning}</small></Show>
          <button disabled={!s().changes.length} onClick={() => choose({ ...range(target().directory, s(), 0, 0), againstMain: true })}>Full Stack · {s().branch}</button>
          <For each={groups(s())}>{group => <>
            <button class="jello-range-divider" onClick={() => choose(range(target().directory, s(), group.start,
              group.start + group.rows.length - 1, group.name || "Local WIP"))}>{group.name || "Local WIP"} · {group.rows.length}</button>
            <For each={group.rows}>{(row, j) => {
              const i = group.start + j()
              return <button data-range={i} aria-pressed={i >= Math.min(anchor(), cursor()) && i <= Math.max(anchor(), cursor())}
                onPointerDown={e => {
                  if (e.button !== 0) return
                  dragging = interacting = true
                  if (!e.shiftKey) setAnchor(i)
                  setCursor(i)
                }}
                onPointerEnter={() => { if (dragging) setCursor(i) }}
                onPointerUp={() => { if (dragging) apply(i) }}
                onClick={e => { if (!e.detail) { if (cursor() !== i && !e.shiftKey) setAnchor(i); apply(i) } }}>
                <code>{row.current ? "@" : "○"} {identity(row).slice(0, 8)}</code> {row.description.split("\n")[0] || "No description"}
              </button>
            }}</For>
          </>}</For>
        </>}</Show>
        <button onClick={() => { close(); ctx.layout.open(`${ctx.id}:jj`, props.session) }}>Open JJ Tree</button>
      </div>
    </Show>
  </div>
}
