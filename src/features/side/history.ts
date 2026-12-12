import type { SessionInfo, SessionMessageInfo } from "@opencode/client"
import type { MountedSession } from "@opencode/plugin/gui"

type Client = Pick<MountedSession["server"]["client"], "message">

export class CursorError extends Error {
  constructor() {
    super("The saved side chat message is no longer in the visible history.")
    this.name = "CursorError"
  }
}

// The server orders by sequence, not ID or creation time. A staged revert
// leaves the target and all newer rows in message.list until it is committed.
async function* visible(client: Client, session: SessionInfo, signal?: AbortSignal, firstLimit = 200) {
  const sessionID = session.id
  let revert = session.revert?.messageID
  let cursor: string | undefined
  const seen = new Set<string>()
  do {
    signal?.throwIfAborted()
    const page = await client.message.list(cursor
      ? { sessionID, cursor, limit: 200 }
      : { sessionID, order: "desc", limit: firstLimit }, { signal })
    signal?.throwIfAborted()
    if (!page.data.length) break
    for (const message of page.data) {
      if (revert) {
        if (message.id === revert) revert = undefined
        continue
      }
      yield message
    }
    cursor = page.cursor.next ?? undefined
    if (cursor && seen.has(cursor)) throw new Error("Side chat history pagination stalled.")
    if (cursor) seen.add(cursor)
  } while (cursor)
  if (revert) throw new Error("Side chat undo history changed. Refresh and try again.")
}

// Forking rewrites every copied ID. Save the child's actual tail, even if
// it's an idle marker or another record that isn't itself relay content.
export async function inspectBoundary(client: Client, session: SessionInfo, signal?: AbortSignal) {
  let id = ""
  let count = 0
  for await (const message of visible(client, session, signal)) {
    if (!count) id = message.id
    count++
  }
  return { id, count }
}

function completed(message: SessionMessageInfo) {
  if (message.type === "assistant") return message.time.completed !== undefined
  if (message.type === "shell") return message.status !== "running"
  // Internal notices and compaction summaries can include inherited history.
  return message.type === "user"
}

function busy({ time }: SessionInfo) {
  return (time.busy ?? 0) > (time.idle ?? 0)
}

export async function since(client: Client, session: SessionInfo, cursor: string, signal?: AbortSignal): Promise<SessionMessageInfo[]> {
  if (busy(session)) throw new Error("Wait for the side chat to finish.")
  const result: SessionMessageInfo[] = []
  for await (const message of visible(client, session, signal, 32)) {
    if (message.id === cursor) return result.reverse()
    if (completed(message)) result.push(message)
  }
  if (cursor) throw new CursorError()
  return result.reverse()
}

// A cheap hint for the UI. Only since() verifies that an older cursor still exists.
export async function hasNew(client: Client, session: SessionInfo, cursor: string, signal?: AbortSignal): Promise<boolean> {
  if (busy(session)) return false
  for await (const message of visible(client, session, signal, 4)) {
    if (message.id === cursor) return false
    if (completed(message)) return true
  }
  return false
}
