import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { getFiletypeFromFileName, getSharedHighlighter, hasResolvedThemes, registerCustomCSSVariableTheme, type ThemedToken } from "@pierre/diffs"
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { errorMessage } from "../../shared/errors"
import { bloodSourceTokens } from "./source-syntax"
import { createLanguageClient } from "../intelligence/client"
import { CodePeekPanel } from "../intelligence/peek-panel"
import { Intelligence, type HoverResult, type PeekResult, type SymbolPosition } from "../intelligence/rpc"
import sourceCSS from "./source.css?inline"

export { sourceCSS }

const theme = "jello-artifact-source"
let registered = false
type Query = { kind: "hover" | "definition"; position: SymbolPosition; trigger: HTMLElement }
type Result = HoverResult | PeekResult | { error: string }

export function SourcePreview(props: {
  session: MountedSession
  path: string
  start: number
  text: string
  highlights: readonly [number, number][]
  wrap: boolean
}) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const client = createLanguageClient(() => props.session)
  // Excerpts are joined rows, so even an empty final row has a line number.
  const lines = createMemo(() => props.text.split(/\r?\n/))
  const queryable = () => /\.[cm]?[jt]sx?$/i.test(props.path)
  const [syntax, setSyntax] = createSignal<ThemedToken[][]>()
  const [query, setQuery] = createSignal<Query>()
  const [result, setResult] = createSignal<Result>()

  createEffect(() => {
    const path = props.path
    const text = props.text
    setSyntax(undefined)
    if (/\.blood$/i.test(path)) { setSyntax(bloodSourceTokens(text)); return }
    const lang = getFiletypeFromFileName(path)
    if (lang === "text") { setSyntax([]); return }
    if (!registered) {
      if (!hasResolvedThemes([theme])) registerCustomCSSVariableTheme(theme, {})
      registered = true
    }
    let stale = false
    onCleanup(() => { stale = true })
    void getSharedHighlighter({ langs: [lang], themes: [theme] }).then(highlighter => {
      if (!stale) setSyntax(highlighter.codeToTokens(text, { lang, theme, tokenizeMaxLineLength: 10_000 }).tokens)
    }).catch(() => {
      // Plain text still supports symbol actions if a grammar is unavailable.
      if (!stale) setSyntax([])
    })
  })

  createEffect(on([() => props.session, () => props.path, () => props.start, lines], () => setQuery(undefined)))
  createEffect(on(query, current => {
    setResult(undefined)
    if (!current) return
    const { trigger, position, kind } = current
    const controller = new AbortController()
    const { signal } = controller
    trigger.setAttribute("data-selected", "")
    onCleanup(() => {
      controller.abort()
      trigger.removeAttribute("data-selected")
    })
    const { server, directory } = props.session
    onCleanup(server.client.rpc(Intelligence).events.on("restarted", event => {
      const data = event.data as { directory: string; root: string }
      if (data.directory === directory || data.root === directory) setQuery(undefined)
    }))
    const request = kind === "hover" ? client.hover(position, signal) : client.lookup(position, kind, signal)
    void request.then(
      value => { if (!signal.aborted) setResult(value) },
      cause => { if (!signal.aborted) setResult({ error: errorMessage(cause) }) },
    )
  }))

  const close = () => {
    const trigger = query()?.trigger
    setQuery(undefined)
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  const inspect = (trigger: HTMLElement, kind: Query["kind"]) => {
    const number = Number(trigger.closest<HTMLElement>("[data-line]")?.dataset.line)
    const expectedLine = lines()[number - props.start]
    const character = Number(trigger.dataset.char)
    const text = trigger.textContent
    if (!text || expectedLine?.slice(character, character + text.length) !== text) return
    setQuery({ trigger, kind, position: { path: props.path, line: number - 1, character, text, expectedLine } })
  }

  // Keep a single tab stop across the excerpt. Moving between symbols doesn't
  // launch language queries, which can start a remote TypeScript project.
  const keydown = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
    const target = event.target
    if (event.key === "Escape" && query()) close()
    else if (!(target instanceof HTMLElement) || !target.hasAttribute("data-char")) return
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const words = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-char]"))
      words[words.indexOf(target) + (event.key === "ArrowLeft" ? -1 : 1)]?.focus()
    } else if (event.key === "F12" || event.key === "Enter" || event.key === " " || (event.shiftKey && event.key === "K")) {
      if (!event.repeat) inspect(target, event.key === "F12" ? "definition" : "hover")
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  const rows = createMemo(() => {
    const tokens = syntax()
    const interactive = queryable()
    let first = true
    return lines().map((line, index) => {
      const number = props.start + index
      // A single Pierre run can include several identifiers and punctuation.
      // Use UTF-16 string lengths, just like LSP, independent of visual wrapping.
      let offset = 0
      const runs = tokens?.[index]
      const safe = runs?.map(run => run.content).join("") === line ? runs : [{ content: line, color: undefined }]
      const content = !tokens ? line : safe.map(run => {
        if (!interactive) return <span style={{ color: run.color }}>{run.content}</span>
        const parts = run.content.split(/([$\p{ID_Start}_][$\p{ID_Continue}\u200c\u200d]*)/gu).map((text, part) => {
          const start = offset
          offset += text.length
          if (part % 2 === 0) return text
          const tab = first ? 0 : -1
          first = false
          return <span role="button" tabindex={tab} data-char={start} aria-keyshortcuts="Shift+K F12">{text}</span>
        })
        return <span style={{ color: run.color }}>{parts}</span>
      })
      return <div class="jello-source-row" data-line={number}
        data-highlight={props.highlights.some(([from, to]) => from <= number && number <= to) || undefined}>
        <span class="jello-source-number" aria-hidden="true">{number}</span>
        <span class="jello-source-text">{content}</span>
      </div>
    })
  })

  return <div class="jello-artifact-source" onKeyDown={keydown} style={{ "--jello-source-font": ctx.appearance.font("mono") }}>
    <div class="jello-source-scroll" role="region" aria-label={`Source excerpt: ${props.path}`}
      aria-description={queryable() ? "Left and right move between symbols. Enter shows hover information. F12 peeks the definition." : undefined}
      onFocusIn={event => {
        if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-char")) return
        const previous = event.currentTarget.querySelector<HTMLElement>('[data-char][tabindex="0"]')
        if (previous) previous.tabIndex = -1
        event.target.tabIndex = 0
      }}
      onClick={event => {
        if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-char") || window.getSelection()?.isCollapsed === false) return
        event.stopPropagation()
        inspect(event.target, event.metaKey || event.ctrlKey ? "definition" : "hover")
      }}>
      <div class="jello-source-lines" data-wrap={props.wrap} style={{ "--jello-source-digits": `${String(props.start + lines().length - 1).length}ch` }}>
        {rows()}
      </div>
    </div>
    <Show when={query()}>{current => <Show when={current().kind === "definition"} fallback={<div class="jello-source-peek">
      <div class="jello-source-actions">
        <strong>{current().position.text}</strong>
        <button type="button" onClick={() => setQuery({ ...current(), kind: "definition" })}>Peek definition</button>
        <ui.IconButton icon="close" label="Dismiss symbol information (Escape)" onClick={close} />
      </div>
      <div class="jello-source-result" role="status">
        <Show keyed when={result()} fallback="Looking up symbol…">{value => {
          if ("error" in value) return <span role="alert">{value.error}</span>
          if ("text" in value) return value.text || "No hover information available."
        }}</Show>
      </div>
    </div>}>
      <Show when={ctx.screen.current()}>{screen => <CodePeekPanel directory={props.session.directory} screen={screen()}
        theme={`jello-jj-${ctx.appearance.mode()}`} peek={{
          client, opened: () => true, close, kind: () => "definition", target: () => current().position,
          loading: () => !result(), error: () => { const value = result(); return value && "error" in value ? value.error : "" },
          result: () => { const value = result(); return value && "locations" in value ? value : undefined },
          open: () => { setQuery({ ...current() }) },
          keydown: event => { if (event.key === "Escape") close() },
        }} />}</Show>
    </Show>}</Show>
  </div>
}
