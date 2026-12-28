import type { FileDiffInfo, SessionMessageInfo } from "@opencode/client"

export interface Request {
  id: string
  text: string
  overview?: string
}

export interface Edit {
  at: number
  path: string
  patch: string
  added: number
  removed: number
  request?: Request
  relative?: boolean
  note?: string
  heading?: string
  explanation?: string
}

// Tool metadata uses Index: headers with absolute paths. Session diffs use
// git headers. Keep the recorded hunk coordinates, but show the session path.
function header(path: string, status: string) {
  const name = path.replace(/[\r\n\t]/g, " ")
  return `diff --git a/${name} b/${name}\n--- ${status === "deleted" ? "/dev/null" : "a/" + name}\n+++ ${status === "added" ? "/dev/null" : "b/" + name}\n`
}

export function recorded(f: FileDiffInfo, at = 0, request?: Request): Edit {
  const start = f.patch.search(/^@@ -\d/m)
  return { at, request, path: f.file, added: f.additions, removed: f.deletions,
    patch: start < 0 ? "" : header(f.file, f.status) + f.patch.slice(start),
    note: start < 0 ? `File ${f.status} · No text patch recorded` : f.more ? "Partial patch" : undefined }
}

// Older sessions retain only apply_patch input. Count the two sides of
// each excerpt independently; these offsets are not checkout line numbers.
function excerpt(path: string, status: string, body: string, at: number, request?: Request): Edit {
  let added = 0, removed = 0, left = 1, right = 1
  const hunks: string[] = []
  for (const part of body.split(/^@@[^\n]*\n?/m)) {
    const lines = part.split("\n").filter(line => /^[ +\-]/.test(line))
    if (!lines.length) continue
    const plus = lines.filter(l => l[0] === "+").length
    const minus = lines.filter(l => l[0] === "-").length
    const before = lines.length - plus, after = lines.length - minus
    if (!plus && !minus) continue
    hunks.push(`@@ -${before ? left : left - 1},${before} +${after ? right : right - 1},${after} @@\n${lines.join("\n")}\n`)
    added += plus
    removed += minus
    left += before
    right += after
  }
  return { path, at, request, added, removed, relative: true,
    patch: hunks.length ? header(path, status) + hunks.join("") : "",
    note: !hunks.length ? `File ${status} · No text patch recorded` : undefined }
}

function isFile(value: unknown): value is FileDiffInfo {
  if (!value || typeof value !== "object") return false
  const f = value as Partial<FileDiffInfo>
  return typeof f.file === "string" && typeof f.patch === "string" &&
    typeof f.additions === "number" && typeof f.deletions === "number"
}

type Marker = { kind: "Prompt" | "Reply" | "Error"; text: string }
type Command = { kind: "Command"; text: string; failed: boolean }
type Group = { kind: "Commands"; commands: Command[]; failed: number; expanded: boolean }
type Row = number | Marker | Group | Command

export class Timeline {
  edits: Edit[] = []
  rows: Row[] = []
  positions: number[] = []
  request?: Request
  private lastGroup?: Group

  private add(edit: Edit) {
    this.lastGroup = undefined
    this.positions.push(this.rows.length)
    this.rows.push(this.edits.length)
    this.edits.push(edit)
  }

  private mark(kind: Marker["kind"], body: string) {
    const text = body.trim().slice(0, 180).replace(/\s+/g, " ")
    if (!text) return
    this.lastGroup = undefined
    this.rows.push({ kind, text })
  }

  private command(text: string, failed: boolean) {
    if (!this.lastGroup) {
      this.lastGroup = { kind: "Commands", commands: [], failed: 0, expanded: false }
      this.rows.push(this.lastGroup)
    }
    const group = this.lastGroup
    const command: Command = { kind: "Command", text: text.trim(), failed }
    group.commands.push(command)
    if (failed) group.failed++
    if (group.expanded) this.rows.push(command)
  }

  toggle(group: Group) {
    const row = this.rows.indexOf(group)
    if (row < 0) return
    group.expanded = !group.expanded
    const count = group.commands.length
    if (group.expanded) this.rows.splice(row + 1, 0, ...group.commands)
    else this.rows.splice(row + 1, count)
    for (let i = 0; i < this.positions.length; i++) {
      if (this.positions[i] > row) this.positions[i] += group.expanded ? count : -count
    }
  }

  append(messages: SessionMessageInfo[]) {
    for (const m of messages) {
      if (m.type === "user") {
        this.request = { id: m.id, text: m.text }
        this.mark("Prompt", m.text || "Attachments")
      }
      if (m.type === "shell" && m.status !== "running") this.command(m.command, m.status !== "exited" || !!m.exit)
      if (m.type !== "assistant") continue
      for (const part of m.content) {
        if (part.type === "text") this.mark("Reply", part.text)
        if (part.type !== "tool") continue
        if (part.state.status !== "completed" && part.state.status !== "error") continue
        if (typeof part.state.input.command === "string") {
          this.command(part.state.input.command, part.state.status === "error")
          continue
        }
        if (part.state.status === "error") {
          this.mark("Error", part.state.error.message)
          continue
        }
        const at = part.time.created
        const { metadata, input } = part.state
        if (!/^(apply_patch|patch|edit|write)$/.test(part.name)) continue
        const files = metadata?.files
        if (Array.isArray(files) && files.length && files.every(isFile)) {
          for (const f of files) this.add(recorded(f, at, this.request))
          continue
        }
        if (isFile(metadata?.filediff)) {
          this.add(recorded(metadata.filediff, at, this.request))
          continue
        }
        const patch = input.patchText ?? input.patch ?? input.input
        const path = String(input.filePath ?? input.path ?? "")
        if (typeof patch === "string") {
          for (const chunk of patch.replace(/\r\n/g, "\n").split(/(?=^\*\*\* (?:Update|Add|Delete) File: )/m)) {
            const match = chunk.match(/^\*\*\* (Update|Add|Delete) File: (.+)\n?/)
            if (!match) continue
            const status = match[1] === "Add" ? "added" : match[1] === "Delete" ? "deleted" : "modified"
            this.add(excerpt(match[2], status, chunk.slice(match[0].length), at, this.request))
          }
        } else if (path) {
          const lines = (value: unknown, sign: string) => typeof value === "string" && value
            ? value.replace(/\n$/, "").split("\n").map(line => sign + line).join("\n") : ""
          const body = lines(input.oldString, "-") + "\n" + lines(input.content ?? input.newString, "+")
          this.add(excerpt(path, "modified", body, at, this.request))
        }
      }
      if (m.error) this.mark("Error", m.error.message)
    }
  }
}
