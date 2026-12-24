import { linkedSession } from "../src/features/artifacts/session"
import ui = require("@rune/ui")
import { languages, parseCard, type Excerpt, type Patch, type Quote } from "../src/features/artifacts/model"
import { button, feedback, hint, message, scope, type Host } from "./host"
import { small, tool, totals } from "./controls"
import type { HoverResult, SymbolPosition } from "../src/features/intelligence/rpc"
import { sourceLine } from "./source-line"
import { sideSource } from "./transport"
import type { setupDiff } from "./diff"
import { DiffView } from "./diff/view"
import type { PatchSource } from "../src/features/jj/diff/syntax"
import { bloodMarks } from "../src/features/jj/diff/blood"

type Child = UiNode | false | null | undefined
const container = (children: Child[]) => ui.col({ w: "full", my: 6, radius: 8, border: "border-weak",
  fill: "bg-base", clip: true }, children)
const toolbar = (children: Child[]) => ui.frame({ direction: "row", align: "center", w: "full", px: 10, py: 6,
  gap: 5, wrap: true, fill: "surface-1", border: "border-weak", borderSides: [0, 0, 1, 0] }, children)

export function setupCards(h: Host, review: ReturnType<typeof setupDiff>) {
  const { Sessions, System, Workspace, Toast } = h.ctx.services
  const expanded = new Set<string>()
  const changed = h.ctx.CreateSignal()
  let hovered: { key: string; symbol: SymbolPosition } | undefined
  async function openFile(s: Session, path: string, start = 1, end = start) {
    if (!h.current(s)) return
    const toast = Toast.Show({ title: "Opening working file…", variant: "loading", persistent: true })
    try {
      const checked = await h.rpc<Excerpt>(s, "jello.artifacts", "quote", { sessionID: s.id, path, start, end })
      if (!h.current(s)) return
      if (checked.end < end) throw new Error("This range no longer exists in the working file.")
      Workspace.OpenFile(s.id, path, { startLine: start, endLine: end })
    } catch (e) {
      if (h.current(s)) Toast.Error("Cannot open file", message(e))
    } finally { toast.Dismiss() }
  }
  function toggle(key: string) {
    if (!expanded.delete(key)) expanded.add(key)
    changed.Fire()
  }
  function title(path: string, key: string, start?: number, end?: number) {
    return ui.row({ align: "center", minW: 70, grow: 1, gap: 4, py: 3, radius: 4, hover: "surface-hover",
      help: path, onPress: () => toggle(key) }, [
      ui.icon(expanded.has(key) ? "chevron-right" : "chevron-down", { size: 14 }),
      ui.text(path.split("/").pop()!, { size: 12, weight: "semibold", shrink: true, truncate: true }),
      start && small(`:${start}${end && end !== start ? `–${end}` : ""}`),
    ])
  }
  function quote(s: Session, q: Quote) {
    const input = { sessionID: s.id, path: q.path, start: q.start, end: q.end }
    const key = scope(s) + "quote:" + JSON.stringify(input)
    const read = !expanded.has(key) ? h.read<Excerpt>(s, "quote:" + JSON.stringify(input),
      () => h.rpc(s, "jello.artifacts", "quote", input), 0) : undefined
    const data = read?.data
    const wrap = h.prefs.Get().wrap
    const dark = h.ctx.services.Theme.IsDark()
    const symbol = hovered?.key === key ? hovered.symbol : undefined
    const blood = data && /\.blood$/i.test(q.path) ? bloodMarks(data.text) : undefined
    const hover = symbol && data ? h.read<HoverResult>(s, `source:hover:${key}:${symbol.line}:${symbol.character}`, () =>
      h.rpc(s, "jello.jj.intelligence", "hover", { directory: s.directory, path: q.path,
        line: symbol.line, character: symbol.character, expectedLine: symbol.expectedLine }), 0) : undefined
    const dismiss = () => { hovered = undefined; changed.Fire() }
    return container([
      toolbar([title(q.path, key, q.start, q.end),
        read && tool("text-wrap", "Wrap lines", () => h.prefs.Set({ ...h.prefs.Get(), wrap: !wrap }), false, wrap),
        read && tool("refresh", "Refresh preview", () => { if (symbol) dismiss(); read.refresh() }, read.pending),
        data && tool("copy", "Copy source", () => System.CopyText(data.text)),
        data && tool("code", "Peek source", () => review.source(s, q.path, q.start)),
        data && tool("open-file", "Open working file", () => openFile(s, q.path, q.start, q.end))]),
      read && feedback(read, "Loading source…"),
      data && data.end < q.end && hint(`File ends at line ${data.end}.`, "status-warning"),
      data && ui.col({ w: "full", maxH: 440, py: 6, scrollY: true, scrollX: !wrap }, data.text.split(/\r?\n/).map((line, i) => {
        const n = data.start + i
        const highlight = q.highlights.some(([a, b]) => n >= a && n <= b)
        return ui.frame({ direction: "row", w: "full", gap: 12, pr: 12, pl: highlight ? 8 : 10,
          border: "text-interactive", borderSides: [0, 0, 0, highlight ? 2 : 0], fill: highlight ? "surface-selected" : undefined }, [
          ui.text(String(n).padStart(String(data.end).length), { lineHeight: 20, size: 12, mono: true,
            color: highlight ? "text-interactive" : "text-weak" }),
          sourceLine(q.path, n - 1, line, { wrap, dark, selected: symbol?.line === n - 1 ? symbol.character : undefined,
            marks: blood?.[i],
            choose: /\.[cm]?[jt]sx?$/i.test(q.path) ? (position, jump) => {
              if (jump) return review.source(s, q.path, n, position)
              hovered = { key, symbol: position }
              h.invalidate(s, `source:hover:${key}:${position.line}:${position.character}`)
              changed.Fire()
            } : undefined }),
        ])
      })),
      hover && symbol && ui.col({ w: "full", px: 10, py: 6, gap: 4, fill: "surface-1" }, [
        ui.row({ w: "full", align: "center", gap: 6 }, [
          ui.text(symbol.text, { weight: "semibold", size: 12, grow: 1, truncate: true }),
          button("Peek definition", () => review.source(s, q.path, symbol.line + 1, symbol)),
          tool("close", "Dismiss symbol information", dismiss),
        ]),
        feedback(hover, "Looking up symbol…"),
        hover.data && ui.col({ w: "full", maxH: 120, scrollY: true }, [
          ui.text(hover.data.text || "No hover information available.", { size: 12, mono: true, wrap: true, selectable: true }),
        ]),
      ]),
    ])
  }
  h.ctx.AddCodeBlock({ id: "references", languages: [...languages], render(_view, props) {
    if (props.streaming) return
    const s = Sessions.Routed()
    if (!s || (props.sessionId && s.id !== props.sessionId)) return
    const card = parseCard(props.language, props.code)
    if (!card) return
    changed.Version()
    if (card.type === "quote") return quote(s, card)
    if (card.type === "session") {
      const q = h.read(s, "link:" + card.sessionId, () =>
        linkedSession(sideSource(h, s).client, s.id, card.sessionId, task.signal), 30)
      const dest = q.data
      if (q.error || !dest) return feedback(q, "Finding session…")
      const status = dest.time.archived ? "Archived" : Sessions.Get(dest.id, s.serverId)?.busy ? "Running" : dest.outcome ?? "Idle"
      return container([ui.row({ w: "full", align: "center", gap: 5, py: 8, px: 10, fill: "surface-1", hover: "surface-hover",
        help: dest.location.directory, onPress: () => h.visit(s, dest.id) }, [
        ui.icon("speech-bubble", { size: 14 }),
        ui.text(dest.title || "Untitled session", { size: 12, weight: "semibold", grow: 1, truncate: true }),
        card.title && card.title !== dest.title ? hint(card.title) : null,
        small(`${status} · ${dest.location.directory.split("/").pop()}`), ui.icon("arrow-up-right", { size: 14 }),
      ])])
    }
    if (card.type === "stack") {
      const keys = card.frames.map((f, i) => JSON.stringify([scope(s), card.title, f.path, f.line, f.symbol, i]))
      const available = keys.filter((_, i) => card.frames[i].path)
      const all = available.every(key => expanded.has(key))
      return container([
        toolbar([ui.text(card.title || "Call chain", { size: 12, weight: "semibold", grow: 1 }),
          !!available.length && button(all ? "Collapse all" : "Expand all", () => {
            for (const key of available) if (all) expanded.delete(key); else expanded.add(key)
            changed.Fire()
          }),
          tool("copy", "Copy call chain", () => System.CopyText(card.frames.map(f =>
            `${"  ".repeat(f.depth)}${f.symbol}${f.tag ? ` [${f.tag}]` : ""}${f.path ? ` · ${f.path}:${f.line}` : ""}${f.note ? " — " + f.note : ""}`).join("\n")))]),
        ui.col({ w: "full", pl: 20, pr: 10, py: 8 }, card.frames.map((f, i) => {
          const key = keys[i]
          return ui.frame({ w: "full", pl: 10 + f.depth * 14, py: 4, gap: 3, border: "border-weak", borderSides: [0, 0, 0, 1] }, [
            ui.box({ pin: { top: 12, left: -3 }, w: 5, h: 5, radius: 3, fill: "text-weak" }),
            ui.row({ w: "full", align: "center", gap: 5, wrap: true }, [
              ui.row({ align: "center", gap: 4, onPress: f.path ? () => toggle(key) : undefined }, [
                !!f.path && ui.icon(expanded.has(key) ? "chevron-down" : "chevron-right", { size: 14 }),
                ui.text(f.symbol, { size: 12, weight: "semibold", mono: true }),
              ]),
              !!f.path && ui.row({ onPress: () => review.source(s, f.path!, f.line!) }, [small(`${f.path}:${f.line}`)]),
              !!f.tag && small(f.tag),
            ]),
            !!f.note && hint(f.note),
            expanded.has(key) && f.path && quote(s, { type: "quote", path: f.path, start: Math.max(1, f.line! - 3),
              end: Math.min(1_000_000, f.line! + 4), highlights: [[f.line!, f.line!]] }),
          ])
        })),
      ])
    }
    const { path, start, end, head, base, scope: kind } = card
    const input = { path, start, end, head, base, scope: kind, sessionID: s.id }
    const key = scope(s) + "patch:" + JSON.stringify(input)
    if (expanded.has(key)) return container([toolbar([title(path, key, start, end)])])
    const q = h.read(s, "patch:" + JSON.stringify(input), async () => {
      const patch = await h.rpc<Patch & PatchSource>(s, "jello.artifacts", "diff", input)
      return { ...patch, doc: await DiffView.load(h.ctx, patch) }
    }, 0)
    const data = q.data
    const split = h.prefs.Get().split
    return container([
      toolbar([title(path, key, start, end), data?.doc && totals(data.doc.counts),
        data && button(split ? "Unified" : "Split", () => h.prefs.Set({ ...h.prefs.Get(), split: !split })),
        tool("refresh", "Refresh preview", () => q.refresh(), q.pending),
        data && tool("copy", "Copy patch", () => System.CopyText(data.patch), !data.patch),
        data && tool("open-file", "Open working file", () => openFile(s, path, start, end)),
      ]),
      data && ui.row({ align: "center", w: "full", justify: "between", px: 12, py: 6 }, [
        small(`${base ? "Range" : kind === "pr" ? "Branch" : "Change"} · ${data.baseCommitID ? data.baseCommitID.slice(0, 8) + " → " : ""}${data.commitID.slice(0, 8)}`),
        button("Open JJ Diff", () => review.open(s, { directory: s.directory, file: path,
          ...(/^[k-z]/.test(data.head) ? { changeID: data.head } : { commitID: data.head }),
          ...(base ? { baseID: base } : { againstMain: kind === "pr" }) }))]),
      feedback(q, "Loading comparison…"),
      !!data?.note && hint(data.note),
      data?.doc?.render({ file: data.doc.files.find(f => f.path === path) ?? data.doc.files[0],
        split, height: 320, revealLine: card.highlights[0]?.[0] ?? start }),
    ])
  } })
}
