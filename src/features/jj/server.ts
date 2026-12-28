import { logReads } from "./log/reads.ts"
import { watchSessionTitles } from "./session-title.ts"
import type { Plugin } from "@opencode/plugin"
import { Status } from "./rpc.ts"
import { readOverview } from "./status.ts"
import { commit } from "./commit.ts"
import { readDiffContext, readRevisionDiff } from "./diff/server.ts"
import { withSyntax } from "./diff/highlight.ts"
import { readChangedFiles } from "./changed-files.ts"
import { readTree } from "./tree/server.ts"
import { rebaseLogChange } from "./log/server.ts"
import { abandon } from "./tree/abandon.ts"
import { describe } from "./tree/describe.ts"
import { newChange } from "./tree/new.ts"
import { listBookmarks, setBookmark } from "./tree/bookmarks.ts"
import { editChange } from "./tree/edit.ts"
import { readSquashDetails, squashBelow } from "./tree/squash.ts"
import { pushChange } from "./tree/push.ts"
import { readFileChanges } from "./file-changes.ts"
import { readWorktreeSessions } from "./tree/worktree-sessions-server.ts"
import { workspaceActions } from "./worktrees/cleanup.ts"
import { diffBaseOption } from "./diff/base.ts"
import { readStack, writeStack } from "./stack/server.ts"
import type { StackWrite } from "./stack/model.ts"

export async function setupJJ(ctx: Plugin.Context) {
  const diffBase = diffBaseOption(ctx.options.jjDiffBase)
  const workspaces = workspaceActions(ctx)
  // OpenCode hides undeclared RPC errors, including teardown diagnostics.
  function cleanupFailure(error: (type: "workspace.cleanup", message: string, data: null) => unknown) {
    return (cause: unknown): never => {
      if (!(cause instanceof Error) || cause.name === "AbortError") throw cause
      throw error("workspace.cleanup", cause.message, null)
    }
  }
  const writes = new Map<string, Promise<unknown>>()
  function serialize<T>(directory: string, work: () => Promise<T>) {
    const next = (writes.get(directory) ?? Promise.resolve()).catch(() => {}).then(work)
    writes.set(directory, next)
    return next.finally(() => { if (writes.get(directory) === next) writes.delete(directory) })
  }
  await ctx.rpc.register(Status, {
    workspaceResolve(input, { signal }) {
      const { directory, projectID } = input as { directory: string; projectID: string }
      return workspaces.resolveTarget(directory, projectID, signal)
    },
    workspaceCreate(input, { signal }) {
      const { directory, commitID } = input as { directory: string; commitID: string }
      return workspaces.create(directory, commitID, signal)
    },
    async workspaceOpen(input, { signal, error }) {
      const { directory, ...target } = input as { directory: string; root: string; name: string; commitID: string }
      return await workspaces.open(directory, target, signal) ??
        error("workspace.changed", "Workspace changed. Refresh JJ Log and select it again.", null)
    },
    workspaceInspect(input, { signal, error }) {
      const { directory, ...target } = input as { directory: string; root: string; name: string; commitID: string }
      return workspaces.inspect(directory, target, signal).catch(cleanupFailure(error))
    },
    workspaceTeardown(input, { signal, error }) {
      const { directory, token } = input as { directory: string; token: string }
      return workspaces.teardown(directory, token, signal).catch(cleanupFailure(error))
    },
    workspaceMove(input, { signal, error }) {
      const { directory, token, deleteSubmodules } = input as { directory: string; token: string; deleteSubmodules?: boolean }
      return workspaces.move(directory, token, signal, deleteSubmodules).catch(cleanupFailure(error))
    },
    workspaceRemove(input, { signal, error }) {
      const { directory, token } = input as { directory: string; token: string }
      return workspaces.remove(directory, token, signal).catch(cleanupFailure(error))
    },
    stack: (input, context) => readStack((input as { directory: string }).directory, diffBase, context.signal),
    stackWrite: (input, context) => {
      const { directory, ...op } = input as StackWrite & { directory: string }
      return serialize(directory, () => writeStack(directory, op, diffBase, context.signal))
    },
    fileChanges: async (input, context) => {
      const { directory, path } = input as { directory: string; path: string }
      return readFileChanges(directory, path, context.signal)
    },
    diffContext: async (input, context) => {
      const { directory, commitID, path, baseCommitID } = input as { directory: string; commitID: string; path: string; baseCommitID?: string }
      return withSyntax(await readDiffContext(directory, commitID, path, context.signal, baseCommitID), context.signal)
    },
    gitPush: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID: string }
      await serialize(directory, () => pushChange(directory, commitID, context.signal))
      return { pushed: true }
    },
    squashDetails: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID: string }
      return readSquashDetails(directory, commitID, context.signal)
    },
    squashBelow: async (input, context) => {
      const { directory, commitID, parentID, message } = input as { directory: string; commitID: string; parentID: string; message?: string }
      await serialize(directory, () => squashBelow(directory, commitID, parentID, message, context.signal))
      return { squashed: true }
    },
    edit: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID: string }
      await serialize(directory, () => editChange(directory, commitID, context.signal))
      return { edited: true }
    },
    bookmarks: async (input, context) => {
      const { directory } = input as { directory: string }
      return listBookmarks(directory, context.signal)
    },
    setBookmark: async (input, context) => {
      const { directory, commitID, name } = input as { directory: string; commitID: string; name: string }
      await serialize(directory, () => setBookmark(directory, commitID, name, context.signal))
      return { set: true }
    },
    revisionFiles: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID: string }
      return logReads(directory, context.signal).files(commitID)
    },
    newChange: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID?: string }
      await serialize(directory, () => newChange(directory, context.signal, commitID))
      return { created: true }
    },
    describe: async (input, context) => {
      const { directory, commitID, message } = input as { directory: string; commitID: string; message: string }
      await serialize(directory, () => describe(directory, commitID, message, context.signal))
      return { described: true }
    },
    abandon: async (input, context) => {
      const { directory, commitID } = input as { directory: string; commitID: string }
      await serialize(directory, () => abandon(directory, commitID, context.signal))
      return { abandoned: true }
    },
    tree: async (input, context) => {
      const { directory, limit } = input as { directory: string; limit: number }
      return readTree(directory, limit, context.signal)
    },
    log: async (input, context) => {
      const { directory, limit, revset } = input as { directory: string; limit: number; revset?: string }
      const history = await logReads(directory, context.signal).log(limit, revset)
      return { ...history, canonical: ctx.location.project.canonical }
    },
    logPreview: async (input, context) => {
      const { directory, commitID, baseCommitID } = input as { directory: string; commitID: string; baseCommitID?: string }
      return withSyntax(await logReads(directory, context.signal).preview(commitID, baseCommitID), context.signal)
    },
    logRebase: async (input, context) => {
      const { directory, commitID, destinationID } = input as { directory: string; commitID: string; destinationID: string }
      await serialize(directory, () => rebaseLogChange(directory, commitID, destinationID, context.signal))
      return { rebased: true }
    },
    worktreeSessions: async (input, context) => {
      const { directory } = input as { directory: string }
      return readWorktreeSessions(ctx, directory, context.signal)
    },
    changedFiles: async (input, context) => {
      const { directory } = input as { directory: string }
      return readChangedFiles(directory, context.signal)
    },
    diff: async (input, context) => {
      const { directory, commitID, changeID, knownCommitID, againstMain, knownBaseCommitID, startID, baseID } = input as {
        startID?: string; baseID?: string
        directory: string; commitID?: string; changeID?: string; knownCommitID?: string; againstMain?: boolean; knownBaseCommitID?: string
      }
      if (commitID && changeID) throw new Error("Supply a commit ID or change ID, not both.")
      return withSyntax(await readRevisionDiff(directory, changeID ?? commitID ?? "", context.signal, knownCommitID,
        { againstMain, knownBaseCommitID, diffBase, startID, baseID }), context.signal)
    },
    commit: async (input, context) => {
      const { directory, message } = input as { directory: string; message: string }
      await serialize(directory, () => commit(directory, message, context.signal))
      return { committed: true }
    },
    overview: async (input, context) => {
      const { directory } = input as { directory: string }
      return readOverview(directory, context.signal)
    },
    status: async (input, context) => {
      const { directory } = input as { directory: string }
      return logReads(directory, context.signal).status()
    },
  })
  return () => watchSessionTitles(ctx, serialize)
}
