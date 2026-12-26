import ui = require("@rune/ui")
import { matchingBookmarks } from "../src/features/jj/tree/bookmark-completion"
import { squashDescription, type SquashDetails } from "../src/features/jj/tree/squash-model"
import type { TreeCommit } from "../src/features/jj/tree/model"
import { button, feedback, hint, type Host, type Location } from "./host"
import { finishLogDialog } from "./log/dialog"

export function setupChangeDialogs(h: Host) {
  const { ctx } = h
  const { Dialog } = ctx.services
  const input = ctx.CreateEditor()
  const changed = ctx.CreateSignal()
  let target: { s: Location; row: TreeCommit } | undefined
  let cursor = -1
  let parentID = ""
  const bookmarks = (s: Location) => h.read<string[]>(s, "jj:bookmarks", () => h.jj(s, "bookmarks"), 0)
  input.Changed.Connect(() => { cursor = -1; changed.Fire() })
  input.KeyPressed.Connect(key => {
    if (!target || !Dialog.IsOpen("bookmark")) return
    const query = input.Text().trim()
    const names = matchingBookmarks(bookmarks(target.s).data ?? [], query).slice(0, 50)
    if (!names.length) return
    if (key === "Tab") {
      if (cursor >= 0 || query) input.SetText(names[Math.max(0, cursor)])
      return
    }
    const direction = key === "ArrowDown" ? 1 : -1
    const from = cursor < 0 && query ? 0 : cursor
    cursor = from < 0 ? direction > 0 ? 0 : names.length - 1 : (from + direction + names.length) % names.length
    changed.Fire()
  })
  const cancel = (busy: boolean) => button("Cancel", () => finishLogDialog(h, target?.s), busy)
  const onDismiss = () => finishLogDialog(h, target?.s, true)
  ctx.AddDialog({ id: "bookmark", size: "medium", onDismiss, render() {
    changed.Version()
    const current = target
    if (!current || !h.current(current.s)) return
    const { s, row } = current
    const q = bookmarks(s)
    const name = input.Text().trim()
    const matches = matchingBookmarks(q.data ?? [], name)
    const create = !!name && !matches.length
    const options = create ? [name] : matches.slice(0, 50)
    const index = options[cursor] ? cursor : name ? 0 : -1
    const chosen = options[index]
    const busy = !!h.working(s)
    const disabled = !chosen || busy || q.pending || !!q.error
    const save = async () => {
      if (disabled || current !== target || !Dialog.IsOpen("bookmark")) return
      const done = await h.act(s, "Setting bookmark…", async () => {
        await h.jj(s, "setBookmark", { commitID: row.commitID, name: chosen })
      })
      if (done && target === current && Dialog.IsOpen("bookmark")) finishLogDialog(h, s)
    }
    return ui.col({ w: "full", pad: 18, gap: 10 }, [
      ui.text("Set bookmark", { weight: "semibold" }),
      hint(`Choose or create a bookmark on ${row.changeID.slice(0, 8)}.`),
      ui.text("Bookmark name", { size: 13 }),
      ui.field({ editor: input, w: "full", placeholder: "Search bookmarks or enter a new name", disabled: busy,
        keys: ["ArrowDown", "ArrowUp", "Tab"], onSubmit: save }),
      feedback(q, "Loading bookmarks…"),
      q.data && !!options.length && ui.virtualList({ w: "full", h: Math.min(224, options.length * 28),
        count: options.length, estimatedRowHeight: 28, scrollToIndex: index < 0 ? undefined : index,
        version: JSON.stringify([q.version, name, index, busy]), renderRow: i =>
          ui.row({ w: "full", h: 28, px: 6, gap: 6, align: "center", radius: 4, selected: index === i,
            hover: "surface-hover", disabled: busy, onPress: () => { input.SetText(options[i]); input.Focus() } }, [
            ui.icon(create ? "branch-out" : "branch", { size: 14 }),
            ui.text(create ? `Create “${options[i]}”` : options[i], { size: 12, truncate: true, grow: 1 }),
          ]) }),
      q.data && !options.length && hint("No bookmarks yet. Enter a name to create one."),
      matches.length > 50 && hint("Showing 50 matches. Keep typing to narrow the list."),
      !!name && !!matches.length && hint(`Enter sets “${chosen}” on the selected change.`),
      ui.row({ w: "full", justify: "end", gap: 8 }, [cancel(busy),
        ui.button({ variant: "contrast", text: create ? "Create bookmark" : "Set bookmark", disabled, loading: busy, onPress: save })]),
    ])
  } })
  const message = ctx.CreateEditor()
  ctx.AddDialog({ id: "squash", size: "medium", onDismiss, render() {
    changed.Version()
    const current = target
    if (!current || !h.current(current.s)) return
    const { s, row } = current
    const { commitID } = row
    const q = h.read(s, "parents:" + commitID, () => h.jj<SquashDetails>(s, "squashDetails", { commitID }), 0)
    const details = q.data
    const parents = details?.parents ?? []
    const parent = parents.length === 1 ? parents[0] : parents.find(p => p.commitID === parentID)
    const combined = !!parent?.description.trim() && !!details?.sourceDescription.trim()
    const description = squashDescription(parent?.description ?? "", details?.sourceDescription ?? "")
    if (parent && parentID !== parent.commitID) {
      parentID = parent.commitID
      message.SetText(description)
    }
    const busy = !!h.working(s)
    const disabled = busy || !parent || parent.immutable || q.pending || !!q.error
    const submit = async () => {
      if (disabled || current !== target || !Dialog.IsOpen("squash")) return
      const done = await h.act(s, "Squashing change…", async () => {
        await h.jj(s, "squashBelow", { commitID, parentID: parent.commitID, ...(combined && { message: message.Text() }) })
      })
      if (done && target === current && Dialog.IsOpen("squash")) finishLogDialog(h, s)
    }
    return ui.col({ w: "full", pad: 18, gap: 10 }, [
      ui.text("Squash below", { weight: "semibold" }),
      hint(`Squash ${row.changeID.slice(0, 8)} into its parent, removing the source change.`),
      feedback(q, "Loading parent changes…"),
      parents.length > 1 && ui.select({ w: "full", value: parentID, placeholder: "Choose a parent…", disabled: busy,
        options: parents.map(p => ({ value: p.commitID, label: `${p.changeID.slice(0, 8)} — ${p.description.split("\n")[0] || "No description"}${p.immutable ? " (immutable)" : ""}` })),
        onChange: e => {
          parentID = e.value ?? ""
          const p = parents.find(p => p.commitID === parentID)
          message.SetText(squashDescription(p?.description ?? "", details?.sourceDescription ?? ""))
          changed.Fire()
        } }),
      parent && hint(`Into ${parent.changeID.slice(0, 8)} — ${parent.description.split("\n")[0] || "No description"}`, "text-strong"),
      parent?.immutable && hint("Cannot squash into an immutable parent.", "status-danger"),
      parent && !combined && hint(`The resulting description will be ${description ? `“${description}”` : "empty"}.`),
      combined && ui.text("Combined description", { size: 13 }),
      combined && ui.field({ editor: message, multiline: true, minH: 140, w: "full", disabled: busy }),
      ui.row({ w: "full", justify: "end", gap: 8 }, [cancel(busy),
        ui.button({ variant: "contrast", text: "Squash below", disabled, loading: busy, onPress: submit })]),
    ])
  } })
  return (id: "squash" | "bookmark", s: Location, row: TreeCommit) => {
    if (!h.current(s)) return
    target = { s, row }
    parentID = ""
    cursor = -1
    if (id === "bookmark") {
      input.SetText("")
      h.invalidate(s, "jj:bookmarks")
    }
    Dialog.Open(id)
    if (id === "bookmark") task.defer(() => input.Focus())
  }
}
