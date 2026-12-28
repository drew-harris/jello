import ui = require("@rune/ui")

export const button = (text: string, onPress: UiHandler, disabled = false) =>
  ui.button({ text, size: "small", variant: "ghost", onPress, disabled })
export const hint = (text: string, color: Color = "text-weak") => ui.text(text, { size: 12, color, wrap: true })
export const bar = (children: (UiNode | false | undefined | null)[]) =>
  ui.row({ w: "full", align: "center", gap: 6, px: 8, py: 4, wrap: true }, children)
export const message = (e: unknown) => e instanceof Error ? e.message : String(e)
export type Location = Session | { serverId: string; directory: string; kind: "home" | "draft"; id?: undefined }
// Route and slot props expose Desktop's internal "sidecar" key. Tabs, sessions
// and Servers.Current use the public "local" key for the same server.
export const routeServer = (key: string | null | undefined) => key === "sidecar" ? "local" : key
export const scope = (s: Location) => JSON.stringify([s.serverId, s.directory, s.id])
export const route = (s: Location) => ({ server: s.serverId, directory: s.directory, timeout: 90 })

export function result(response: ServerResponse) {
  if (response.ok) return response.json
  const data = response.json
  throw Object.assign(new Error(data?.message || response.error || response.text || `HTTP ${response.status}`),
    { kind: data?.kind, _tag: data?._tag, type: data?.type })
}

export interface Read<T> {
  data?: T
  error?: string
  pending: boolean
  version: number
  refresh(): void
}
interface Entry<T> extends Read<T> {
  stale: boolean
  dirty: boolean
  signal: ScriptSignal
  failures: number
  timer?: TaskHandle
  release?(): void
}

// A wakeup only invalidates the render. A hidden panel never starts another
// request. The previous result stays mounted throughout background refreshes.
export function createHost(ctx: WindowContext) {
  const { Server, App, Sessions, Toast, Store, Tabs } = ctx.services
  const prefs = Store.Value("preferences", {
    status: true, create: true, back: true, children: true, relay: true, hide: true,
    split: false, files: true, multi: false, wrap: true, suggestions: true,
  })
  const entries = new Map<string, Entry<unknown>>()
  // Tab titles can depend on a loaded revision without polling hidden tabs.
  function peek<T>(s: Session, name: string) {
    const entry = entries.get(scope(s) + ":" + name)
    entry?.signal.Version()
    return entry?.data as T | undefined
  }
  let visible = true
  const visibility = ctx.CreateSignal()
  function discard(key: string) {
    const item = entries.get(key)
    if (item?.timer) task.cancel(item.timer)
    item?.release?.()
    entries.delete(key)
  }
  function invalidate(s?: Location, prefix = "") {
    const start = s ? scope(s) + ":" + prefix : ""
    for (const [key, item] of entries) if (key.startsWith(start)) item.refresh()
  }
  App.VisibilityChanged.Connect(shown => {
    visible = shown
    visibility.Fire()
    if (shown) invalidate()
  })
  Server.Connected.Connect(online => { if (online) invalidate() })

  function read<T>(s: Location, name: string, load: (previous?: T) => Promise<T>,
    interval: number | ((value: T) => number) = 10, release?: (value: T) => void): Read<T> {
    visibility.Version()
    const key = scope(s) + ":" + name
    let item = entries.get(key) as Entry<T> | undefined
    if (!item) {
      item = {
        stale: true, dirty: false, pending: false, failures: 0, version: 0, signal: ctx.CreateSignal(),
        refresh() {
          if (this.pending) this.dirty = true
          this.stale = true
          this.signal.Fire()
        },
      }
      if (release) item.release = function () { if (this.data !== undefined) release(this.data) }
    }
    entries.delete(key)
    entries.set(key, item)
    if (entries.size > 160) for (const [old, value] of entries) {
      if (old !== key && !value.pending) { discard(old); break }
    }
    item.signal.Version()
    if (!visible || !item.stale || item.pending) return item
    if (item.timer) task.cancel(item.timer)
    item.timer = undefined
    item.stale = false
    item.dirty = false
    item.pending = true
    const entry = item
    task.defer(async () => {
      const started = Date.now()
      try {
        const next = await load(entry.data)
        if (entries.get(key) !== entry || entry.dirty) {
          if (next !== entry.data) release?.(next)
          return
        }
        if (next !== entry.data) {
          entry.release?.()
          entry.data = next
          entry.version++
        }
        entry.error = undefined
        entry.failures = 0
      } catch (e) {
        entry.error = message(e)
        entry.failures++
      } finally {
        entry.pending = false
        if (entries.get(key) === entry) {
          const delay = entry.dirty ? 0 : entry.failures ? Math.min(120, 5 * 2 ** entry.failures)
            : typeof interval === "number" ? interval : interval(entry.data!)
          if (!entry.dirty && delay > 0) entry.timer = task.delay(Math.max(delay, (Date.now() - started) / 500), () => {
            entry.timer = undefined
            entry.stale = true
            entry.signal.Fire()
          })
          entry.signal.Fire()
        }
      }
    })
    return item
  }
  async function rpc<T>(s: Location, id: string, method: string, input: unknown): Promise<T> {
    const slow = method === "gitPush" || method.startsWith("workspace")
    const body = result(await Server.RpcAsync(id, method, input, slow ? { ...route(s), timeout: 300 } : route(s)))
    // Raw RPC responses wrap the return value, including false and arrays.
    return body && typeof body === "object" && "output" in body ? body.output : body
  }
  const jj = <T>(s: Location, method: string, args = {}) =>
    rpc<T>(s, "jello.jj.status", method, { ...args, directory: s.directory })
  const current = (s: Location) => {
    if (s.id === undefined) {
      const info = App.Route()
      return info.kind === s.kind && routeServer(info.server ?? ctx.services.Servers.Current()) === s.serverId &&
        (info.directory || (info.kind === "draft" && ctx.services.Composer.Directory()) || s.directory) === s.directory
    }
    const active = Sessions.Routed()
    return !!active && scope(active) === scope(s)
  }
  const visit = (s: Session, sessionId: string) => Tabs.Open({ server: s.serverId, sessionId, focus: current(s) })
  const pending = new Map<string, string>()
  const busy = ctx.CreateSignal()
  // A session move can reach Desktop before the operation that initiated it
  // finishes. Keep the same session busy across both directories.
  const operationKey = (s: Location) => s.id ? JSON.stringify([s.serverId, s.id]) : scope(s)
  function working(s: Location) { busy.Version(); return pending.get(operationKey(s)) }
  async function act(s: Location, title: string, action: () => Promise<void>, prefix: string | false = "jj",
    matches: (s: Location) => boolean = current) {
    if (!matches(s) || working(s)) return false
    const key = operationKey(s)
    pending.set(key, title)
    busy.Fire()
    const toast = Toast.Show({ variant: "loading", title, persistent: true })
    try {
      await action()
      return true
    } catch (e) {
      // Even a failed inspection may have snapshotted a changed checkout.
      if (prefix === false) invalidate(s, "jj")
      Toast.Error("Jello", message(e))
      return false
    } finally {
      toast.Dismiss()
      pending.delete(key)
      busy.Fire()
      if (prefix !== false) invalidate(s, prefix)
    }
  }
  return { ctx, prefs, read, peek, rpc, jj, act, current, visit, working, invalidate,
    drop: (s: Location, name: string) => discard(scope(s) + ":" + name) }
}
export type Host = ReturnType<typeof createHost>

export function feedback(q: Read<unknown>, label: string) {
  if (q.error) return bar([hint(q.error, "status-danger"), button("Retry", () => q.refresh(), q.pending)])
  if (q.pending) return hint(q.data ? "Refreshing…" : label)
}
