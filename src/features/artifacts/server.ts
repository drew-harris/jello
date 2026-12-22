import type { Plugin } from "@opencode/plugin"
import { realpath } from "node:fs/promises"
import { runJJ } from "../jj/command.ts"
import { diffBaseOption } from "../jj/diff/base.ts"
import { readRevisionDiff } from "../jj/diff/server.ts"
import { withSyntax } from "../jj/diff/highlight.ts"
import { isRevisionID } from "../jj/diff/tab.ts"
import { authorizePath, readExcerpt } from "./files.ts"
import { relativePath, type Comparison, type Patch } from "./model.ts"
import { slicePatch } from "./patch.ts"
import { Artifacts } from "./rpc.ts"

const instructions = `Jello Desktop renders complete fenced JSON references. Use jello_references for real session IDs and full JJ head IDs; never guess them. Examples (replace sample values):
jello-quote {"path":"src/main.ts","startLine":4,"endLine":15,"highlight":[5,"8-9"]} — existing working source, lines 1-based.
jello-diff {"path":"src/main.ts","scope":"pr"} — local branch against fork point. For a single Change use "scope":"change","head":"FULL_ID" (required); use exact commit for divergent versions. Optional explicit exclusive "base" with "head" for ranges.
jello-stack {"title":"Route","frames":[{"symbol":"open","path":"src/main.ts","line":4,"tag":"UI"},{"symbol":"load","depth":1,"note":"Reads state"}]} — call chain, not JJ history.
jello-session {"sessionId":"ses_ACTUAL"} — link a related session.
Use the tag as the fence language, one object only. Use ordinary language fences for proposed code. Never embed source or patches in references.`

const refsTemplate = [
  `'"' ++ stringify(self.change_id()) ++ '"'`, `'"' ++ stringify(self.commit_id()) ++ '"'`,
  "json(divergent)", "json(current_working_copy)", "json(description.first_line())", "json(local_bookmarks.map(|b| b.name()))",
].join(` ++ ',' ++ `)

export async function references(directory: string, signal?: AbortSignal) {
  const { stdout } = await runJJ(["log", "--no-graph", "--ignore-working-copy", "-r", "ancestors(@, 12)",
    "--limit", "24", "-T", `'[' ++ ${refsTemplate} ++ ']' ++ "\\n"`],
    { cwd: directory, signal, maxBuffer: 128 * 1024, timeout: 15_000 })
  return stdout.trim().split("\n").map(line => {
    const [changeID, commitID, divergent, current, description, bookmarks] = JSON.parse(line)
    return { head: divergent ? commitID : changeID, commitID, current, divergent, description, bookmarks }
  })
}

type DiffRequest = Omit<Comparison, "type" | "highlights">
export async function cardDiff(directory: string, request: DiffRequest, diffBase?: string, signal?: AbortSignal): Promise<Patch> {
  const { path, start, end, scope, base } = request
  let head = request.head
  if (scope !== "pr" && scope !== "change") throw new Error("Invalid scope.")
  if (scope === "change" && !head) throw new Error("A Change card needs an explicit full head ID from jello_references.")
  if ((head !== undefined && !isRevisionID(head)) || (base !== undefined && (!isRevisionID(base) || !head || scope === "change")))
    throw new Error("Invalid revision ID.")
  if ((start !== undefined || end !== undefined) && !(start && end && Number.isInteger(start) && Number.isInteger(end)
    && start > 0 && start <= end && end <= 1_000_000 && end - start < 400)) throw new Error("Invalid line range.")
  await authorizePath(directory, relativePath(path), true)
  if (!head) {
    const current = await runJJ(["log", "--ignore-working-copy", "--no-graph", "-r", "@", "-T", "commit_id"],
      { cwd: directory, signal, maxBuffer: 4096, timeout: 15_000 })
    head = current.stdout.trim()
  }
  const result = await readRevisionDiff(directory, head, signal, undefined, {
    path, diffBase, readOnly: true, againstMain: scope === "pr" && !base, baseID: base,
  })
  const ids = { head, commitID: result.revision.commitID, ...(result.baseCommitID ? { baseCommitID: result.baseCommitID } : {}) }
  if (!result.patch) return { ...ids, patch: "", note: "File missing or unchanged in this comparison." }
  if (/^(?:Binary files|GIT binary patch)/m.test(result.patch)) return { ...ids, patch: "", note: "Binary change — no text preview." }
  const patch = slicePatch(result.patch, start, end)
  if (!patch) return { ...ids, patch: "", note: "No changes in these new-side lines." }
  if (patch.length > 512 * 1024 || patch.split("\n").length > 2500)
    return { ...ids, patch: "", note: "Preview too large. Specify a smaller line range or open JJ Diff." }
  return { ...ids, patch }
}

export async function setupArtifacts(ctx: Plugin.Context) {
  const base = diffBaseOption(ctx.options.jjDiffBase)
  const authorize = async (sessionID: string, signal: AbortSignal) => {
    const session = await ctx.session.get({ sessionID }, { signal })
    if (session.id !== sessionID || session.projectID !== ctx.location.project.id
      || await realpath(session.location.directory) !== await realpath(ctx.location.directory))
      throw new Error("Session moved or workspace unavailable.")
    return session.location.directory
  }
  await ctx.rpc.register(Artifacts, {
    quote: async (input, { signal }) => {
      const q = input as { sessionID: string; path: string; start: number; end: number }
      return readExcerpt(await authorize(q.sessionID, signal), relativePath(q.path), q.start, q.end, signal)
    },
    diff: async (input, { signal }) => {
      const q = input as DiffRequest & { sessionID: string }
      return withSyntax(await cardDiff(await authorize(q.sessionID, signal), q, base, signal), signal)
    },
  })
  if (ctx.options.artifactGuidance === false) return
  await ctx.session.hook("context", event => {
    event.system.push({ type: "text", text: instructions })
  })
  await ctx.tool.transform(editor => {
    editor.add({
      name: "jello_references", description: "Read recent same-project session links and last snapshotted JJ revisions for Jello cards.",
      input: { type: "object", properties: {}, additionalProperties: false }, options: { codemode: false },
      async execute(_, { sessionID, signal }) {
        const directory = await authorize(sessionID, signal)
        const [sessions, revisions] = await Promise.all([
          ctx.session.list({ project: ctx.location.project.id, limit: 25, order: "desc", archived: false, parentID: null }, { signal }),
          references(directory, signal).catch(() => []),
        ])
        signal.throwIfAborted()
        return { content: JSON.stringify({ sessionID, revisions, sessions: sessions.data
          .filter(s => s.projectID === ctx.location.project.id && (s.projectID !== "global" || s.location.directory === directory))
          .map(s => ({ sessionId: s.id, title: s.title?.slice(0, 240) })) }) }
      },
    })
  })
}
