import { strict as assert } from "node:assert"
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { groups, preview, range, signature, type Stack, type StackWrite } from "./model"
import { readStack, writeStack } from "./server"
import { stackWriter } from "./writes"
import { readDiffContext, readRevisionDiff } from "../diff/server"
import { diffTabID, parseDiffTabID } from "../diff/tab"

test("linear stack boundaries, exact inclusive comparisons, middle edits and ambiguities", { timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "jello-stack-"))
  const jj = async (...args: string[]) => (await promisify(execFile)("jj", args, { cwd: directory })).stdout.trim()
  const read = () => readStack(directory, "main")
  const op = (s: Stack, index: number, action: StackWrite["action"], name?: string, value?: string): StackWrite =>
    ({ action, name, value, commitID: s.changes[index].commitID, expected: signature(s) })
  const write = (s: Stack, i: number, action: StackWrite["action"], name?: string, value?: string) =>
    writeStack(directory, op(s, i, action, name, value), "main")
  try {
    await jj("git", "init", ".")
    await jj("config", "set", "--repo", "user.name", "Jello")
    await jj("config", "set", "--repo", "user.email", "jello@example.org")
    await writeFile(join(directory, "base"), "base\n")
    await jj("bookmark", "create", "main")
    for (const name of "ABCDE") {
      await jj("new", "-m", name)
      await writeFile(join(directory, name), name + "\n")
    }
    let s = await read()
    assert.deepEqual(groups(s).map(g => [g.name, g.added]), [["", 5]])
    const initial = s
    await write(s, 3, "create", "auth")
    await assert.rejects(write(initial, 1, "create", "settings"), /changed/)
    await write(await read(), 1, "create", "settings")
    s = await read()
    assert.deepEqual(groups(s).map(g => [g.name, g.rows.length, g.base]), [["", 1, "settings"], ["settings", 2, "auth"], ["auth", 2, "main"]])
    const [e, d, c, b, a] = s.changes
    const diff = (i: number, j: number, group?: string) => {
      const parsed = parseDiffTabID(diffTabID(range(directory, s, i, j, group)))!
      return readRevisionDiff(directory, parsed.changeID!, undefined, undefined, parsed)
    }
    assert.equal((await diff(2, 2)).baseCommitID, undefined)
    const pair = await diff(3, 1)
    assert.equal(pair.baseCommitID, a.commitID)
    assert.equal((await diff(1, 2, "settings")).baseCommitID, b.commitID)
    assert.equal((await diff(4, 3, "auth")).baseCommitID, s.base)
    assert.match((await readDiffContext(directory, d.commitID, "B", undefined, pair.baseCommitID)).patch, /\+B/)
    const changedBase = await readRevisionDiff(directory, d.changeID, undefined, d.commitID, { baseID: b.changeID, knownBaseCommitID: a.commitID })
    assert.equal(changedBase.baseCommitID, b.commitID)
    assert.ok(!changedBase.unchanged && !changedBase.patch.includes("+B"))
    assert.notEqual(diffTabID(range(directory, s, 1, 2)), diffTabID(range(directory, s, 3, 1)))
    await assert.rejects(write(s, 4, "move", "settings"), /cross/)
    await write(s, 2, "move", "settings")
    s = await read()
    assert.deepEqual(groups(s).map(g => g.rows.length), [2, 1, 2])
    assert.equal((await diff(2, 2, "settings")).baseCommitID, b.commitID)
    await write(s, 2, "rename", "settings", "topic/settings")
    await write(await read(), 2, "remove", "topic/settings")
    s = await read()
    assert.deepEqual(groups(s).map(g => g.rows.length), [3, 2])
    assert.equal(s.changes[0].commitID, e.commitID)
    await jj("new", "main")
    await writeFile(join(directory, "trunk"), "unrelated\n")
    await jj("bookmark", "move", "main", "--to", "@")
    await jj("edit", e.commitID)
    await jj("new")
    s = await read()
    assert.ok(s.changes[0].empty)
    const full = await readRevisionDiff(directory, s.changes[0].changeID, undefined, undefined, { againstMain: true, diffBase: "main" })
    assert.ok(!full.patch.includes("trunk") && full.patch.includes("+E"))
    assert.equal(full.baseCommitID, initial.base)
    await write(s, 3, "edit")
    s = await read()
    assert.equal(s.changes.find(row => row.current)?.changeID, c.changeID)
    // JJ discards the abandoned empty working copy on edit.
    assert.equal(s.changes[0].changeID, e.changeID)
    await write(s, 2, "describe", undefined, "New C\n\nbody")
    s = await read()
    assert.match(s.changes[2].description, /body/)
    const rewritten = await readRevisionDiff(directory, e.changeID, undefined, e.commitID, { startID: c.changeID })
    assert.equal(rewritten.baseCommitID, b.commitID)
    assert.notEqual(rewritten.revision.commitID, e.commitID)
    assert.match(rewritten.patch, /\+C/)
    await assert.rejects(readRevisionDiff(directory, c.changeID, undefined, undefined, { startID: e.changeID }), /contiguous/)
    await jj("bookmark", "create", "second-name", "-r", b.commitID)
    const multiple = await read()
    assert.match(multiple.warning!, /multiple names/)
    await assert.rejects(write(multiple, 3, "remove", "auth"), /multiple names/)
    await jj("bookmark", "forget", "second-name")
    await write(s, 2, "insert")
    s = await read()
    assert.equal(s.changes[1].parents[0], s.changes[2].commitID)
    assert.ok(s.changes[2].current)
    await jj("describe", "-m", "middle")
    await jj("new")
    await jj("describe", "-m", "sibling")
    await jj("edit", "@-")
    await assert.rejects(read(), /Multiple heads/)
    await jj("new", e.changeID, "children(@) ~ ::change_id(" + e.changeID + ")")
    await assert.rejects(read(), /Non-linear/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("optimistic moves coalesce around in-flight write and roll back on failure", async () => {
  const s: Stack = { base: "fork", branch: "main", protectedNames: [], changes: Array.from("EDCBA", commitID =>
    ({ commitID, changeID: commitID, changeIDPrefix: commitID, parents: [], description: "", author: "", timestamp: "",
      current: false, immutable: false, empty: false, conflict: false, divergent: false, added: 0, removed: 0, conflicting: [],
      bookmarks: commitID === "A" ? ["topic"] : [] })) }
  const calls: string[] = []
  let pending: Stack | undefined
  let failure: unknown
  const writer = stackWriter(async op => {
    calls.push(op.commitID)
    if (calls.length === 2) throw new Error("remote unavailable")
  }, value => { pending = value }, err => { failure = err })
  const move = (commitID: string) => {
    const stack = pending ?? s
    return writer.submit(stack, { action: "move", commitID, name: "topic", expected: signature(stack) })
  }
  const result = move("B")
  void move("C")
  void move("D")
  assert.equal(pending?.changes[1].bookmarks[0], "topic")
  await assert.rejects(result, /unavailable/)
  assert.deepEqual(calls, ["B", "D"])
  assert.ok(failure)
  assert.equal(pending, undefined)
  assert.throws(() => preview(s, { action: "remove", name: "topic", commitID: "B", expected: signature(s) }))
})
