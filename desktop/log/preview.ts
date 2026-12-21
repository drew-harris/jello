import { message, scope, type Host } from "../host"

export interface Preview {
  key: string
  doc?: DiffDocument
  files: DiffFile[]
  error?: string
  pending?: boolean
  patch?: string
  offsets?: number[]
}

// Only the active row may start a preview. Cancelling the host task also
// cancels its pending RPC. Immutable snapshot pairs can be reused on Back.
export function previews(h: Host) {
  const cache = new Map<string, Preview>()
  const signal = h.ctx.CreateSignal()
  let loading: { key: string; task: TaskHandle; timer?: TaskHandle; slow?: boolean } | undefined
  type Single = Pick<Preview, "key" | "doc" | "error" | "pending"> & { index: number }
  let single: Single | undefined
  // Desktop 2.6.6 can reuse row offsets from the whole patch and crash
  // when changing diffView.file on a mounted document. Give the selected
  // file its own document, without a second remote read or a JS path parser.
  function forFile(item: Preview, index: number): Preview {
    if (single && (single.key !== item.key || single.index !== index)) {
      single.doc?.Close()
      single = undefined
    }
    if (!item.patch || !item.files[index] || item.files.length === 1) return item
    if (!single) {
      const next: Single = { key: item.key, index, pending: true }
      single = next
      const patch = item.patch
      // The host needs the new handle before the frame mounting diffView.
      task.defer(() => {
        if (single !== next) return
        if (!item.offsets) {
          item.offsets = [0]
          for (let i = patch.indexOf("\ndiff --git "); i >= 0; i = patch.indexOf("\ndiff --git ", i + 1))
            item.offsets.push(i + 1)
        }
        try {
          const doc = h.ctx.services.Diff.FromPatch(patch.slice(item.offsets[index], item.offsets[index + 1]))
          next.doc = doc
          const files = doc.Files()
          if (files.length !== 1 || files[0].path !== item.files[index].path)
            throw new Error("Couldn’t isolate this file. Open JJ Diff for the full patch.")
        } catch (error) {
          next.doc?.Close()
          next.doc = undefined
          next.error = message(error)
        }
        next.pending = false
        signal.Fire()
      })
    }
    return { ...single, files: item.files }
  }
  function stop() {
    if (loading?.timer) task.cancel(loading.timer)
    if (loading) task.cancel(loading.task)
    loading = undefined
  }
  function clear() {
    stop()
    single?.doc?.Close()
    single = undefined
    for (const item of cache.values()) item.doc?.Close()
    cache.clear()
  }
  function read(s: Session, commitID: string, baseCommitID?: string): Preview {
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
          const { patch } = await h.jj<{ patch: string }>(s, "logPreview", { commitID, baseCommitID })
          if (loading?.task !== handle) return
          if (patch) {
            item.doc = h.ctx.services.Diff.FromPatch(patch)
            item.files = item.doc.Files()
            if (item.files.length > 1) item.patch = patch
          }
        } catch (e) {
          if (loading?.task !== handle) return
          item.doc?.Close()
          item.doc = undefined
          item.error = message(e)
        }
        if (loading.timer) task.cancel(loading.timer)
        loading = undefined
        cache.set(key, item)
        if (cache.size > 6) {
          const oldest = cache.values().next().value!
          oldest.doc?.Close()
          cache.delete(oldest.key)
        }
        signal.Fire()
      })
      loading = { key, task: handle }
    }
    return { key, files: [], pending: true }
  }
  function previous(key: string) {
    return loading && !loading.slow ? cache.get(key) : undefined
  }
  return { read, forFile, previous, stop, clear, version: () => signal.Version(), retry(key: string) {
    if (single?.key === key) { single.doc?.Close(); single = undefined }
    cache.get(key)?.doc?.Close()
    cache.delete(key)
    signal.Fire()
  } }
}
