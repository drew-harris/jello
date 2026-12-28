import { message, result, route, type Host, type Location } from "../host"

type Review = { token: string; main: string; chats: { id: string; title: string; archived: boolean }[] }

type DraftTarget = { commitID: string } | { commitID: string; name: string; root: string }

export async function draft(h: Host, s: Location, target: DraftTarget) {
  const { Composer, Dialog, Tabs, Toast } = h.ctx.services
  const original = Tabs.List().find(t => t.active)?.id
  const stillHere = () => h.current(s) && original === Tabs.List().find(t => t.active)?.id &&
    (s.id !== undefined || Dialog.IsOpen("jj-log-home"))
  const existing = "root" in target
  await h.act(s, existing ? "Opening JJ workspace…" : "Creating JJ workspace…", async () => {
    const { directory } = await h.jj<{ directory: string }>(s, existing ? "workspaceOpen" : "workspaceCreate", target)
    const status = existing ? `Workspace at ${directory}` : `Workspace created at ${directory}`
    if (!stillHere()) return void Toast.Info(status)
    // Desktop applies the user's default destination (including "new worktree
    // from HEAD") on focused opens. Selecting an existing draft skips that step.
    const id = Tabs.Open({ server: s.serverId, directory, focus: false })
    const failed = new Error(`${status}. Could not select it in the composer. Use Choose worktree on New Session before sending.`)
    if (!id) throw failed
    // Open and Focus are queued separately. Server-scoped plugins can only
    // focus a tab once Desktop has registered it.
    let focusing = false
    let prompt = ""
    for (let frame = 0; frame < 30; frame++) {
      await task.wait()
      const tabs = Tabs.List()
      const tab = tabs.find(t => t.id === id)
      if (tab && (tab.kind !== "draft" || tab.server !== s.serverId || tab.directory !== directory)) throw failed
      if (!focusing) {
        if (!stillHere()) return void Toast.Info(status)
        if (!tab) continue
        prompt = s.id === undefined && s.kind === "draft" ? Composer.Text() : ""
        if (s.id === undefined) Dialog.Close()
        Tabs.Focus(id)
        focusing = true
      } else if (tab?.active && Composer.Directory() === directory) {
        if (prompt && Composer.IsEmpty()) Composer.SetText(prompt)
        // The native location row can hide the folder on narrow windows.
        Toast.Success(`Draft in ${directory.split(/[\\/]/).pop() || directory}`, directory)
        return
      } else if (!tab || (!tab.active && tabs.find(t => t.active)?.id !== original)) {
        return void Toast.Info(status)
      }
    }
    throw failed
  })
}

// Plugin.Context does not expose the service's active, inbox, job or PTY
// inventories. Use Desktop's authenticated connection to the selected server.
async function idle(h: Host, s: Location, root: string, review: Review) {
  const { Server, Tabs } = h.ctx.services
  const get = async (path: string) => {
    const body = result(await Server.RequestAsync("GET", "/api/" + path, undefined, { ...route(s), directory: root }))
    return body?.data
  }
  const list = async (path: string) => {
    const data = await get(path)
    if (!Array.isArray(data)) throw new Error("Could not verify OpenCode activity. Reconnect and retry.")
    return data
  }
  if (Tabs.List().some(tab => tab.server === s.serverId && !tab.sessionId &&
      (tab.directory === root || tab.directory.startsWith(root + "/") || tab.directory.startsWith(root + "\\"))))
    throw new Error("Close drafts in the workspace before cleanup.")
  // Overlap session and workspace requests, with at most nine requests
  // in flight even for workspaces with many archived sessions.
  const workspace = async () => {
    const [active, shells, ptys] = await Promise.all([get("session/active"), list("shell"), list("pty")])
    if (!active || typeof active !== "object" || Array.isArray(active)) throw new Error("Could not verify active sessions.")
    if (shells.some(item => !["exited", "timeout", "killed"].includes(item.status)) || ptys.some(item => item.status !== "exited"))
      throw new Error("Stop running shells and terminals in this workspace first.")
    for (const chat of review.chats)
      if (active[chat.id]) throw new Error(`Wait for “${chat.title}” to finish.`)
  }
  const check = async (chat: Review["chats"][number]) => {
    const id = encodeURIComponent(chat.id)
    const [inbox, jobs, terminals] = await Promise.all([
      list(`session/${id}/inbox`), list(`experimental/job?sessionID=${id}&status=running&descendants=true`),
      list(`experimental/session/${id}/terminal`),
    ])
    if (inbox.length || jobs.length || terminals.some(item => item.status !== "exited"))
      throw new Error(`Finish queued work and jobs and close running terminals in “${chat.title}” first.`)
  }
  const checks = [workspace, ...review.chats.map(chat => () => check(chat))]
  for (let i = 0; i < checks.length; i += 3)
    await Promise.all(checks.slice(i, i + 3).map(run => run()))
}

export const cleaning = "Cleaning up JJ workspace…"

export async function cleanup(h: Host, s: Location, root: string, name: string, commitID: string,
  canonical: string | undefined, onRefresh: (main?: Session) => void) {
  const { Dialog, Toast } = h.ctx.services
  const current = () => h.current(s) && (s.id !== undefined || Dialog.IsOpen("jj-log-home"))
  // Cleanup tickets belong to one location's plugin instance. Keep all three
  // RPCs on main when the source checkout itself is about to disappear.
  const moving = s.id && root === s.directory && canonical && canonical !== root
    ? { ...s, directory: canonical } : undefined
  if (root === s.directory && !moving) return
  const host = moving ?? s
  let review: Review | undefined
  if (!await h.act(s, "Checking workspace and sessions…", async () => {
    // A cold main checkout can answer before its plugins have activated.
    // Only retry unavailable inspection, never a move or removal.
    for (let attempt = 0; ; attempt++) {
      try {
        review = await h.jj<Review>(host, "workspaceInspect", { root, name, commitID })
        break
      } catch (e) {
        if (!moving || (e as { type?: string })?.type !== "rpc.unavailable" || attempt >= 4) throw e
        await task.wait(.2 * 2 ** attempt)
        if (!current()) return
      }
    }
    if (moving && (review.main !== moving.directory || !review.chats.some(c => c.id === moving.id)))
      throw new Error("Could not verify this session and its main checkout. Refresh JJ Log.")
    await idle(h, s, root, review)
  }, false) || !review || !current()) return
  const chats = review.chats.map(c => `• ${c.title.replace(/\s+/g, " ")}${c.archived ? " (archived)" : ""} · ${c.id}`)
  if (!await Dialog.ConfirmAsync({
    title: `Clean up workspace ${name}?`, destructive: true, confirmLabel: "Clean up workspace",
    body: `${root}\nRevision ${commitID.slice(0, 12)}\n\n` +
      (moving ? `This session will move to ${review.main} before the workspace is removed.\n\n` : "") +
      "JJ may discard an empty, undescribed change. Removing this directory permanently deletes ignored files. " +
      "If cleanup stops, sessions already moved stay in main.\n\n" +
      (chats.length ? `Move ${chats.length} session${chats.length === 1 ? "" : "s"} to ${review.main}:\n${chats.join("\n")}` : "No linked sessions."),
  }) || !current()) return
  const confirmed = review
  const ok = await h.act(s, cleaning, async () => {
    await idle(h, s, root, confirmed)
    if (!current()) throw new Error("Location changed. Review the workspace again.")
    const moved = await h.jj<{ token: string }>(host, "workspaceMove", { token: confirmed.token })
    try {
      await idle(h, s, root, confirmed)
      // The server verified the move. Desktop may still be applying its event.
      if (!current() && !(moving && h.current(moving))) throw new Error("Location changed. Review the workspace again.")
      try {
        await h.jj(host, "workspaceRemove", { token: moved.token })
      } finally {
        // Removal can succeed even if refreshing OpenCode's inventory fails.
        if (!moving) onRefresh()
      }
    } catch (e) {
      throw new Error(`${confirmed.chats.length ? "Sessions moved to main. " : ""}${message(e)}`)
    } finally {
      if (moving) {
        onRefresh(moving)
        h.invalidate(moving)
      }
    }
  })
  if (ok) Toast.Success(`Removed workspace ${name}`, moving && `Session moved to ${moving.directory}`)
}
