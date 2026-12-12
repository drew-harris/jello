import { strict as assert } from "node:assert"
import { test } from "node:test"
import type { MessageListInput, SessionInfo, SessionMessageInfo } from "@opencode/client"
import { CursorError, hasNew, inspectBoundary, since } from "./history"

const child: SessionInfo = {
  id: "child", projectID: "project", location: { directory: "/workspace" },
  fork: { sessionID: "parent", boundary: { type: "through", messageID: "parent-tail" } },
  time: { created: 1, updated: 5, busy: 2, idle: 4 }, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
}
const time = { created: 1 }
const user = (id: string): SessionMessageInfo => ({ type: "user", id, time, text: id })
const assistant = (id: string, completed?: number): SessionMessageInfo => ({
  type: "assistant", id, time: { ...time, completed }, agent: "build", model: { id: "model", providerID: "provider" },
  content: [{ type: "text", text: id }],
})
const idle: SessionMessageInfo = { type: "idle", id: "fork_10", time, outcome: "succeeded" }

// Like 2.2.6, every non-empty page supplies a next token, even the last one.
function history(...pages: SessionMessageInfo[][]) {
  const calls: MessageListInput[] = []
  const client = { message: {
    async list(input: MessageListInput) {
      const index = calls.length
      assert.equal(input.sessionID, child.id)
      assert.equal(input.order, index ? undefined : "desc")
      assert.equal(input.cursor, index ? `opaque:${index}` : undefined)
      calls.push(input)
      const data = pages[index] ?? []
      return { data, cursor: { next: data.length ? `opaque:${index + 1}` : null } }
    },
  } }
  return { client, calls }
}

test("the boundary is one row even for a long rewritten history ending in a marker", async () => {
  const { client, calls } = history([idle], Array.from({ length: 10_000 }, (_, i) => user(`fork_${i}`)))
  assert.equal(await inspectBoundary(client, child), "fork_10")
  assert.deepEqual(calls, [{ sessionID: child.id, order: "desc", limit: 1 }])
  assert.equal(await inspectBoundary(history().client, { ...child, fork: undefined }), "")
})

test("since follows opaque tokens to the exclusive cursor and preserves sequence across equal timestamps", async () => {
  const prompt = user("z")
  const reply = assistant("a", 2)
  const { client, calls } = history([reply], [prompt, idle], [user("inherited")])
  assert.deepEqual(await since(client, child, idle.id), [prompt, reply])
  assert.equal(calls.length, 2)
})

test("a staged undo hides its target and the whole newer suffix across pages", async () => {
  const session = { ...child, revert: { messageID: "undo" } }
  const source = () => history([assistant("a", 3)], [user("undo"), user("z")], [idle]).client
  assert.equal(await inspectBoundary(source(), session), "z")
  assert.deepEqual(await since(source(), session, idle.id), [user("z")])
  assert.equal(await hasNew(source(), session, "z"), false)
  await assert.rejects(since(source(), session, "undo"), CursorError)
  await assert.rejects(since(source(), session, "a"), CursorError)
  assert.deepEqual(await since(source(), child, "z"), [user("undo"), assistant("a", 3)])
})

test("missing relay cursors require confirmation; a missing undo target fails closed", async () => {
  await assert.rejects(since(history([user("other")]).client, child, "removed"), CursorError)
  await assert.rejects(since(history().client, child, "removed"), CursorError)
  const session = { ...child, revert: { messageID: "removed" } }
  await assert.rejects(since(history([user("other")]).client, session, ""), /undo history changed/)
})

test("empty cursor starts at the beginning and skips unfinished steps and internal messages", async () => {
  const shell: SessionMessageInfo = { id: "s", type: "shell", time, command: "pwd", shellID: "shell", status: "exited" }
  const { client } = history([
    idle, assistant("streaming"), { ...shell, id: "running", status: "running" },
    { type: "compaction", time, id: "compact", status: "completed", reason: "auto", summary: "parent context" },
    { type: "system", time, id: "system", text: "hidden" },
    { type: "synthetic", time, id: "synthetic", text: "hidden" },
  ], [shell, assistant("done", 3), user("prompt")])
  assert.deepEqual(await since(client, child, ""), [user("prompt"), assistant("done", 3), shell])
})

test("hasNew stops at the first completed message or cursor and leaves validation to since", async () => {
  const { client, calls } = history([idle, assistant("done", 3)], [user("older")])
  assert.equal(await hasNew(client, child, "older"), true)
  assert.equal(calls.length, 1)
  const tail = [assistant("streaming"), idle, assistant("done", 3)]
  assert.equal(await hasNew(history(tail).client, child, "done"), false)
  assert.deepEqual(await since(history(tail).client, child, "done"), [])
  assert.equal(await hasNew(history().client, child, ""), false)
})

test("a busy child cannot relay a partial turn", async () => {
  const session = { ...child, time: { ...child.time, busy: 5 } }
  const { client, calls } = history([user("prompt")])
  assert.equal(await hasNew(client, session, ""), false)
  await assert.rejects(since(client, session, ""), /finish/)
  assert.equal(calls.length, 0)
})

test("cancellation is forwarded to the SDK and stops pagination even if the request resolves", async () => {
  const controller = new AbortController()
  const client = { message: {
    async list(_: MessageListInput, options?: { signal?: AbortSignal }) {
      assert.equal(options?.signal, controller.signal)
      controller.abort()
      return { data: [user("new")], cursor: { next: "older" } }
    },
  } }
  await assert.rejects(since(client, child, "", controller.signal), { name: "AbortError" })
})
