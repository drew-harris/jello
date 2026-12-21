import { runJJ, validateCommitID } from "../command.ts"
import { resolveDiffBase } from "../diff/base.ts"
import { treeTemplate } from "../tree/model.ts"
import { editChange } from "../tree/edit.ts"
import { abandon } from "../tree/abandon.ts"
import { invalidateBookmarks } from "../tree/bookmarks.ts"
import { boundaries, preview, type Stack, type Change, type StackWrite } from "./model.ts"
import { AsyncCache, abortable } from "../../../shared/server/async-cache.ts"

const limit = 250
type Counts = Pick<Change, "added" | "removed">
const stats = new AsyncCache<Counts>(300_000, 2_000)
const template = treeTemplate.replace('"}\\n"', [
  `',"conflicting":' ++ json(local_bookmarks.filter(|b| b.conflict()).map(|b| b.name()))`,
  '"}\\n"',
].join(" ++ "))

export async function readStack(directory: string, diffBase?: string, signal?: AbortSignal, snapshot = true): Promise<Stack> {
  const opts = { cwd: directory, signal, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
  async function ids(revset: string, update = false) {
    const { stdout } = await runJJ(["log", "--no-graph", ...(update ? [] : ["--ignore-working-copy"]),
      "-r", revset, "--limit", "5", "-T", 'commit_id ++ "\\n"'], opts)
    return stdout.trim().split("\n").filter(Boolean)
  }
  const heads = await ids(`visible_heads() & descendants(@, ${limit + 1})`, snapshot)
  if (heads.length !== 1) throw new Error(heads.length
    ? `Multiple heads above @ (${heads.map(h => h.slice(0, 8)).join(", ")}). Inspect the branches in JJ Log.`
    : `No unique head within ${limit} Changes. Use JJ Log.`)
  const branch = await resolveDiffBase(opts, diffBase)
  const head = `commit_id(${heads[0]})`
  const bases = await ids(`heads(::commit_id(${branch.commitID}) & ::${head})`)
  if (bases.length !== 1) throw new Error(`Ambiguous common ancestor (${bases.length} candidates). Use JJ Log.`)
  const base = bases[0]
  const revset = `commit_id(${base})..${head}`
  const { stdout } = await runJJ(["log", "--ignore-working-copy", "--no-graph", "--limit", String(limit + 1),
    "-r", revset, "-T", template], opts)
  const rows: Change[] = stdout.split("\n").filter(Boolean).map(line => JSON.parse(line))
  if (rows.length > limit) throw new Error(`Stack exceeds ${limit} Changes. Use JJ Log.`)
  const byID = new Map(rows.map(row => [row.commitID, row]))
  const stack: Stack = { base, changes: [], branch: branch.label,
    protectedNames: ["main", "master", "trunk", branch.label.split("@")[0]] }
  let id = heads[0]
  while (id !== base) {
    const row = byID.get(id)
    if (!row || row.parents.length !== 1) throw new Error(`Non-linear history at ${id.slice(0, 8)}. Inspect merge parents in JJ Log.`)
    stack.changes.push(row)
    id = row.parents[0]
    if (row.divergent || row.conflicting.length || boundaries(stack, row).length > 1)
      stack.warning = "Read only: divergent Change, conflicted bookmark or multiple names. Inspect the changes in JJ Log."
    if (row.bookmarks.some(name => stack.protectedNames.includes(name)))
      stack.warning = "Read only: this stack contains a protected default-branch bookmark. Inspect it in JJ Log."
  }
  if (rows.length && !rows.some(c => c.current)) throw new Error("Working copy is outside this stack. Open JJ Log.")
  if (rows.length && (await ids(`parents(children(${revset}) ~ (${revset})) & (${revset})`)).length)
    stack.warning = "Read only: other branches descend from this stack. Open JJ Log."
  // AsyncCache starts all missing loads in microtasks. Coalesce them into one
  // command, retaining the other 249 counts when only the working copy changed.
  if (rows.length && snapshot) {
    const missing: string[] = []
    let batch: Promise<Map<string, Counts>> | undefined
    const load = async () => {
      const revisions = missing.length === rows.length ? revset : missing.map(id => `commit_id(${id})`).join(" | ")
      const result = await runJJ(["log", "--no-graph", "--ignore-working-copy", "-r", revisions,
        "-T", 'commit_id ++ " " ++ diff.stat().total_added() ++ " " ++ diff.stat().total_removed() ++ "\\n"'],
        { ...opts, signal: undefined })
      return new Map(result.stdout.trim().split("\n").map(line => {
        const [id, added, removed] = line.split(" ")
        return [id, { added: Number(added), removed: Number(removed) }] as const
      }))
    }
    const counts = await abortable(Promise.all(rows.map(({ commitID }) => stats.get(`${directory}\0${commitID}`, async () => {
      missing.push(commitID)
      batch ??= Promise.resolve().then(load)
      const value = (await batch).get(commitID)
      if (!value) throw new Error("Stack changed while loading statistics. Refresh Stack.")
      return value
    }))), signal)
    rows.forEach((row, i) => Object.assign(row, counts[i]))
  }
  return stack
}

export async function writeStack(directory: string, op: StackWrite, diffBase?: string, signal?: AbortSignal) {
  const { action, commitID, name = "", value = "" } = op
  validateCommitID(commitID)
  const change = ["describe", "edit", "abandon", "insert"].includes(action)
  const stack = await readStack(directory, diffBase, signal, change)
  preview(stack, op)
  const opts = { cwd: directory, signal, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
  const rev = `commit_id(${commitID})`
  const literal = `exact:${name}`
  const bookmark = (...args: string[]) => runJJ(["bookmark", "--ignore-working-copy", ...args], opts)
  switch (action) {
    case "insert": await runJJ(["new", "--insert-after", rev], opts); break
    case "describe": await runJJ(["describe", "-r", rev, "--message", value], opts); break
    case "edit": await editChange(directory, commitID, signal); break
    case "abandon": await abandon(directory, commitID, signal); break
    case "create": await bookmark("create", "-r", rev, "--", name); break
    case "rename": await bookmark("rename", "--", name, value); break
    case "remove": await bookmark("forget", "--", literal); break
    case "move": {
      const from = stack.changes.find(c => c.bookmarks.includes(name))!
      await bookmark("move", "--from", `commit_id(${from.commitID})`, "--to", rev, "--allow-backwards", "--", literal)
      break
    }
    default: throw new Error("Unknown Stack action.")
  }
  invalidateBookmarks(directory)
  return { saved: true }
}
