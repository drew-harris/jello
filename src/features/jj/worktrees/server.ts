import { watch, type FSWatcher } from "node:fs"
import { realpath } from "node:fs/promises"
import type { Plugin } from "@opencode/plugin"
import { createJJWorktreeStrategy } from "./strategy.ts"
import { worktreeOptions } from "./options.ts"
import { contains, jjRepository, jjRoot, missing } from "./repository.ts"

export async function setupJJWorktrees(ctx: Plugin.Context) {
  const options = worktreeOptions(ctx.options.jjWorktrees)
  if (!options) return
  const canonical = ctx.location.project.canonical
  // OpenCode always uses the canonical checkout's registry, including when
  // creating from a linked worktree. Avoid a watcher per linked location.
  if (ctx.location.directory !== canonical) return
  const repo = await jjRepository(canonical)
  const strategy = createJJWorktreeStrategy(canonical, options, async (directory, signal) => {
    // The plugin context intentionally omits session.active. Inspect durable
    // busy/idle markers a page at a time; don't load a large project's entire
    // session history into memory or confuse an idle open tab with active work.
    let cursor: string | undefined
    do {
      const page = await ctx.session.list(cursor ? { cursor, limit: 100 } : { project: ctx.location.project.id, limit: 100 }, { signal })
      for (const session of page.data) {
        signal.throwIfAborted()
        if ((session.time.busy ?? 0) <= (session.time.idle ?? 0)) continue
        let path: string
        try { path = await realpath(session.location.directory) } catch (error) { if (missing(error)) continue; throw error }
        if (contains(directory, path)) {
          throw new Error("A running OpenCode session is using this JJ workspace. Stop or move it before removing the workspace.")
        }
      }
      cursor = page.cursor.next ?? undefined
    } while (cursor)
  })
  const definition = ctx.location.project.id === "global" ? {
    ...strategy,
    async create() {
      throw new Error("OpenCode has not identified this JJ project yet. Create an initial commit and reopen/reload the project before creating native worktrees.")
    },
  } : strategy

  // Keep the transform in plugin order. Replaying it without add() restores
  // the previously selected strategy, including any other plugin's override.
  let enabled = !!repo
  await ctx.worktree.transform((editor) => {
    if (enabled) editor.add(definition)
  })

  const watchers: FSWatcher[] = []
  let revision = 0
  let closed = false
  const warn = (error: unknown) => console.warn(`Jello: could not track .jj changes in ${canonical}`, error)
  async function refresh() {
    const current = ++revision
    const next = !!await jjRoot(canonical)
    if (closed || current !== revision || next === enabled) return
    enabled = next
    await ctx.worktree.reload()
  }
  for (const directory of new Set([canonical, repo?.root ?? canonical])) {
    try {
      const watcher = watch(directory, { persistent: false }, (_, name) => {
        if (!closed && (!name || name === ".jj")) void refresh().catch(warn)
      })
      watcher.on("error", warn)
      watchers.push(watcher)
    } catch (error) {
      // Filesystems without watch support still get setup-time detection.
      warn(error)
    }
  }
  // Cover a switch between the initial probe and installing the watcher.
  await refresh().catch(warn)
  return () => {
    closed = true
    for (const watcher of watchers) watcher.close()
  }
}
