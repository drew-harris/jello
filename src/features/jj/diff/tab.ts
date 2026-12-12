export interface DiffTarget {
  directory: string
  commitID?: string
  changeID?: string
  divergent?: boolean
  file?: string
  againstMain?: boolean
  startID?: string // inclusive lower Change, resolved to its parent on refresh
  baseID?: string // explicit exclusive base
  group?: string
}

export interface DiffTabRevision {
  current: boolean
  changeID8: string
  fullChangeID?: string
  commitID?: string
  divergent?: boolean
  baseBranch?: string
}

export function diffTabTitle(revision?: DiffTabRevision, againstMain = false): string {
  if (againstMain) return revision ? `JJ PR · ${revision.changeID8} vs ${revision.baseBranch ?? "default branch"}` : "JJ PR · default branch"
  return revision?.current ? "Working copy" : revision ? `JJ Diff · ${revision.changeID8}` : "JJ Diff"
}

const prefix = "jj-diff/"
export const isRevisionID = (id: string) => /^(?:[k-z]{32}|[k-z]{64}|[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)
export function rangeTitle(target: DiffTarget) {
  const head = (target.changeID ?? target.commitID)?.slice(0, 8)
  if (target.againstMain) return `Full Stack → ${head}`
  if (target.startID) return `${target.group ? target.group + " · " : ""}${target.startID.slice(0, 8)} … ${head}`
  if (target.baseID) return `${target.baseID.slice(0, 8)} → ${head}`
  return `Change · ${head}`
}

export function diffTabID(target: DiffTarget): string {
  if (target.startID || target.baseID) {
    const { startID, baseID, group, ...rest } = target
    if (rest.againstMain || (startID && baseID) || !isRevisionID((startID ?? baseID)!)) throw new Error("Invalid comparison")
    return `${prefix}${startID ? "range" : "base"}/${startID ?? baseID}/${encodeURIComponent(group ?? "")}/${diffTabID(rest).slice(prefix.length)}`
  }
  if (target.againstMain) return `${prefix}main/${diffTabID({ ...target, againstMain: false }).slice(prefix.length)}`
  if (target.changeID && !target.divergent) {
    if (!/^(?:[k-z]{32}|[k-z]{64})$/.test(target.changeID)) throw new Error("Expected a full change ID")
    return `${prefix}change/${target.changeID}/${encodeURIComponent(target.directory)}`
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(target.commitID ?? "")) throw new Error("Expected a full commit ID")
  return `${prefix}${target.commitID}/${encodeURIComponent(target.directory)}`
}

export function parseDiffTabID(id: string): DiffTarget | undefined {
  if (!id.startsWith(prefix)) return
  const pair = /^jj-diff\/(range|base)\/([^/]+)\/([^/]*)\/((?:change\/)?[^/]+\/[^/]+)$/.exec(id)
  if (pair) {
    if (!isRevisionID(pair[2])) return
    const target = parseDiffTabID(prefix + pair[4])
    if (!target) return
    try { return { ...target, ...(pair[1] === "base" ? { baseID: pair[2] } : { startID: pair[2] }),
      ...(pair[3] ? { group: decodeURIComponent(pair[3]) } : {}) } } catch { return }
  }
  if (id.startsWith(`${prefix}main/`)) {
    const rest = id.slice(`${prefix}main/`.length)
    if (/^(main|base|range)\//.test(rest)) return
    const target = parseDiffTabID(prefix + rest)
    return target ? { ...target, againstMain: true } : undefined
  }
  if (id.startsWith(`${prefix}change/`)) {
    const [changeID, directory, extra] = id.slice(`${prefix}change/`.length).split("/")
    if (!/^(?:[k-z]{32}|[k-z]{64})$/.test(changeID ?? "") || !directory || extra !== undefined) return
    try { return { changeID, directory: decodeURIComponent(directory) } }
    catch { return }
  }
  const [commitID, directory, kind, file, extra] = id.slice(prefix.length).split("/")
  if (!/^[a-f0-9]{40,64}$/.test(commitID ?? "") || !directory || extra !== undefined) return
  if (kind !== undefined && (kind !== "file" || !file)) return
  try {
    return { commitID, directory: decodeURIComponent(directory), ...(file ? { file: decodeURIComponent(file) } : {}) }
  } catch {
    return undefined
  }
}

export function reusableDiffTab(ids: readonly string[], target: DiffTarget, revisions: Readonly<Record<string, DiffTabRevision>>): string {
  const canonical = diffTabID(target)
  if (ids.includes(canonical)) return canonical
  return ids.find((id) => {
    const saved = parseDiffTabID(id)
    if (!saved || saved.directory !== target.directory || !!saved.againstMain !== !!target.againstMain) return false
    if (saved.startID !== target.startID || saved.baseID !== target.baseID || saved.group !== target.group) return false
    if (target.changeID && !target.divergent && !revisions[id]?.divergent
      && (saved.changeID === target.changeID || revisions[id]?.fullChangeID === target.changeID)) return true
    return !!target.commitID && saved.commitID === target.commitID
  }) ?? canonical
}

export function diffFileIndex(files: readonly { name: string; prevName?: string }[], path?: string): number {
  if (path === undefined) return 0
  const index = files.findIndex((file) => file.name === path)
  return index >= 0 ? index : files.findIndex((file) => file.prevName === path)
}
