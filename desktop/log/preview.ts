import { message, scope, type Host, type Location } from "../host"
import { DiffView } from "../diff/view"
import type { PatchFile } from "../../src/features/jj/diff/patch"
import type { PatchSource } from "../../src/features/jj/diff/syntax"

export interface Preview {
  key: string
  doc?: DiffView
  detail?: DiffView
  files: PatchFile[]
  error?: string
  pending?: boolean
}

// Only the active row may start a preview. Cancelling the host task also
// cancels its pending RPC. Immutable snapshot pairs can be reused on Back.
export function previews(h: Host) {
  const cache = new Map<string, Preview>()
  const signal = h.ctx.CreateSignal()
  let displayed: DiffView | undefined
  let loading: { key: string; task: TaskHandle; timer?: TaskHandle; slow?: boolean } | undefined
  function stop() {
    if (loading?.timer) task.cancel(loading.timer)
    if (loading) task.cancel(loading.task)
    loading = undefined
  }
  function clear() {
    stop()
    displayed?.stopScroll()
    displayed = undefined
    cache.clear()
  }
  // Rendering and panel shortcuts must use the same viewport, including
  // while a previous revision is still visible during a remote read.
  function display(data: Preview, file: PatchFile | undefined, visible: boolean): Preview {
    if (visible && file && data.doc && data.files.length > 1) data.detail ??= data.doc.detail()
    else if (visible) data.detail = undefined
    const doc = visible ? data.detail ?? data.doc : undefined
    if (displayed !== doc) displayed?.stopScroll()
    displayed = doc
    return { ...data, doc }
  }
  function read(s: Location, commitID: string, baseCommitID?: string): Preview {
    signal.Version()
    const key = JSON.stringify([scope(s), commitID, baseCommitID])
    if (loading?.key !== key) stop()
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      cache.set(key, cached)
      return cached
    }
    if (!loading) {
      const handle = task.delay(0.065, async () => {
        if (loading?.task !== handle) return
        // Allow a fast read to replace the previous preview in one frame.
        // Slow reads show their own loading state after 250 ms including debounce.
        loading.timer = task.delay(0.185, () => {
          if (loading?.task !== handle) return
          loading.timer = undefined
          loading.slow = true
          signal.Fire()
        })
        const item: Preview = { key, files: [] }
        try {
          const source = await h.jj<PatchSource>(s, "logPreview", { commitID, baseCommitID })
          if (loading?.task !== handle) return
          item.doc = await DiffView.load(h.ctx, source)
          if (loading?.task !== handle) return
          item.files = item.doc?.files ?? []
        } catch (e) {
          if (loading?.task !== handle) return
          item.error = message(e)
        }
        if (loading.timer) task.cancel(loading.timer)
        loading = undefined
        cache.set(key, item)
        if (cache.size > 6) cache.delete(cache.keys().next().value!)
        signal.Fire()
      })
      loading = { key, task: handle }
    }
    return { key, files: [], pending: true }
  }
  function previous(key: string) {
    return loading && !loading.slow ? cache.get(key) : undefined
  }
  return { read, previous, display, stop, clear, version: () => signal.Version(), retry(key: string) {
    cache.delete(key)
    signal.Fire()
  } }
}
