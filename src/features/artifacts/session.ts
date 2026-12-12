import type { OpenCodeClient } from "@opencode/client"

type Reader = { session: Pick<OpenCodeClient["session"], "get"> }
export async function linkedSession(client: Reader, origin: string, sessionID: string, signal: AbortSignal) {
  const [source, target] = await Promise.all([
    client.session.get({ sessionID: origin }, { signal }),
    client.session.get({ sessionID }, { signal }),
  ])
  signal.throwIfAborted()
  if (source.id !== origin || target.projectID !== source.projectID || target.id !== sessionID
    || source.projectID === "global" && source.location.directory !== target.location.directory)
    throw new Error("Session unavailable.")
  return target
}
