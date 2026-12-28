import { randomUUID } from "node:crypto"
import { realpath } from "node:fs/promises"
import { resolve } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { validateCommitID } from "../command.ts"
import { checkCheckout, populatedSubmodules, snapshot } from "./checkout.ts"
import { worktreeOptions } from "./options.ts"
import { contains, jjRepository, missing } from "./repository.ts"
import { visibleCommit, workspaceTools } from "./strategy.ts"
import { readTeardown, runTeardown } from "./teardown.ts"

type Session = Awaited<ReturnType<Plugin.Context["session"]["get"]>>
type Target = { root: string; name: string; commitID: string }
type Chat = { id: string; title: string; archived: boolean }
type Review = { target: Target; checkout: Awaited<ReturnType<typeof checkCheckout>>; main: string; store: string; chats: Chat[]; teardown?: string }
type Phase = "teardown" | "move" | "remove"

function chat(session: Session): Chat {
  const title = session.title || "Untitled session"
  if (session.revert || (session.time.busy ?? 0) > (session.time.idle ?? 0))
    throw new Error(`Finish running work or resolve the pending revert in “${title}” before cleanup.`)
  return { id: session.id, title, archived: session.time.archived != null }
}

// An OpenCode project filter can miss a nested checkout, another clone, or
// non-colocated sessions. Only do this paged inventory on explicit cleanup.
async function inventory(ctx: Plugin.Context, root: string, signal: AbortSignal) {
  const chats: Chat[] = []
  const paths = new Map<string, string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    signal.throwIfAborted()
    const page = await ctx.session.list({ limit: 100, cursor }, { signal })
    // Resolve each distinct directory once per inventory, in bounded batches.
    const unseen = [...new Set(page.data.map(s => resolve(s.location.directory)))].filter(path => !paths.has(path))
    for (let i = 0; i < unseen.length; i += 8) {
      signal.throwIfAborted()
      await Promise.all(unseen.slice(i, i + 8).map(async path => {
        try { paths.set(path, await realpath(path)) } catch (e) { if (!missing(e)) throw e; paths.set(path, path) }
      }))
    }
    for (const s of page.data) {
      const path = resolve(s.location.directory)
      const actual = paths.get(path)!
      if (!contains(root, actual) && !contains(root, path)) continue
      if (actual !== root || path !== root || s.location.directory !== root)
        throw new Error(`Move nested or aliased session “${s.title || s.id}” out of the workspace first.`)
      chats.push(chat(s))
    }
    cursor = page.cursor.next ?? undefined
    if (cursor && cursors.has(cursor)) throw new Error("Could not verify the complete session list.")
    if (cursor) cursors.add(cursor)
  } while (cursor)
  if (new Set(chats.map(c => c.id)).size !== chats.length) throw new Error("Session list changed. Review cleanup again.")
  return chats.sort((a, b) => a.id.localeCompare(b.id))
}

export function workspaceActions(ctx: Plugin.Context) {
  const options = worktreeOptions(ctx.options.jjWorktrees)
  let manager: ReturnType<typeof workspaceTools> | undefined
  // Never accept a client-supplied session set, main directory or force flag.
  // Desktop checks activity via the service between these single-use steps.
  const tickets = new Map<string, { review: Review; phase: Phase; expires: number }>()
  function issue(review: Review, phase: Phase) {
    const token = randomUUID()
    if (tickets.size >= 32) tickets.delete(tickets.keys().next().value!)
    tickets.set(token, { review, phase, expires: Date.now() + 300_000 })
    return token
  }
  function consume(token: string, phase: Phase) {
    const ticket = tickets.get(token)
    tickets.delete(token)
    if (ticket?.phase !== phase || ticket.expires < Date.now()) throw new Error("Cleanup expired. Review the workspace again.")
    return ticket.review
  }
  async function source(directory: string, signal: AbortSignal) {
    const { canonical, id } = ctx.location.project
    if (!options || id === "global") throw new Error("JJ worktrees require an identified OpenCode project with jello.jj enabled.")
    const tools = manager ??= workspaceTools(canonical, options)
    const repo = await tools.repository(directory, signal)
    if (await realpath(directory) !== await realpath(ctx.location.directory) ||
        repo.canonical !== canonical || !(await jjRepository(canonical))?.main)
      throw new Error("OpenCode could not verify the main JJ checkout or request location.")
    return { repo, tools, options, projectID: id }
  }
  async function check(directory: string, target: Target, signal: AbortSignal, phase: "inspect" | Phase, previous?: Review) {
    validateCommitID(target.commitID)
    const { repo, tools, options } = await source(directory, signal)
    if (contains(target.root, repo.root)) throw new Error("Cannot clean up the current workspace. Open JJ Log from main.")
    return tools.removal(target.root, signal, async (tree, selected) => {
      if (target.root !== tree.root || target.name !== selected.name || target.commitID !== selected.commitID ||
          tree.store !== repo.store || previous && (previous.main !== tree.canonical || previous.store !== tree.store))
        throw new Error("Workspace changed. Refresh JJ Log and review it again.")
      // Avoid even a working-copy snapshot while a linked session is busy.
      const chats = await inventory(ctx, tree.root, signal)
      if (previous && JSON.stringify(chats) !== JSON.stringify(phase === "remove" ? [] : previous.chats))
        throw new Error("Workspace sessions changed. Review cleanup again.")
      const checkout = await checkCheckout(tree.root, tree.canonical, target.commitID, target.name, options, tools, signal, previous?.checkout.paths)
      if (previous && previous.checkout.stamp !== checkout.stamp) throw new Error("Workspace identity changed. Review cleanup again.")
      function verifySubmodules(paths: string[]) {
        if (previous && paths.some(path => !previous.checkout.populated.includes(path)))
          throw new Error("A submodule now contains files. Review cleanup again.")
      }
      verifySubmodules(checkout.populated)
      const teardown = await readTeardown(tree.canonical)
      if (previous && previous.teardown !== teardown) throw new Error("Workspace teardown changed. Review cleanup again.")
      const review = { target, main: tree.canonical, store: tree.store, checkout, chats, teardown }
      if (phase === "teardown" && teardown) await runTeardown(teardown, tree.canonical, target, options, signal)
      async function verify(expected: Chat, path: string) {
        const s = await ctx.session.get({ sessionID: expected.id }, { signal })
        if (s.location.directory !== path || JSON.stringify(chat(s)) !== JSON.stringify(expected))
          throw new Error(`“${expected.title}” changed or has not finished moving. Review cleanup again.`)
      }
      if (phase === "move") {
        let moved = 0
        try {
          for (const item of chats) {
            await verify(item, tree.root)
            signal.throwIfAborted()
            await ctx.session.move({ sessionID: item.id, directory: tree.canonical }, { signal })
            await verify(item, tree.canonical)
            moved++
          }
        } catch (error) {
          throw new Error(`Workspace kept. ${moved}/${chats.length} session moves verified; check locations before retrying. ${error instanceof Error ? error.message : error}`, { cause: error })
        }
      }
      if (phase !== "remove" || !previous) return { result: review, remove: false }
      const beforeDelete = async () => {
        for (const item of previous.chats) await verify(item, tree.canonical)
        await snapshot(tools, signal, tree.root, target.name, target.commitID)
        // A new chat can land ahead of the cursor during the global scan.
        // Query this directory again after the slow registration checks.
        const latest = await ctx.session.list({ directory: tree.root, limit: 1 }, { signal })
        if (latest.data.length || latest.cursor.next) throw new Error("Workspace sessions changed. Review cleanup again.")
        verifySubmodules(await populatedSubmodules(tree.root, checkout.paths, signal))
      }
      signal.throwIfAborted()
      return { result: review, remove: true, beforeDelete }
    })
  }
  return {
    // Session rows have no revision. Read registration without snapshotting
    // the checkout; inspection on main will independently verify all fields.
    async resolveTarget(directory: string, projectID: string, signal: AbortSignal) {
      const { repo, tools, projectID: actual } = await source(directory, signal)
      if (actual !== projectID || repo.main || repo.root !== directory || repo.canonical === directory)
        throw new Error("Cleanup requires a session at the root of a linked JJ workspace.")
      const matches = (await tools.workspaces(repo.canonical, signal)).filter(w => w.root === directory)
      if (matches.length !== 1) throw new Error("Could not verify the session’s JJ workspace registration.")
      const { name, commitID } = matches[0]
      return { main: repo.canonical, name, commitID }
    },
    async open(directory: string, target: Target, signal: AbortSignal) {
      validateCommitID(target.commitID)
      const { repo, tools } = await source(directory, signal)
      // A cached log row may refer to a workspace that was moved or removed.
      // Check registration before accessing the selected directory. No snapshot.
      const copies = await tools.workspaces(repo.root, signal)
      const copy = copies.find(w => w.name === target.name)
      if (!copy || copy.root !== target.root || copy.commitID !== target.commitID) return
      const current = await jjRepository(copy.root).catch(e => { if (!missing(e)) throw e })
      if (!current || current.root !== copy.root || current.store !== repo.store) return
      return { directory: copy.root }
    },
    async inspect(directory: string, target: Target, signal: AbortSignal) {
      const review = await check(directory, target, signal, "inspect")
      const { main, chats, teardown } = review
      return { token: issue(review, teardown ? "teardown" : "move"), main, chats, submodules: review.checkout.populated, ...(teardown && { teardown }) }
    },
    async teardown(directory: string, token: string, signal: AbortSignal) {
      const review = consume(token, "teardown")
      await check(directory, review.target, signal, "teardown", review)
      return { token: issue(review, "move") }
    },
    async move(directory: string, token: string, signal: AbortSignal, deleteSubmodules = false) {
      const review = consume(token, "move")
      if (review.checkout.populated.length && deleteSubmodules !== true)
        throw new Error("Confirm deletion of submodule contents before cleanup.")
      await check(directory, review.target, signal, "move", review)
      return { token: issue(review, "remove") }
    },
    async remove(directory: string, token: string, signal: AbortSignal) {
      const review = consume(token, "remove")
      await check(directory, review.target, signal, "remove", review)
      try { await ctx.worktree.refresh({ projectID: ctx.location.project.id }, { signal }) }
      catch { throw new Error("JJ removed the workspace, but OpenCode could not refresh its worktree list. Refresh the project.") }
      return { removed: true }
    },
    async create(directory: string, commitID: string, signal: AbortSignal) {
      validateCommitID(commitID)
      const { repo, tools, projectID } = await source(directory, signal)
      const branch = visibleCommit(commitID)
      const before = await tools.workspaces(repo.root, signal)
      const created = await ctx.worktree.create({ projectID, from: repo.root, branch }, { signal })
      try {
        const linked = await tools.repository(created.directory, signal)
        if (linked.main || linked.root !== created.directory || before.some(w => w.root === linked.root))
          throw new Error("Expected a new linked JJ workspace.")
        const parents = await tools.jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@", "-T",
          'parents.map(|p| p.commit_id()).join(" ")'], linked.root, signal)
        if (parents.stdout !== commitID) throw new Error("Parent revision differs from the selected commit.")
        return { directory: linked.root }
      } catch (error) {
        throw new Error(`Cannot verify the new workspace. Inspect ${created.directory} before retrying.`, { cause: error })
      }
    },
  }
}
