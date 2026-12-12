import type { MountedSession } from "@opencode/plugin/gui"
import type { OpenCodeClient } from "@opencode/client"
import { sessionRepository } from "../../shared/gui/repository"
import { jjQueryKey } from "../jj/queries"
import { Artifacts } from "./rpc"
import type { Comparison, Excerpt, Patch, Quote } from "./model"

const scope = (s: MountedSession) => [s.server.id, s.project?.id, s.directory, s.id]
export function quoteQuery(s: MountedSession, { path, start, end }: Pick<Quote, "path" | "start" | "end">) {
  return {
    queryKey: ["jello.quote", ...scope(s), path, start, end],
    staleTime: 10_000, gcTime: 60_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => await s.server.client.rpc(Artifacts).quote(
      { sessionID: s.id, path, start, end }, { location: { directory: s.directory }, signal }) as Excerpt,
  }
}

export function patchQuery(s: MountedSession, { path, scope: kind, head, base, start, end }: Comparison) {
  return {
    queryKey: [...jjQueryKey(sessionRepository(s)), "artifact", s.project?.id, s.id, path, kind, head, base, start, end],
    staleTime: 10_000, gcTime: 60_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => await s.server.client.rpc(Artifacts).diff({
      sessionID: s.id, path, scope: kind, ...(head ? { head } : {}), ...(base ? { base } : {}),
      ...(start ? { start, end } : {}),
    }, { location: { directory: s.directory }, signal }) as Patch,
  }
}

export async function linkedSession(client: OpenCodeClient, origin: string, sessionID: string, signal: AbortSignal) {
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

export function sessionQuery(s: MountedSession, sessionID: string) {
  return {
    queryKey: ["jello.session", ...scope(s), sessionID], staleTime: 10_000, gcTime: 60_000,
    queryFn: ({ signal }: { signal: AbortSignal }) => linkedSession(s.server.client, s.id, sessionID, signal),
  }
}
