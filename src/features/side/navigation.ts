import type { MountedSession } from "@opencode/plugin/gui"
import { createEffect, createMemo, onCleanup, untrack } from "solid-js"
import { useQuery } from "@tanstack/solid-query"
import { queryData, readQueryOptions, type WindowQueries } from "../../shared/gui/query"
import { member, type Link, type Member, type Neighbors } from "./model"
import { Side } from "./rpc"

export const projectKey = (s: MountedSession) => ["jello.side", s.server.id, s.project?.id, s.directory] as const
export const familyKey = (s: MountedSession) => [...projectKey(s), "family", s.id] as const
const nearbyKey = (s: MountedSession, id = s.id) => [...projectKey(s), "nearby", id] as const

// Brand new forks can show Back on their first render, before another
// round trip. Only seed a verified link and a parent we already know.
export function seedNavigation(queries: WindowQueries, s: MountedSession, link: Link) {
  const parent = s.server.data.session.get(link.parent)
  if (!parent || parent.projectID !== s.project?.id) return
  const result: Neighbors = {
    sessionID: link.child, projectID: parent.projectID, link,
    parent: member(link.parent, parent), children: [], inbox: false,
  }
  queries.client.setQueryData(nearbyKey(s, link.child), { server: s.server.id, directory: s.directory, result })
}

export function liveMember(s: MountedSession, row: Member) {
  const data = s.server.data.session
  const info = data.get(row.id)
  const project = s.project?.id
  if (data.missing(row.id) || (info && (info.parentID || (project && project !== info.projectID)))) {
    return { ...row, missing: true }
  }
  const latest = info && info.time.updated >= row.updated && !row.missing
    ? member(row.id, info, row.parent, row.depth) : row
  return { ...latest, busy: latest.busy || data.status(row.id) === "running", unread: latest.unread && row.id !== s.id }
}

export function state(row: Member) {
  if (row.missing) return "Unavailable"
  if (row.archived) return "Archived"
  if (row.busy) return "Running"
  if (row.failed) return "Failed"
  return "Ready"
}

// One observer for the routed session, independent of panel visibility and
// open tabs. The host owns the reactive execution state. Revalidate the
// lightweight snapshot on reconnect, link/receipt changes and for uncached
// sessions whose terminal event the host would otherwise not hydrate.
export function createNavigation(queries: WindowQueries, active: () => MountedSession | undefined,
  recordLinks: (server: string, children: readonly string[]) => void) {
  const query = useQuery(() => {
    const s = active()
    const key = s ? nearbyKey(s) : ["jello.side", "inactive"]
    const client = s?.server.client
    return {
      ...readQueryOptions(queries.client, key, async signal => {
        if (!s || !client) throw new Error("No active session.")
        const result = await client.rpc(Side).neighbors({ sessionID: s.id },
          { location: { directory: s.directory }, signal }) as Neighbors
        return { server: s.server.id, directory: s.directory, result }
      }, { interval: 60_000 }),
      // Location activation may still be registering the RPC on a cold start.
      retry: 2, retryDelay: (attempt: number) => 500 * 3 ** attempt,
      enabled: !!s && !s.pending && s.server.connected,
    }
  }, () => queries.client)
  const snapshot = createMemo(() => {
    const s = active()
    const cached = queryData(query)
    if (!s || !cached || cached.server !== s.server.id || cached.result.sessionID !== s.id || cached.directory !== s.directory
      || (s.project && s.project.id !== cached.result.projectID)) return
    return cached.result
  })
  createEffect(() => {
    const s = active()
    const data = snapshot()
    if (!s || !data) return
    // Seeded snapshots only know the new link. Older servers can still
    // supply exact direct links without sending the project-wide ID list.
    recordLinks(s.server.id, data.sideIDs ?? [data.link?.child ?? "", ...data.children.map(row => row.id)])
  })
  let disconnected: string | undefined
  createEffect(() => {
    const s = active()
    if (!s) return
    const { client, data, connected } = s.server
    if (!connected) { disconnected = s.server.id; return }
    const key = projectKey(s)
    if (disconnected === s.server.id) {
      disconnected = undefined
      queries.invalidate(key)
    }
    onCleanup(client.rpc(Side).events.on("changed", () => queries.invalidate(key)))
    onCleanup(data.listen(event => {
      const e = event.details
      switch (e.type) {
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
        case "session.revert.staged":
        case "session.revert.cleared":
        case "session.revert.committed":
        case "session.renamed":
        case "session.moved":
        case "session.deleted":
        case "session.archived":
        case "session.unarchived": {
          const id = e.data.sessionID
          const nearby = untrack(snapshot)
          if (id === s.id) queries.invalidate(familyKey(s))
          if ((id === nearby?.parent?.id || nearby?.children.some(row => row.id === id)) &&
            (!data.session.get(id) || e.type === "session.moved" || e.type === "session.deleted"))
            queries.invalidate(nearbyKey(s))
          break
        }
        case "session.created":
        case "session.forked":
          queries.invalidate([...key, "sessions"])
          break
        case "plugin.updated":
          queries.invalidate(nearbyKey(s))
      }
    }))
  })
  return createMemo(() => {
    const s = active()
    const data = snapshot()
    if (!s || !data) return
    return {
      ...data, parent: data.parent && liveMember(s, data.parent),
      children: data.children.map(row => liveMember(s, row)).filter(row => !row.missing && !row.archived)
        .sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id)),
    }
  })
}
