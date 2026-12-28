import type { createChangeActions } from "../../src/features/jj/tree/actions"
import type { TreeCommit } from "../../src/features/jj/tree/model"
import type { Host, Location } from "../host"
import { isRoot, short, subject, workspaces } from "./model"
import { draft } from "./workspaces"
import { logActive } from "./dialog"

export type ActionsFor = (s: Location, commits: TreeCommit[], checkout: () => void) => ReturnType<typeof createChangeActions>
const shortcuts: Record<string, string> = {
  new: "n", edit: "e", describe: "Enter", bookmark: "shift+b", squash: "shift+s", abandon: "a", push: "shift+g",
}
type Command = {
  title: string
  key?: string
  icon: IconName
  disabled?: string
  danger?: boolean
  run(): void | Promise<void>
}

export function rowCommands(h: Host, session: Location, row: TreeCommit, actions: ReturnType<typeof createChangeActions>, opts: {
  pinned: boolean; compare: boolean; rebasing: boolean
  canonical?: string
  cleanup(root: string, name: string): Promise<void>
  diff(): void; files(): void; pin(): void; rebase(): void; commit(): void; copy(text: string): void
}): Command[] {
  const unavailable = isRoot(row) && !opts.compare ? "The root has no patch." : undefined
  const commands: Command[] = [
    { title: !session.id ? "Show preview" : opts.compare ? "Open comparison" : "Open diff", key: "d", icon: "split", disabled: unavailable, run: opts.diff },
    { title: "Changed files", key: "l", icon: "bullet-list", disabled: unavailable, run: opts.files },
    { title: "Copy change ID", key: "y", icon: "copy", run: () => opts.copy(row.changeID) },
    { title: "Copy commit ID", key: "shift+y", icon: "copy", run: () => opts.copy(row.commitID) },
  ]
  if (opts.rebasing) return commands
  commands.push({
    title: opts.pinned ? "Clear comparison base" : "Pin as comparison base", key: "Space", icon: "branch-out", run: opts.pin,
  })
  const busy = h.working(session)
  commands.push({ title: "New workspace draft", key: "w", icon: "branch-out", disabled: busy,
    run: () => draft(h, session, { commitID: row.commitID }) })
  for (const { root, name, label } of workspaces(row)) {
    if (!root) continue
    commands.push({ title: `Open workspace draft · ${label}`, icon: "branch", disabled: busy,
      run: () => draft(h, session, { root, name, commitID: row.commitID }) })
    const current = root === session.directory
    if (root === opts.canonical || (current && (!session.id || !opts.canonical))) continue
    commands.push({ title: `Cleanup Workspace… · ${label}`, icon: "close", danger: true,
      disabled: busy || (current && session.id && session.busy ? "Wait for this session to finish." : undefined),
      run: () => opts.cleanup(root, name) })
  }
  commands.push({ title: "Rebase onto…", key: "r", icon: "fork", run: opts.rebase,
    disabled: busy || (row.immutable || isRoot(row) ? "An immutable change cannot be moved." : undefined) })
  if (row.current) commands.push({ title: "Commit working copy", key: "c", icon: "check", disabled: busy, run: opts.commit })
  for (const a of actions) {
    if (!session.id && a.id === "diff-main") continue
    commands.push({
      title: a.label, icon: a.icon, key: shortcuts[a.id], danger: a.danger, disabled: a.disabledReason(row),
      run: () => a.run(row),
    })
  }
  return commands
}

export async function openMenu(h: Host, s: Location, commands: Command[], event?: UiEvent) {
  const picked = await h.ctx.services.Menu.OpenAsync({
    ...(event ? { x: event.x, y: event.y } : { anchorKey: "log-actions" }),
    label: "Revision actions", items: commands.map((c, i) => ({
      id: String(i), title: c.title, icon: c.icon, enabled: !c.disabled, keys: c.key, danger: c.danger,
    })),
  })
  if (picked == null || !logActive(h, s)) return
  const c = commands[Number(picked)]
  if (c && !c.disabled) await c.run()
}

export async function help(h: Host, s: Location, active: TreeCommit | undefined, commands: Command[], navigation: Command[]) {
  const all = [...commands, ...navigation]
  const picked = await h.ctx.services.Dialog.SelectAsync({
    title: "JJ Log · Actions", placeholder: "Find an action or shortcut",
    body: active ? `${short(active)}  ${subject(active)}` : "No revision selected",
    options: all.map((c, i) => ({
      value: String(i), label: c.title, description: [c.key, c.disabled].filter(Boolean).join("  ·  "),
      group: i < commands.length ? "Revision" : "Navigation",
    })),
  })
  if (picked == null || !logActive(h, s)) return
  const c = all[Number(picked)]
  if (c?.disabled) h.ctx.services.Toast.Info(c.disabled)
  else await c?.run()
}

export async function confirmRebase(h: Host, s: Location, source: TreeCommit, dest: TreeCommit) {
  const confirmed = await h.ctx.services.Dialog.ConfirmAsync({
    title: `Rebase ${short(source)} onto ${short(dest)}?`,
    body: `Move only ${short(source)} · ${subject(source)}\nNew parent: ${short(dest)} · ${subject(dest)}\n\n` +
      "Descendants stay behind and may be rewritten. This can create conflicts.",
    confirmLabel: "Rebase change",
  })
  if (!confirmed || !logActive(h, s)) return false
  return h.act(s, "Rebasing change…", async () => {
    await h.jj(s, "logRebase", { commitID: source.commitID, destinationID: dest.commitID })
  })
}
