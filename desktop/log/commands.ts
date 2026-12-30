import ui = require("@rune/ui")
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
  cleanup?: boolean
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
    commands.push({ title: `Cleanup Workspace… · ${label}`, icon: "close", danger: true, cleanup: true,
      disabled: busy || (current && session.id && session.busy ? "Wait for this session to finish." : undefined),
      run: () => opts.cleanup(root, name) })
  }
  const targets = commands.filter(c => c.cleanup)
  if (targets.length === 1) targets[0].key = "shift+x"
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

// Menu.OpenAsync renders keycaps only. Give the popup its own focused key
// handler so clicks and shortcuts both target the row that opened it.
export function setupRevisionMenu(h: Host) {
  const hiddenOnRightClick = new Set([
    "Open diff", "Changed files", "Pin as comparison base", "New change", "Edit", "Describe", "Set bookmark",
  ])
  const { Popover, Layout, Windows } = h.ctx.services
  const id = "log-revision-actions"
  const changed = h.ctx.CreateSignal()
  let menu: { session: Location; commands: Command[]; cursor: number } | undefined
  h.ctx.AddPopover({ id, width: 270, render() {
    const version = changed.Version()
    const current = menu
    if (!current || !logActive(h, current.session)) return
    const { commands, cursor } = current
    const choose = (command?: Command) => {
      if (current !== menu || !Popover.IsOpen(id) || command?.disabled) return
      menu = undefined
      Popover.Close()
      if (command && logActive(h, current.session)) return command.run()
    }
    const navigate = ["ArrowDown", "ArrowUp", "Home", "End"]
    const keys = [...navigate, "Escape", "Enter", ...commands.flatMap(c => c.key ? [c.key] : [])]
    const height = Math.min(commands.length * 28, Math.max(84, (Windows.ParentBounds()?.height ?? 720) - 48))
    return ui.frame({ key: id, label: "Revision actions", focusable: true, w: 270, pad: 4,
      fill: "surface-1", radius: 7, border: "border-weak", shadow: "floating", keys: [...new Set(keys)],
      onKey: ({ keyName: key }) => {
        if (!key || menu !== current) return
        if (key === "Escape") return choose()
        if (navigate.includes(key)) {
          const enabled = commands.filter(c => !c.disabled)
          const i = enabled.indexOf(commands[current.cursor])
          let next = key === "Home" ? enabled[0] : enabled.at(-1)
          if (key === "ArrowDown") next = enabled[i + 1] ?? enabled[0]
          if (key === "ArrowUp" && i > 0) next = enabled[i - 1]
          if (!next) return
          current.cursor = commands.indexOf(next)
          changed.Fire()
          return
        }
        // Enter describes until the user explicitly navigates the menu.
        const command = key === "Enter" && current.cursor >= 0 ? commands[current.cursor] : commands.find(c => c.key === key)
        if (command) return choose(command)
      } }, [
      ui.virtualList({ count: commands.length, w: "full", h: height, estimatedRowHeight: 28,
        version: String(version), scrollToIndex: Math.max(0, cursor), renderRow: i => {
          const c = commands[i]
          const color = c.danger ? "status-danger" : "text-chrome"
          return ui.row({ h: 28, w: "full", px: 8, gap: 8, radius: 4, align: "center", role: "button",
            label: c.title, help: c.disabled, disabled: !!c.disabled, opacity: c.disabled ? .45 : 1,
            hover: "surface-hover", fill: cursor === i ? "surface-hover" : undefined, onPress: () => choose(c) }, [
            ui.icon(c.icon, { size: 16, color }), ui.text(c.title, { color, size: 13, grow: 1, truncate: true }),
            c.key && ui.keybind({ keys: c.key }),
          ])
        } }),
    ])
  } })
  return (session: Location, commands: Command[], event?: UiEvent) => {
    const items = event ? commands.filter(c => !hiddenOnRightClick.has(c.title)) : commands
    menu = { session, commands: items, cursor: -1 }
    changed.Fire()
    Popover.Open({ id, triggerKey: "jello-log", ...(event ? { x: event.x, y: event.y } : { anchorKey: "log-actions" }) })
    task.defer(() => { if (Popover.IsOpen(id)) Layout.Focus(id) })
  }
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
