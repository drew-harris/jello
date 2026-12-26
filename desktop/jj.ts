import ui = require("@rune/ui")
import type { ChangedFile } from "../src/features/jj/changed-files"
import { createChangeActions } from "../src/features/jj/tree/actions"
import { setupChangeDialogs } from "./change-dialogs"
import { button, feedback, hint, type Host, type Location } from "./host"
import { setupStatus } from "./status"
import type { OpenDiff } from "./diff"
import { fileCount, fileStatus } from "./files"
import { setupStack } from "./stack"
import { setupLog } from "./log/panel"
import { finishLogDialog, logActive } from "./log/dialog"
import type { ActionsFor } from "./log/commands"

export function setupJJ(h: Host, open: OpenDiff) {
  const { ctx } = h
  const { Dialog, Sessions } = ctx.services
  const changeDialog = setupChangeDialogs(h)
  const editor = ctx.CreateEditor()
  let form: { s: Location; title: string; save(text: string): Promise<unknown>; commit: boolean; change?: string } | undefined
  async function submit() {
    const current = form
    const text = editor.Text().trim()
    if (!current || !Dialog.IsOpen("message") || (current.commit && !text)) return
    if (await h.act(current.s, current.title + "…", async () => { await current.save(text) }) && form === current && Dialog.IsOpen("message")) {
      if (current.commit) ctx.services.Toast.Success("Committed; new working copy created")
      finishLogDialog(h, current.s)
    }
  }
  function edit(s: Location, title: string, initial: string, save: (text: string) => Promise<unknown>, commit = false, change?: string) {
    if (!h.current(s)) return
    form = { s, title, save, commit, change }
    editor.SetText(initial)
    Dialog.Open("message")
    task.defer(() => {
      if (!Dialog.IsOpen("message")) return
      editor.Focus()
      if (change) editor.SelectAll()
    })
  }
  ctx.AddDialog({ id: "message", size: "medium", onDismiss: () => finishLogDialog(h, form?.s, true), render() {
    if (!form) return
    const { s, title, commit, change } = form
    const changed = commit ? h.read<ChangedFile[]>(s, "jj:changed", () => h.jj(s, "changedFiles")) : undefined
    const busy = !!h.working(s)
    const list = changed?.data
    return ui.col({ w: "full", pad: 18, gap: 12 }, [
      ui.text(title, { weight: "semibold" }),
      hint(commit ? `Commit all working-copy changes in ${s.directory} and start a new empty change.`
        : change ? `Replace the description of ${change}.` : s.directory),
      changed && feedback(changed, "Loading changed files…"),
      list && ui.col({ w: "full", gap: 6 }, [
        hint(fileCount(list.length)),
        ...list.slice(0, 10).map(file => ui.row({ w: "full", gap: 8, align: "center", help: file.path },
          [fileStatus(file.status), ui.text(file.path, { size: 12, grow: 1, truncate: true })])),
        list.length > 10 && hint(`and ${list.length - 10} more…`),
      ]),
      ui.text(commit ? "Commit message" : "Description", { size: 13, weight: "medium" }),
      ui.field({ editor, multiline: !change, w: "full", minH: change ? 32 : 140, placeholder: "Describe this change", disabled: busy, onSubmit: submit }),
      ui.row({ w: "full", justify: "end", gap: 8 }, [button("Cancel", () => finishLogDialog(h, s), busy),
        ui.button({ text: change ? "Save" : title, variant: "contrast", loading: busy,
          disabled: busy || !h.current(s) || (!!commit && !editor.Text().trim()), onPress: submit })]),
    ])
  } })
  const commitAt = (s: Location) => {
    if (!logActive(h, s) || h.working(s)) return
    h.invalidate(s, "jj:changed")
    edit(s, "Commit", "", message => h.jj(s, "commit", { message }), true)
  }
  const commit = () => {
    const s = Sessions.Routed()
    if (s) commitAt(s)
  }
  ctx.AddCommand({ id: "jj.commit", title: "Commit", group: "JJ", section: "session", requiresSession: true,
    slash: { name: "commit" }, run: commit })
  ctx.AddCommand({ id: "jj.status.toggle", title: "Toggle JJ status bar", group: "JJ",
    run: () => h.prefs.Set({ ...h.prefs.Get(), status: !h.prefs.Get().status }) })
  setupStatus(h, open, commit)
  const actionsFor: ActionsFor = (s, commits, checkout) =>
    createChangeActions({ busy: () => !!h.working(s), commits: () => commits,
      async run(id, row) {
        if (!logActive(h, s)) return
        const { commitID } = row
        const label = row.changeID.slice(0, 8)
        if (id === "diff-main") {
          if (s.id) open(s, { ...row, directory: s.directory, againstMain: true })
          return
        }
        if (id === "bookmark" || id === "squash") return changeDialog(id, s, row)
        if (id === "describe") return edit(s, "Describe change", row.description.split("\n")[0],
          message => h.jj(s, "describe", { commitID, message }), false, label)
        if (id === "abandon" && !await Dialog.ConfirmAsync({ title: `Abandon ${label}?`, body: row.description,
          confirmLabel: "Abandon", destructive: true })) return
        if (id === "push" && !await Dialog.ConfirmAsync({ title: "Push bookmarks to Git?", body: row.bookmarks.join(", ") })) return
        if (!logActive(h, s)) return
        const ok = await h.act(s, `JJ · ${id}…`, async () => {
          await h.jj(s, id === "new" ? "newChange" : id === "push" ? "gitPush" : id, { commitID })
        })
        if (ok && (id === "new" || id === "edit") && h.current(s)) checkout()
      },
    })
  setupLog(h, open, actionsFor, commitAt)
  setupStack(h, open, edit)
}
