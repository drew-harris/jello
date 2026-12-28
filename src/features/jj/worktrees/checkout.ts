import { lstat, opendir, readdir, readFile, realpath } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { runCommand } from "../../../shared/server/command.ts"
import { validateCommitID } from "../command.ts"
import type { JJWorktreeOptions } from "./options.ts"
import { contains, missing } from "./repository.ts"
import type { workspaceTools } from "./strategy.ts"

async function exists(path: string) {
  try { await lstat(path); return true } catch (e) { if (missing(e)) return false; throw e }
}

type Tools = ReturnType<typeof workspaceTools>
// Gitlinks in the reviewed tree are authoritative even if .gitmodules is absent.
export async function submodulePaths(jj: Tools["jj"], root: string, signal: AbortSignal, revision: string) {
  const { stdout } = await jj(["file", "list", "--ignore-working-copy", "-r", revision, "-T",
    String.raw`if(file_type == "git-submodule", json(path) ++ "\n")`], root, signal)
  return stdout.split("\n").filter(Boolean).map(line => JSON.parse(line) as string)
}

export async function populatedSubmodules(root: string, paths: string[], signal: AbortSignal) {
  const populated: string[] = []
  for (const path of paths) {
    signal.throwIfAborted()
    const dir = join(root, path)
    try {
      if (!contains(root, dir) || await realpath(dir) !== dir)
        throw new Error(`Review the linked submodule path manually: ${path}`)
      const entries = await opendir(dir)
      try { if (await entries.read()) populated.push(path) }
      finally { await entries.close() }
    } catch (error) { if (!missing(error)) throw error }
  }
  return populated
}

export async function snapshot(tools: Tools, signal: AbortSignal, root: string, name: string, commitID: string) {
  // Read all three identifiers from the same operation that snapshots the
  // target. Another workspace can be on the very same commit.
  const current = "working_copies.filter(|w| w.current_workspace())"
  const template = [
    "commit_id", `json(${current}.map(|w| w.name()))`, `json(${current}.map(|w| w.root()))`,
    "json(parents.map(|p| p.commit_id()))",
  ].join(' ++ "\\n" ++ ')
  const { stdout } = await tools.jj(["log", "--no-graph", "-r", "@", "-T", `if(!conflict, ${template})`], root, signal)
  const [head, names, roots, parents] = stdout.split("\n")
  if (head !== commitID || names !== JSON.stringify([name]) || roots !== JSON.stringify([root]))
    throw new Error("Workspace changed or has conflicts. Refresh JJ Log and review it again.")
  return JSON.parse(parents) as string[]
}

// Cleanup may discard ignored files after explicit confirmation. It must never
// silently discard a staged version, an unsnapshotted file or another checkout.
export async function checkCheckout(root: string, main: string, commitID: string, name: string,
  options: JJWorktreeOptions, tools: Tools, signal: AbortSignal, knownPaths?: string[]) {
  const jj = async (...args: string[]) => (await tools.jj(args, root, signal)).stdout
  const git = async (cwd: string, ...args: string[]) => (await runCommand("git",
    ["--no-optional-locks", "--no-replace-objects", ...args],
    { cwd, signal, timeout: options.readTimeoutMs, maxBuffer: options.maxOutputBytes })).stdout.replace(/\r?\n$/, "")
  const marker = join(root, ".git")
  const [colocated, sparse, current] = await Promise.all([
    exists(marker),
    jj("sparse", "list", "--ignore-working-copy"),
    jj("workspace", "list", "--ignore-working-copy", "-T", "if(current_workspace, name)"),
  ])
  if (sparse.trim() !== ".")
    throw new Error("Review sparse workspaces manually before removal.")
  if (current !== name) throw new Error("JJ workspace registration does not match the checkout.")

  let admin = ""
  if (colocated) {
    const [common, registration] = await Promise.all([
      git(main, "rev-parse", "--path-format=absolute", "--git-common-dir"),
      git(root, "rev-parse", "--path-format=absolute", "--absolute-git-dir", "--show-toplevel", "--git-common-dir"),
    ])
    const paths = registration.split("\n")
    admin = paths[0]
    if (paths.length !== 3 || paths[1] !== root || paths[2] !== common ||
        !(await lstat(marker)).isFile() || dirname(admin) !== join(common, "worktrees") ||
        await realpath(admin) !== admin ||
        resolve(admin, (await readFile(join(admin, "gitdir"), "utf8")).replace(/\r?\n$/, "")) !== marker)
      throw new Error("Git worktree registration does not point back to this checkout.")
    const markers = new Set(await readdir(admin))
    for (const item of ["locked", "index.lock", "MERGE_HEAD", "REVERT_HEAD", "CHERRY_PICK_HEAD",
      "rebase-merge", "rebase-apply", "sequencer", "BISECT_START"])
      if (markers.has(item)) throw new Error(`Finish Git operations and unlock the worktree first (${item}).`)
    const trees = (await git(main, "worktree", "list", "--porcelain", "-z")).split("\0\0")
    const entry = trees.find(t => t.startsWith(`worktree ${root}\0`))
    if (!entry || entry === trees[0] || !entry.includes("\0detached") ||
        trees.some(t => t !== entry && t.startsWith("worktree ") && contains(root, t.split("\0")[0].slice(9))))
      throw new Error("Cleanup requires a standalone, detached Git worktree.")
    // Check the index before letting JJ import anything from Git.
    const [flags] = await Promise.all([
      git(root, "ls-files", "-v", "-z"),
      git(root, "diff", "--cached", "--quiet", "--no-ext-diff", "--ignore-submodules=none", "HEAD", "--").catch(() => {
        throw new Error("Cannot verify a clean Git index. Save staged changes before cleanup.")
      }),
    ])
    if (/(?:^|\0)[a-zS] /.test(flags)) throw new Error("Git skips changes to some files. Review the checkout manually.")
  }

  const [parent, other] = await snapshot(tools, signal, root, name, commitID)
  const paths = knownPaths ?? await submodulePaths(tools.jj, root, signal, `commit_id(${commitID})`)
  const populated = await populatedSubmodules(root, paths, signal)
  const tracked = async () => {
    const files = await jj("file", "list", "--ignore-working-copy", "-r", `commit_id(${commitID})`, "-T", String.raw`json(path) ++ "\n"`)
    return new Set<string>(files.split("\n").filter(Boolean).map(line => JSON.parse(line)))
  }
  if (colocated) {
    const gitHead = await git(root, "rev-parse", "HEAD")
    if (parent !== gitHead) {
      validateCommitID(parent)
      validateCommitID(gitHead)
      const history = (await jj("evolog", "--ignore-working-copy", "-r", `commit_id(${parent})`, "--no-graph",
        "-T", String.raw`commit.commit_id() ++ " " ++ commit.change_id() ++ "\n"`)).split("\n")
      const [first, change] = history[0].split(" ")
      if (other || first !== parent || !change || !history.includes(`${gitHead} ${change}`) ||
          await git(root, "rev-parse", `${parent}^{tree}`) !== await git(root, "rev-parse", `${gitHead}^{tree}`))
        throw new Error("Git HEAD does not match the JJ parent or a verified equivalent rewrite.")
    }
    const status = await git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none")
    let files: Set<string> | undefined
    for (const item of status.split("\0")) {
      if (!item || /^ [MDT] /.test(item)) continue
      if (/^(?: A|\?\?) /.test(item) && (files ??= await tracked()).has(item.slice(3))) continue
      throw new Error(`Save staged or untracked files before cleanup: ${item.slice(3)}`)
    }
  } else {
    // Without Git's ignore inventory, require every file to be in the snapshot.
    const files = await tracked()
    async function visit(dir: string) {
      for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
        signal.throwIfAborted()
        if (!dir && item.name === ".jj") continue
        const path = join(dir, item.name)
        if (item.isDirectory() && paths.includes(path)) continue
        if (item.isDirectory() && ![".git", ".jj"].includes(item.name)) await visit(path)
        else if (!files.has(path) || !(item.isFile() || item.isSymbolicLink()))
          throw new Error(`Move untracked or ignored files before cleanup: ${path}`)
      }
    }
    await visit("")
  }
  const stamps = await Promise.all([root, join(root, ".jj"), join(root, ".jj", "repo"), main, ...(admin ? [admin, marker] : [])]
    .map(async path => {
      const stat = await lstat(path, { bigint: true })
      return [path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]
    }))
  return { stamp: JSON.stringify(stamps), paths, populated }
}
