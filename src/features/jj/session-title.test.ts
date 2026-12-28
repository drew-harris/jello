import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { runJJ } from "./command.ts"
import { watchSessionTitles } from "./session-title.ts"

test("first session rename describes only the original, still blank JJ change", {
  skip: spawnSync("jj", ["--version"]).status !== 0,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "jello-title-"))
  const jj = async (...args: string[]) => (await runJJ(args, { cwd: directory, timeout: 10000, maxBuffer: 65536 })).stdout.trim()
  const location = { directory }
  const writes: Promise<void>[] = []
  async function* subscribe() {
    for (const sessionID of ["first", "existing", "manual", "switched"]) {
      yield { type: "session.created", data: { sessionID, location } }
      yield { type: "session.renamed", data: { sessionID, title: "Title " + sessionID } }
      yield { type: "session.renamed", data: { sessionID, title: "Later" } }
      await writes.at(-1)
      if (sessionID === "existing" || sessionID === "manual") await jj("new")
    }
  }
  try {
    await jj("git", "init")
    const done = Promise.withResolvers<void>()
    const event = { async *subscribe() {
      try { yield* subscribe(); done.resolve() } catch (error) { done.reject(error) }
    } }
    const stop = watchSessionTitles({ location, event } as unknown as Plugin.Context, (_, work) => {
      const index = writes.length
      const write = (async () => {
        if (index === 2) await jj("describe", "-m", "Manual")
        if (index === 3) await jj("new")
        await work()
      })()
      writes.push(write)
      return write
    })
    await done.promise
    stop()
    assert.equal(writes.length, 4)
    assert.equal(await jj("log", "--no-graph", "-r", "@", "-T", "description"), "")
    assert.equal(await jj("log", "--no-graph", "-r", "@-", "-T", "description"), "")
    assert.equal(await jj("log", "--no-graph", "-r", "@--", "-T", "description"), "Manual")
    assert.equal(await jj("log", "--no-graph", "-r", "@---", "-T", "description"), "Title first")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
