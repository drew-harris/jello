import { strict as assert } from "node:assert"
import { execFile, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import type { Plugin } from "@opencode/plugin"
import { CommandError } from "../../../shared/server/command"
import { setupJJ } from "../server"
import { readTree } from "../tree/server"
import { readRevisionDiff } from "../diff/server"
import { readLog, readLogPreview, rebaseLogChange } from "./server"
import { logView, workspaces } from "./model"

const execute = promisify(execFile)
const available = spawnSync("jj", ["--version"]).status === 0

function repoTest(name: string, run: (directory: string, jj: (...args: string[]) => Promise<string>) => Promise<void>) {
  test(name, { skip: !available, timeout: 30_000 }, async () => {
    const temp = join(tmpdir(), "opencode")
    await mkdir(temp, { recursive: true })
    const directory = await mkdtemp(join(temp, "jello-log-"))
    const jj = async (...args: string[]) => (await execute("jj", args, { cwd: directory })).stdout.trim()
    try {
      await jj("--config", 'user.name="Log Test"', "--config", 'user.email="log@example.org"', "git", "init", ".")
      await jj("config", "set", "--repo", "user.name", "Log Test")
      await jj("config", "set", "--repo", "user.email", "log@example.org")
      await run(directory, jj)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}

repoTest("log uses the configured tree default, supports custom revsets and paginates in tree order", async (directory, jj) => {
  await jj("describe", "-m", "first change")
  await jj("new", "-m", "second")
  await jj("config", "set", "--repo", "revsets.log", "@-")
  const expected = await readTree(directory, 20)
  assert.deepEqual(expected.commits.map(c => c.description.trim()), ["first change"])
  assert.deepEqual(await readLog(directory, 20), expected)
  assert.deepEqual(await readLog(directory, 1, undefined, " \t\n"), expected)
  assert.deepEqual(await readLog(directory, 2000, undefined, '  description(substring:"first change")  '), expected)
  assert.deepEqual(await readLog(directory, 1, undefined, "none()"), { commits: [], hasMore: false })
  const page = await readLog(directory, 1, undefined, "@ | @-")
  assert.equal(page.hasMore, true)
  assert.equal(page.commits.length, 1)
  assert.equal(page.commits[0].current, true)
  await jj("config", "set", "--repo", "revsets.log", "::")
  assert.deepEqual(await readLog(directory, 3, undefined, "::"), await readTree(directory, 3))
})

repoTest("log returns every workspace at a shared commit in one revision", async (directory, jj) => {
  const other = await mkdtemp(join(tmpdir(), "opencode", "shared-copy-"))
  try {
    await jj("describe", "-m", "shared")
    const id = await jj("log", "-r", "@", "--no-graph", "-T", "commit_id")
    await jj("workspace", "add", "--name", "second copy", "--no-colocate", other)
    await execute("jj", ["edit", id], { cwd: other })
    const { commits } = await readLog(directory, 10, undefined, "working_copies()")
    assert.equal(commits.length, 1)
    assert.deepEqual(workspaces(commits[0]).map(w => [w.name, w.root]), [
      ["default", await realpath(directory)], ["second copy", await realpath(other)],
    ])
    assert.equal(logView(commits, "SECOND").rows.length, 1)
  } finally { await rm(other, { recursive: true, force: true }) }
})

repoTest("log bounds inputs and passes option-like text only as one revset argument", async (directory) => {
  for (const limit of [0, 1.5, 2001]) await assert.rejects(readLog(directory, limit), /limit/)
  await assert.rejects(readLog(directory, 1, undefined, "x".repeat(1025)), /1024/)
  await assert.rejects(readLog(directory, 1, undefined, "@\0"), /NUL/)
  for (const value of ["--help", "@ --limit=0", "@; jj new", "bad("]) {
    await assert.rejects(readLog(directory, 1, undefined, `  ${value}  `), (error: unknown) => {
      assert.ok(error instanceof CommandError)
      assert.equal(error.args.at(-1), `--revisions=${value}`)
      assert.ok(!error.args.includes(value))
      return true
    })
  }
})

repoTest("preview returns three context lines for an exact commit or snapshot pair without snapshotting edits", async (directory, jj) => {
  const file = join(directory, "lines.txt")
  const before = "1\n2\n3\n4\n5\n6\n7\n8\n9\n"
  await writeFile(file, before)
  await jj("new")
  await writeFile(join(directory, "middle.txt"), "middle\n")
  await jj("new")
  await writeFile(file, before.replace("5", "changed"))
  const [tip, , base] = (await readLog(directory, 3, undefined, "::@")).commits
  await writeFile(file, "unrecorded\n")
  const { patch } = await readLogPreview(directory, tip.commitID)
  assert.match(patch, /^diff --git a\/lines.txt b\/lines.txt/m)
  assert.match(patch, /@@ -2,7 \+2,7 @@/)
  assert.match(patch, /-5\n\+changed/)
  assert.doesNotMatch(patch, /middle|unrecorded/)
  const pair = await readLogPreview(directory, tip.commitID, undefined, base.commitID)
  assert.match(pair.patch, /\+middle/)
  assert.match(pair.patch, /-5\n\+changed/)
  assert.doesNotMatch(pair.patch, /unrecorded/)
  const full = await readRevisionDiff(directory, tip.commitID, undefined, undefined, { baseID: base.commitID })
  assert.equal(full.revision.commitID, tip.commitID)
  assert.equal(full.baseCommitID, base.commitID)
  assert.match(full.patch, /\+middle/)
  assert.doesNotMatch(full.patch, /unrecorded/)
  assert.equal(await jj("log", "--ignore-working-copy", "--no-graph", "-r", "@", "-T", "commit_id"), tip.commitID)
  for (const invalid of ["", "@", "--help", tip.changeID, tip.commitID.slice(0, 12), "k".repeat(64)]) {
    await assert.rejects(readLogPreview(directory, invalid), /Invalid commit ID/)
    await assert.rejects(readLogPreview(directory, tip.commitID, undefined, invalid), /Invalid base commit ID/)
    await assert.rejects(rebaseLogChange(directory, invalid, base.commitID), /Invalid commit ID/)
    await assert.rejects(rebaseLogChange(directory, tip.commitID, invalid), /Invalid destination commit ID/)
  }
})

repoTest("preview directs oversized patches to the full diff", async (directory, jj) => {
  await jj("config", "set", "--repo", "snapshot.max-new-file-size", "4194304")
  await writeFile(join(directory, "large.txt"), "x".repeat(2 * 1024 * 1024) + "\n")
  const id = await jj("log", "--no-graph", "-r", "@", "-T", "commit_id")
  await assert.rejects(readLogPreview(directory, id), /2 MiB.*full diff/)
})

repoTest("logRebase serializes writes, moves only one change and leaves its child behind", async (directory, jj) => {
  await jj("describe", "-m", "base")
  await jj("new", "-m", "source")
  await jj("new", "-m", "child")
  await jj("new", "@--", "-m", "destination")
  const id = (name: string) => jj("log", "--no-graph", "-r", `description(substring:"${name}")`, "-T", "commit_id")
  const commitID = await id("source")
  const destinationID = await id("destination")
  const base = await id("base")
  type Handler = (input: unknown, context: { signal: AbortSignal }) => Promise<unknown>
  let rebase!: Handler
  await setupJJ({ options: {}, rpc: { register: async (_contract: unknown, handlers: Record<string, Handler>) => {
    rebase = handlers.logRebase
  } } } as unknown as Plugin.Context)
  const submit = () => rebase({ directory, commitID, destinationID }, { signal: new AbortController().signal })
  const [first, second] = await Promise.allSettled([submit(), submit()])
  assert.deepEqual(first, { status: "fulfilled", value: { rebased: true } })
  assert.equal(second.status, "rejected")
  assert.match(second.reason.message, /no longer visible/)
  const { commits } = await readLog(directory, 10, undefined, "::")
  assert.deepEqual(commits.find(c => c.description.trim() === "source")?.parents, [destinationID])
  assert.deepEqual(commits.find(c => c.description.trim() === "child")?.parents, [base])
  assert.ok(!commits.some(c => c.commitID === commitID))
})

repoTest("rebase rejects self, root, immutable, missing and hidden endpoints at the current snapshot", async (directory, jj) => {
  await jj("describe", "-m", "base")
  await jj("new", "-m", "source")
  await jj("new", "-m", "destination")
  await jj("config", "set", "--repo", 'revset-aliases."immutable_heads()"', 'description(substring:"base")')
  const [destination, source, base, root] = (await readLog(directory, 4, undefined, "::@")).commits
  const rebase = (from: string, to: string) => rebaseLogChange(directory, from, to)
  await assert.rejects(rebase(source.commitID, source.commitID), /itself/)
  await assert.rejects(rebase(root.commitID, source.commitID), /root/)
  await assert.rejects(rebase(base.commitID, destination.commitID), /immutable/)
  await assert.rejects(rebase("f".repeat(40), destination.commitID), /missing/)
  await assert.rejects(rebase(source.commitID, "f".repeat(40)), /missing/)
  await writeFile(join(directory, "dirty.txt"), "unsnapshotted\n")
  await assert.rejects(rebase(source.commitID, destination.commitID), /no longer visible/)
  await assert.rejects(rebase(destination.commitID, root.commitID), /no longer visible/)
  const { commits } = await readLog(directory, 10, undefined, "::")
  assert.ok(!commits.some(c => c.commitID === destination.commitID))
  assert.deepEqual(commits[0].parents, [source.commitID])
  assert.deepEqual(commits[1].parents, [base.commitID])
})
