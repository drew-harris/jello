import type { Source } from "../src/features/side/actions"
import { result, route, type Host } from "./host"

// Keep the tested fork, recovery, archive and Relay sequences in actions.ts.
// Only the transport changes: the host supplies auth and server routing.
export function sideSource(h: Host, s: Session): Source {
  const path = (id: string) => "/api/session/" + encodeURIComponent(id)
  const send = async (method: HttpMethod, url: string, body?: object, page = false) => {
    const json = result(await h.ctx.services.Server.RequestAsync(method, url, body, route(s)))
    return !page && json && typeof json === "object" && "data" in json ? json.data : json
  }
  const client: Source["client"] = {
    session: {
      get: ({ sessionID }) => send("GET", path(sessionID)),
      create: input => send("POST", "/api/session", input),
      fork: ({ sessionID, ...body }) => send("POST", path(sessionID) + "/fork", body),
      update: ({ sessionID, ...body }) => send("PATCH", path(sessionID), body),
      prompt: ({ sessionID, ...body }) => send("POST", path(sessionID) + "/prompt", body),
      active: () => send("GET", "/api/session/active"),
      inbox: { list: ({ sessionID }) => send("GET", path(sessionID) + "/inbox") },
      message: { get: ({ sessionID, messageID }) => send("GET", path(sessionID) + "/message/" + encodeURIComponent(messageID)) },
    },
    message: {
      list: ({ sessionID, limit, order, cursor }) => {
        const query = cursor ? `cursor=${encodeURIComponent(cursor)}` : `order=${order ?? "desc"}`
        return send("GET", `${path(sessionID)}/message?limit=${limit}&${query}`, undefined, true)
      },
    },
    experimental: { generate: { text: body => send("POST", "/api/experimental/generate/text", body) } },
    rpc: () => ({
      dismiss: input => h.rpc(s, "jello.side", "dismiss", input),
      clearInbox: input => h.rpc(s, "jello.side", "clearInbox", input),
      family: input => h.rpc(s, "jello.side", "family", input),
      inbox: input => h.rpc(s, "jello.side", "inbox", input),
      link: input => h.rpc(s, "jello.side", "link", input),
      accept: input => h.rpc(s, "jello.side", "accept", input),
    }),
  }
  return { client, id: s.id, directory: s.directory, signal: task.signal }
}
