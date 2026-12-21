import { runJJ, validateCommitID } from "../command.ts"
import { parseRevisions, revisionTemplate, type Revision } from "../overview.ts"
import { resolveDiffBase } from "./base.ts"
import { isRevisionID } from "./tab.ts"

export function revisionExpression(id: string) {
  if (!isRevisionID(id)) throw new Error("Invalid commit ID or change ID")
  return `${/^[k-z]/.test(id) ? "change_id" : "commit_id"}(${id})`
}

// Load only the requested file, pinned to the same immutable revision as the
// initial patch. A full-context diff also handles merged parents correctly.
export async function readDiffContext(directory: string, commitID: string, path: string, signal?: AbortSignal, baseCommitID?: string): Promise<{ patch: string }> {
  validateCommitID(commitID, "Invalid commit ID")
  if (baseCommitID !== undefined) validateCommitID(baseCommitID, "Invalid base commit ID")
  if (!path || path.includes("\0") || path.startsWith("/") || path.split("/").some((part) => part === "..")) throw new Error("Invalid file path")
  const result = await runJJ(["diff", "--ignore-working-copy", "--git", "--context=2147483647",
    ...(baseCommitID ? ["--from", revisionExpression(baseCommitID), "--to", revisionExpression(commitID)] : ["-r", revisionExpression(commitID)]),
    "--", `file:${JSON.stringify(path)}`], { cwd: directory, signal, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })
  return { patch: result.stdout }
}

export interface RevisionDiff {
  patch: string
  revision: Revision
  workingCopySource?: boolean
  baseCommitID?: string
  baseBranch?: string
  unchanged?: boolean
}

const identityTemplate = [
  '"{"',
  "'\"commitID\":' ++ json(self.commit_id())",
  "',\"changeID\":' ++ json(self.change_id())",
  "',\"current\":' ++ json(current_working_copy)",
  "',\"divergent\":' ++ json(divergent)",
  "',\"empty\":' ++ json(empty)",
  "',\"parents\":' ++ json(parents.map(|parent| parent.commit_id()))",
  '"}\\n"',
].join(" ++ ")

export async function readRevisionDiff(directory: string, commitID: string, signal?: AbortSignal, knownCommitID?: string,
  comparison?: { againstMain?: boolean; knownBaseCommitID?: string; diffBase?: string; startID?: string; baseID?: string;
    path?: string; readOnly?: boolean; context?: number }): Promise<RevisionDiff> {
  // Normal tabs follow a full change ID; divergent tabs pin an exact commit.
  // Never accept arbitrary revsets, abbreviations, or options.
  const byChange = /^(?:[k-z]{32}|[k-z]{64})$/.test(commitID)
  if (!byChange) validateCommitID(commitID, "Invalid commit ID or change ID")
  const lower = comparison?.startID ?? comparison?.baseID
  if (lower !== undefined && (!isRevisionID(lower) || comparison?.againstMain || (comparison?.startID && comparison.baseID)))
    throw new Error("Invalid comparison base.")
  if (knownCommitID !== undefined) validateCommitID(knownCommitID, "Invalid known commit ID")
  if (comparison?.knownBaseCommitID !== undefined) validateCommitID(comparison.knownBaseCommitID, "Invalid known base commit ID")
  const options = { cwd: directory, signal, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }
  // A working-copy snapshot rewrites its commit hash. Compare full change IDs
  // so this tab follows that change only while it is still the working copy.
  const identities = await runJJ(["log", "--ignore-working-copy", "--no-graph",
    "-r", `${revisionExpression(commitID)} | @`, "-T", identityTemplate], options)
  const commits = identities.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as {
    commitID: string; changeID: string; current: boolean; divergent: boolean; empty: boolean; parents: string[]
  })
  const matches = commits.filter((commit) => byChange ? commit.changeID === commitID : commit.commitID === commitID)
  if (matches.length !== 1) throw new Error("Change not found or divergent. Reopen a specific version from JJ Tree.")
  const original = matches[0]
  const current = commits.find((commit) => commit.current)
  // JJ Log opens a pinned comparison as two commit IDs. Even if one is
  // currently @, the full diff must keep the same endpoints as the preview.
  const pinned = !byChange && !!comparison?.baseID && /^[0-9a-f]+$/.test(comparison.baseID)
  const live = !pinned && !comparison?.readOnly && !!original && original.changeID === current?.changeID && !original.divergent && !current.divergent
  const emptyParent = current?.empty && current.parents.length === 1 && current.parents[0] === original.commitID
  // Only snapshot historical tabs when they may be the source of an empty @.
  // Check again after snapshotting: unrecorded edits can make @ non-empty.
  let workingCopySource = live
  if (!live && !pinned && emptyParent && !comparison?.readOnly) {
    const snapshot = await runJJ(["log", "--no-graph", "-r", "@", "-T", identityTemplate], options)
    const checkout = JSON.parse(snapshot.stdout.trim()) as typeof original
    workingCopySource = checkout.empty && checkout.parents.length === 1 && checkout.parents[0] === original.commitID
  }
  // Pin both metadata and patch to an exact commit. Only live tabs follow @;
  // the empty-parent check above never changes a historical tab's revision.
  const metadata = await runJJ(["log", ...(!live ? ["--ignore-working-copy"] : []), "--no-graph",
    "-r", live ? "@" : revisionExpression(original.commitID), "-T", revisionTemplate], options)
  const revision = parseRevisions(metadata.stdout)[0]
  if (!revision) throw new Error("Revision not found")
  if (live && (revision.fullChangeID !== original.changeID || revision.divergent)) throw new Error("Checkout changed. Refresh the diff.")
  let baseCommitID: string | undefined
  let baseBranch: string | undefined
  if (comparison?.againstMain) {
    const branch = await resolveDiffBase(options, comparison.diffBase)
    baseBranch = branch.label
    // Three-dot/PR semantics: default-branch-only changes must not appear as reversals.
    // Pin the base too, so context expansion never resolves a moved bookmark.
    const bases = await runJJ(["log", "--ignore-working-copy", "--no-graph",
      "-r", `heads(::commit_id(${branch.commitID}) & ::commit_id(${revision.commitID}))`, "-T", 'commit_id ++ "\\n"'], options)
    const ids = bases.stdout.trim().split("\n").filter(Boolean)
    if (ids.length !== 1) throw new Error(`PR diff requires a single common ancestor with ${baseBranch}.`)
    baseCommitID = ids[0]
  } else if (lower) {
    const result = await runJJ(["log", "--ignore-working-copy", "--no-graph", "-r", revisionExpression(lower),
      "-T", identityTemplate], options)
    const matches = result.stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as typeof original)
    const bottom = matches[0]
    if (matches.length !== 1 || (bottom.commitID !== lower && (bottom.changeID !== lower || bottom.divergent)))
      throw new Error("Ambiguous or missing base. Select a version in JJ Tree.")
    if (comparison?.startID) {
      if (bottom.parents.length !== 1) throw new Error("Range must start at a single-parent Change.")
      const ancestry = await runJJ(["log", "--ignore-working-copy", "--no-graph", "--limit", "2", "-r",
        `commit_id(${bottom.commitID})::commit_id(${revision.commitID}) & (merges() | commit_id(${bottom.commitID}))`,
        "-T", 'commit_id ++ "\\n"'], options)
      if (ancestry.stdout.trim() !== bottom.commitID) throw new Error("Range is no longer contiguous. Select another range.")
    }
    baseCommitID = comparison?.startID ? bottom.parents[0] : bottom.commitID
  }
  const base = baseCommitID ? { baseCommitID, ...(baseBranch ? { baseBranch } : {}) } : {}
  // The client already holds the patch for this immutable hash. Avoid the
  // expensive diff command and sending megabytes over the remote connection.
  if (revision.commitID === knownCommitID && baseCommitID === comparison?.knownBaseCommitID)
    return { revision, workingCopySource, ...base, patch: "", unchanged: true }
  const diff = await runJJ(["diff", "--ignore-working-copy", "--git", `--context=${comparison?.context ?? 6}`,
    ...(baseCommitID ? ["--from", revisionExpression(baseCommitID), "--to", revisionExpression(revision.commitID)] : ["-r", revisionExpression(revision.commitID)]),
    ...(comparison?.path ? ["--", `file:${JSON.stringify(comparison.path)}`] : [])], options)
  return { patch: diff.stdout, revision, workingCopySource, ...base }
}
