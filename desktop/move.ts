import { result, route, type Host } from "./host"

export function setupMove(h: Host) {
  const { Sessions, Server, Toast } = h.ctx.services
  const eligible = () => {
    const s = Sessions.Routed()
    return s && !s.parentId && !s.busy && s.projectId && s.projectId !== "global" ? s : undefined
  }
  h.ctx.AddCommand({
    id: "session.move-local", title: "Move session to local repository",
    description: "Move this session to the project’s main checkout on the same server.",
    group: "Session", section: "session", keywords: "worktree workspace main checkout",
    requiresSession: true,
    enabled: () => {
      const s = eligible()
      return !!s && !h.working(s)
    },
    async run() {
      const s = eligible()
      if (!s) return
      await h.act(s, "Moving session to local repository…", async () => {
        // Resolve on invocation so listing commands never does remote I/O.
        const location = result(await Server.RequestAsync("GET", "/api/location", undefined, route(s)))
        const directory = location?.project?.canonical
        const current = eligible()
        if (!current || !h.current(s) || current.projectId !== s.projectId) return
        if (location?.directory !== s.directory || location.project?.id !== s.projectId ||
            typeof directory !== "string" || !directory)
          throw new Error("Could not verify this session’s main checkout.")
        if (directory === s.directory) {
          Toast.Info("Session is already in the local repository.")
          return
        }
        result(await Server.RequestAsync("POST", `/api/session/${encodeURIComponent(s.id)}/move`, { directory }, route(s)))
        h.invalidate({ ...s, directory })
        Toast.Success("Moved session to local repository", directory)
      }, "")
    },
  })
}
