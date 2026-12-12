import { test } from "node:test"
import { strict as assert } from "node:assert"
import { mkdtemp, rm, writeFile, unlink } from "node:fs/promises"
import { execFile } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import type { OpenCodeClient } from "@opencode/client"
import { highlights, parseCard } from "./model"
import { cardDiff, references } from "./server"
import { linkedSession } from "./queries"

test("only complete JSON references render and bounds are enforced", () => {
  const quote = JSON.stringify({ path: "a.ts", line: 3, highlight: ["1-3", 3, "2-6"] })
  assert.deepEqual(parseCard("jello-quote", quote), { type: "quote", path: "a.ts", start: 3, end: 3, highlights: [[3, 3]] })
  assert.deepEqual(highlights(["8-20", 3, "1-4", 9, 30], 2, 12), [[2, 4], [8, 12]])
  assert.equal(parseCard("typescript", quote), undefined)
  assert.equal(parseCard("jello:quote", quote), undefined)
  for (const bad of [quote.slice(0, -1), quote + " text", "{}", "null", "[]", "1", '{"line":1,"path":"/src"}',
    '{"line":1,"path":"../src"}', '{"line":1,"path":"a.ts","source":"injected"}', " ".repeat(16385)]) {
    assert.equal(parseCard("jello-quote", bad), undefined)
  }
  for (const line of [-1, 0, 0.5, "1", 1_000_001])
    assert.equal(parseCard("jello-quote", JSON.stringify({ path: "a", line })), undefined)
  assert.ok(parseCard("jello-stack", '{"frames":[{"symbol":"entry","depth":6},{"symbol":"exit","line":1,"path":"x"}]}'))
  for (const frames of [[], Array(25).fill({ symbol: "x" }), [{ symbol: "x", depth: 7 }], [{ symbol: "x", path: "x" }]])
    assert.equal(parseCard("jello-stack", JSON.stringify({ frames })), undefined)
  assert.ok(parseCard("jello-session", '{"sessionId":"ses_fixture"}'))
  assert.equal(parseCard("jello-session", '{"sessionId":"ses_fixture/other"}'), undefined)
  assert.equal(parseCard("jello-session", '{"sessionId":"ses_fixture","server":"attacker"}'), undefined)
  for (const highlight of ["3-2", 0, [1, {}], "1-1000001", Array(101).fill(1)])
    assert.equal(parseCard("jello-quote", JSON.stringify({ path: "a", line: 1, highlight })), undefined)
  assert.ok(parseCard("jello-diff", '{"path":"a.ts"}'))
  assert.equal(parseCard("jello-diff", '{"path":"a","head":"@"}'), undefined)
})

test("missing and other-project session references never resolve", async () => {
  const client = { session: { get: async ({ sessionID }: { sessionID: string }) => {
    if (sessionID === "deleted") throw new Error("gone")
    return { id: sessionID, projectID: sessionID === "other" ? "b" : "a", title: "Server title" }
  } } } as unknown as OpenCodeClient
  const load = (id: string) => linkedSession(client, "current", id, new AbortController().signal)
  await assert.rejects(load("deleted"))
  await assert.rejects(load("other"))
  assert.equal((await load("accessible")).title, "Server title")
})

test("head references survive new, reload, deletion, literal path filtering and unrelated branch advancement", { timeout: 30_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "jello-cards-"))
  const jj = async (...args: string[]) => (await promisify(execFile)("jj", args, { cwd: root })).stdout.trim()
  try {
    await jj("git", "init", ".")
    await jj("config", "set", "--repo", "user.name", "Jello")
    await jj("config", "set", "--repo", "user.email", "jello@example.org")
    const path = "literal [1].ts"
    await writeFile(join(root, path), "base\n")
    await jj("bookmark", "create", "main")
    await jj("new", "-m", "one")
    await writeFile(join(root, path), "one\n")
    await writeFile(join(root, "other.ts"), "other\n")
    await jj("status")
    const head = (await references(root)).find(r => r.current)!.head
    const first = { scope: "change" as const, path, head }
    const original = await cardDiff(root, first)
    assert.match(original.patch, /\+one/)
    assert.ok(!original.patch.includes("other.ts"))
    await jj("describe", "-m", "rewritten")
    const rewritten = await cardDiff(root, first)
    assert.notEqual(rewritten.commitID, original.commitID)
    assert.equal(rewritten.patch, original.patch)
    await jj("new", "-m", "two")
    await unlink(join(root, path))
    await jj("status")
    const second = (await references(root)).find(r => r.current)!.head
    assert.notEqual(head, second)
    const pair = await cardDiff(root, { scope: "pr", path, head: second, base: head })
    assert.equal(pair.baseCommitID, rewritten.commitID)
    assert.match(pair.patch, /-one/)
    assert.equal((await cardDiff(root, JSON.parse(JSON.stringify(first)))).patch, original.patch)
    assert.match((await cardDiff(root, { ...first, head: second, start: 1, end: 1 })).patch, /-one/)
    assert.match((await cardDiff(root, { ...first, start: 5, end: 10 })).note!, /No changes/)
    await assert.rejects(cardDiff(root, { ...first, head: undefined }), /explicit/)
    await assert.rejects(cardDiff(root, { ...first, head: "all()" }), /revision/)
    await assert.rejects(cardDiff(root, { ...first, path: "../outside" }))
    await jj("new", "main")
    await writeFile(join(root, "trunk"), "trunk\n")
    await jj("bookmark", "move", "main", "--to", "@")
    const branch = await cardDiff(root, { scope: "pr", path: "trunk", head: second }, "main")
    assert.equal(branch.patch, "")
    assert.match(branch.note!, /unchanged/)
    await jj("edit", second)
    await writeFile(join(root, path), "unsnapshotted\n")
    const snapshot = await cardDiff(root, { scope: "pr", path }, "main")
    assert.ok(!snapshot.patch.includes("unsnapshotted"))
    assert.equal(snapshot.commitID, await jj("log", "--ignore-working-copy", "-r", "@", "--no-graph", "-T", "commit_id"))
  } finally { await rm(root, { recursive: true, force: true }) }
})
