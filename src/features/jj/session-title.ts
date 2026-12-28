import type { Plugin } from "@opencode/plugin"
import { runJJ } from "./command.ts"

const blank = '@ & description(exact:"")'

export function watchSessionTitles(ctx: Plugin.Context, serialize: (directory: string, work: () => Promise<void>) => Promise<void>) {
  const controller = new AbortController()
  const { signal } = controller
  const cwd = ctx.location.directory
  const options = { cwd, signal, timeout: 30_000, maxBuffer: 1024 * 1024 }
  const pending = new Map<string, Promise<string>>()

  async function listen() {
    for await (const event of ctx.event.subscribe({
      types: ["session.created", "session.renamed", "session.deleted", "session.moved"], signal,
    })) {
      const id = event.data.sessionID
      if (event.type === "session.created") {
        if (event.data.parentID || event.data.location.directory !== cwd) continue
        // Track the logical change across working-copy snapshots.
        const change = runJJ(["--ignore-working-copy", "log", "--no-graph", "-r", blank, "-T", "change_id"], options)
          .then(result => result.stdout.trim()).catch(() => "")
        pending.set(id, change)
        if (pending.size > 256) pending.delete(pending.keys().next().value!)
        continue
      }
      const change = pending.get(id)
      pending.delete(id)
      if (!change || event.type !== "session.renamed") continue
      const title = event.data.title.trim().replace(/[\r\n]+/g, " ")
      if (!title) continue
      void serialize(cwd, async () => {
        const target = await change
        if (!/^[k-z]+$/.test(target) || signal.aborted) return
        // Evaluate both guards inside the write, so a late title cannot replace a description.
        await runJJ(["describe", "-r", `${blank} & ${target}`, `--message=${title}`], options)
      }).catch(error => { if (!signal.aborted) console.warn("Jello: could not apply session title", error) })
    }
  }
  void listen().catch(error => { if (!signal.aborted) console.warn("Jello: session title listener stopped", error) })
  return () => controller.abort()
}
