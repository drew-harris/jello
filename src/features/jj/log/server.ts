import { CommandError } from "../../../shared/server/command.ts"
import { runJJ, validateCommitID } from "../command.ts"
import { revisionExpression } from "../diff/server.ts"
import { parseHistory, treeTemplate, type TreeHistory } from "../tree/model.ts"
import { readTree } from "../tree/server.ts"

export async function readLog(directory: string, limit: number, signal?: AbortSignal, revset = ""): Promise<TreeHistory> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error("Log limit must be an integer from 1 to 2000.")
  const expression = revset.trim()
  if (!expression) return readTree(directory, limit, signal)
  if (expression.length > 1024) throw new Error("Revset must be at most 1024 characters.")
  if (expression.includes("\0")) throw new Error("Invalid NUL character in revset.")

  // Keep the entire editor value in one argument, even if it starts with a dash.
  const { stdout } = await runJJ([
    "log", "--no-graph", "--limit", String(limit + 1), "--template", treeTemplate, `--revisions=${expression}`,
  ], { cwd: directory, signal, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 })
  return parseHistory(stdout, limit)
}

export async function readLogPreview(directory: string, commitID: string, signal?: AbortSignal, baseCommitID?: string): Promise<{ patch: string }> {
  validateCommitID(commitID, "Invalid commit ID")
  if (baseCommitID !== undefined) validateCommitID(baseCommitID, "Invalid base commit ID")
  const target = revisionExpression(commitID)
  const revisions = baseCommitID ? ["--from", revisionExpression(baseCommitID), "--to", target] : ["-r", target]
  try {
    const { stdout } = await runJJ(["diff", "--ignore-working-copy", "--git", "--context=3", ...revisions],
      { cwd: directory, signal, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 })
    return { patch: stdout }
  } catch (error) {
    if (error instanceof CommandError && (error.cause as NodeJS.ErrnoException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw new Error("Preview exceeds 2 MiB. Open JJ Diff to view the full diff.")
    throw error
  }
}

export async function rebaseLogChange(directory: string, commitID: string, destinationID: string, signal?: AbortSignal): Promise<void> {
  validateCommitID(commitID, "Invalid commit ID")
  validateCommitID(destinationID, "Invalid destination commit ID")
  if (commitID === destinationID) throw new Error("Cannot rebase a change onto itself.")
  if (/^0+$/.test(commitID)) throw new Error("Cannot rebase the root commit.")

  // Snapshot once for both checks. Explicit IDs can bring hidden commits into
  // all(), so require ancestry of a visible head instead.
  const source = `${revisionExpression(commitID)} & ::visible_heads()`
  const destination = `${revisionExpression(destinationID)} & ::visible_heads()`
  const options = { cwd: directory, signal, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
  const { stdout } = await runJJ(["log", "--no-graph", "-r", `(${source}) | (${destination})`,
    "-T", 'commit_id ++ " " ++ json(immutable) ++ "\\n"'], options)
  const commits = new Map(stdout.trim().split("\n").map(line => {
    const [id, immutable] = line.split(" ")
    return [id, immutable]
  }))
  if (!commits.has(commitID) || !commits.has(destinationID))
    throw new Error("Rebase source or destination is missing or no longer visible. Refresh JJ Log.")
  if (commits.get(commitID) === "true") throw new Error("Cannot rebase an immutable change.")

  // Recheck both IDs in the write itself in case another snapshot hid either.
  await runJJ(["rebase", "--revisions", `exactly(${source}, 1)`, "--onto", `exactly(${destination}, 1)`], options)
}
