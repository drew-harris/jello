import { validateCommitID } from "../../features/jj/command.ts"
import { logReads } from "../../features/jj/log/reads.ts"
import { AsyncCache, abortable } from "../../shared/server/async-cache.ts"

export function operations(root: string) {
  const reads = logReads(root)
  const patches = new AsyncCache<{ patch: string }>(600_000, 6)
  const logs = new AsyncCache<Awaited<ReturnType<typeof reads.log>>>(0, 8)
  return (path: string, input: Record<string, unknown>, signal: AbortSignal) => {
    function fields(...allowed: string[]) {
      if (Object.keys(input).some(k => !allowed.includes(k))) throw Error("Unexpected parameter")
    }
    function id(key: string) {
      const value = input[key]
      if (typeof value !== "string") throw Error("Missing commit ID")
      validateCommitID(value)
      return value
    }
    switch (path) {
      case "/api/status":
        fields()
        return logReads(root, signal).status()
      case "/api/log": {
        fields("limit", "revset")
        const { limit, revset } = input
        if (typeof limit !== "number" || typeof revset !== "string") throw Error("Invalid log parameters")
        return abortable(logs.get(JSON.stringify([limit, revset]), () => reads.log(limit, revset)), signal)
      }
      case "/api/files":
        fields("commitID")
        return logReads(root, signal).files(id("commitID"))
      case "/api/preview": {
        fields("commitID", "base")
        const commit = id("commitID")
        const base = input.base === undefined ? undefined : id("base")
        return abortable(patches.get(commit + "/" + base, () => reads.preview(commit, base)), signal)
      }
      default: throw Error("Unknown read")
    }
  }
}
