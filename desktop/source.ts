import ui = require("@rune/ui")
import type { HoverResult, PeekResult, SourceDocument, SymbolPosition } from "../src/features/intelligence/rpc"
import { navigationQueries, type FileQuery } from "../src/features/intelligence/queries"
import { button, feedback, hint, message, type Host } from "./host"
import { small, tool } from "./controls"
import { sourceLine } from "./source-line"
import { bloodMarks } from "../src/features/jj/diff/blood"

type Results = PeekResult & { title: string }
type Page = { s: Session; path: string; line: number; results?: Results; index?: number }

export function setupSource(h: Host) {
  const { Dialog, Toast, Workspace, System, Sessions, Layout } = h.ctx.services
  const changed = h.ctx.CreateSignal()
  const history: Page[] = []
  let cursor = -1
  let selection: SymbolPosition | undefined
  let pending = false
  let info = ""
  let request = 0
  const call = <T>(s: Session, method: string, input = {}) =>
    h.rpc<T>(s, "jello.jj.intelligence", method, { ...input, directory: s.directory })
  h.ctx.AddCommand({ id: "jj-lsp-restart", title: "Restart TypeScript language server", requiresSession: true,
    run() {
      const s = Sessions.Routed()
      if (s) return h.act(s, "Restarting TypeScript…", async () => {
        await call(s, "restart")
        Toast.Success("TypeScript language server restarted")
      }, "source:")
    } })
  function select(symbol?: SymbolPosition) {
    request++
    pending = false
    selection = symbol
    info = ""
    changed.Fire()
  }
  function navigate(page: Page) {
    history.splice(cursor + 1, history.length, page)
    if (history.length > 50) history.shift()
    cursor = history.length - 1
    select()
  }
  function travel(step: number) {
    if (!history[cursor + step]) return
    cursor += step
    select()
  }
  function visit(s: Session, results: Results, index: number) {
    const dest = results.locations[index]
    if (dest && h.current(s)) navigate({ s, path: dest.path, line: dest.line + 1, results, index })
  }
  async function inspect(kind: FileQuery) {
    const page = history[cursor]
    if (!selection || !page || !h.current(page.s) || pending) return
    const { path, line, character, expectedLine, text } = selection
    const input = { path, line, character, expectedLine }
    const id = ++request
    const active = () => request === id && h.current(page.s) && Dialog.IsOpen("source")
    pending = true
    info = ""
    changed.Fire()
    try {
      if (kind === "hover") {
        const result = await call<HoverResult>(page.s, "hover", input)
        if (active()) info = result.text || "No hover information available."
      } else {
        const result = await call<PeekResult>(page.s, "lookup", { ...input, kind })
        if (!active()) return
        if (!result.locations.length) info = "No results found."
        else visit(page.s, { ...result, title: `${navigationQueries.find(q => q.kind === kind)?.label}: ${text}` }, 0)
      }
    } catch (e) {
      if (active()) info = message(e)
    } finally {
      if (request === id) { pending = false; changed.Fire() }
    }
  }
  function open(s: Session, path: string, line: number, definition?: SymbolPosition) {
    if (!h.current(s)) return
    history.length = 0
    cursor = -1
    navigate({ s, path, line })
    Dialog.Open("source")
    task.defer(() => Layout.Focus("jello-source"))
    if (definition) { select(definition); return inspect("definition") }
  }
  h.ctx.AddDialog({ id: "source", size: "x-large", onDismiss: () => select(), render(view) {
    const version = changed.Version()
    const page = history[cursor]
    if (!page || !h.current(page.s)) return hint("Return to the original session.")
    const { s, path, line, results } = page
    const workspacePath = Workspace.Relative(path, s.directory)
    const relative = (file: string) => file.startsWith(s.directory + "/") ? file.slice(s.directory.length + 1) : file
    const q = h.read(s, "source:" + path, async () => {
      const doc = await call<SourceDocument>(s, "document", { path })
      return { lines: doc.text.split(/\r?\n/), queryable: doc.queryable }
    }, 0)
    const data = q.data
    const blood = data && /\.blood$/i.test(path) ? bloodMarks(data.lines.join("\n")) : undefined
    const dark = view.dark
    const wrap = h.prefs.Get().wrap
    const target = selection
    const disabled = !target || !data?.queryable || pending || q.pending || !!q.error
    const key = JSON.stringify([version, q.version, q.pending, q.error, dark, wrap])
    const toolbar = (children: (UiNode | false | undefined)[]) => ui.frame({ direction: "row", w: "full", px: 8,
      py: 4, align: "center", gap: 6, wrap: true, border: "border-weak", borderSides: [0, 0, 1, 0] }, children)
    return view.Memo("source", key, () => ui.frame({ key: "jello-source", h: "full", w: "full", clip: true,
      focusable: true, border: "text-interactive", borderSides: [2, 0, 0, 0],
      keys: ["alt+ArrowLeft", "alt+ArrowRight", "F12", "shift+F12", "shift+k"],
      onKey: e => {
        if (e.keyName?.endsWith("Left")) return travel(-1)
        if (e.keyName?.endsWith("Right")) return travel(1)
        if (!disabled) return inspect(e.keyName?.endsWith("F12") ? e.shift ? "references" : "definition" : "hover")
      } }, [
      toolbar([
        ui.text(results?.title ?? `File: ${relative(path)} · working copy`, { size: 12, weight: "semibold", truncate: true, grow: 1 }),
        tool("close", "Close peek (Escape)", () => Dialog.Close()),
      ]),
      toolbar([
        tool("arrow-left", "Back (Alt+Left)", () => travel(-1), cursor === 0),
        tool("arrow-right", "Forward (Alt+Right)", () => travel(1), cursor === history.length - 1),
        ui.text(`${relative(path)}:${line}`, { size: 12, grow: 1, truncate: true, help: path }),
        tool("copy", "Copy path", () => System.CopyText(path)),
        tool("text-wrap", "Wrap lines", () => h.prefs.Set({ ...h.prefs.Get(), wrap: !wrap }), false, wrap),
        tool("refresh", "Refresh source file", () => { select(); q.refresh() }, q.pending),
        tool("open-file", "Open file", () => {
          if (!workspacePath || !h.current(s)) return
          Dialog.Close()
          Workspace.OpenFile(s.id, workspacePath, { startLine: line, endLine: line })
        }, !workspacePath),
      ]),
      data?.queryable && toolbar([
        ...navigationQueries.map(query => button(query.label, () => inspect(query.kind), disabled)),
        button("Hover", () => inspect("hover"), disabled),
        small(pending ? "Looking up symbol…" : target?.text ?? "Select a symbol to query"),
      ]),
      feedback(q, "Loading source…"),
      !!info && ui.row({ w: "full", pad: 8, gap: 6, fill: "surface-1" }, [
        ui.col({ maxH: 150, grow: 1, scrollY: true }, [ui.text(info, { size: 12, mono: true, wrap: true, selectable: true })]),
        tool("close", "Dismiss symbol information", () => { info = ""; changed.Fire() }),
      ]),
      ui.row({ w: "full", grow: 1, minH: 0 }, [
        results && (results.locations.length > 1 || results.truncated) && ui.frame({ w: 240, h: "full",
          border: "border-weak", borderSides: [0, 1, 0, 0] }, [
          ui.text(`${results.title} (${results.locations.length}${results.truncated ? "+" : ""})`, { size: 11, weight: "semibold", pad: 8 }),
          ui.virtualList({ count: results.locations.length, version, estimatedRowHeight: 30, grow: 1, w: "full",
            scrollToIndex: page.index, renderRow: i => {
              const loc = results.locations[i]
              return ui.row({ w: "full", pad: 8, align: "center", gap: 4, selected: i === page.index, hover: "surface-hover",
                help: loc.path, onPress: () => visit(s, results, i) }, [
                ui.text(relative(loc.path), { size: 12, truncate: true, grow: 1 }), small(`:${loc.line + 1}:${loc.character + 1}`),
              ])
            } }),
        ]),
        data && ui.virtualList({ key: `source:${path}`, version: key, grow: 1, minW: 0, h: "full",
          count: data.lines.length, estimatedRowHeight: 20, scrollToIndex: Math.min(line, data.lines.length) - 1,
          renderRow: i => {
            const active = target ? target.line === i : line === i + 1
            return ui.row({ minH: 20, w: "full", gap: 12, px: 12, fill: active ? "surface-selected" : undefined }, [
              ui.text(String(i + 1).padStart(String(data.lines.length).length), {
                mono: true, size: 12, lineHeight: 20, color: active ? "text-interactive" : "text-weak" }),
              sourceLine(path, i, data.lines[i], { wrap, dark, marks: blood?.[i],
                selected: target?.line === i ? target.character : undefined,
                choose: data.queryable ? (symbol, jump) => {
                  select(symbol)
                  Layout.Focus("jello-source")
                  if (jump) void inspect("definition")
                } : undefined }),
            ])
          } }),
      ]),
    ]))
  } })
  return open
}
