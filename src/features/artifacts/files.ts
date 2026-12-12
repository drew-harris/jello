import { isUtf8 } from "node:buffer"
import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { absolutePath, contains, missing } from "../jj/worktrees/repository.ts"
import { relativePath, type Excerpt } from "./model.ts"

const maxFileBytes = 4 * 1024 * 1024
const maxExcerptBytes = 64 * 1024

export async function authorizePath(root: string, path: string, allowMissing = false): Promise<string> {
  const file = relativePath(path)
  const workspace = await realpath(absolutePath(root))
  const target = join(workspace, file)
  let entry = target
  // Only skip absent entries. A dangling symlink exists according to lstat,
  // so it must pass realpath below even when the historical file is missing.
  while (allowMissing && entry !== workspace) {
    try { await lstat(entry); break } catch (error) {
      if (!missing(error)) throw error
      entry = dirname(entry)
    }
  }
  const canonical = await realpath(entry)
  if (!contains(workspace, canonical)) throw new Error("File must be inside this workspace.")
  const info = await lstat(canonical)
  if (entry !== target) {
    if (!info.isDirectory()) throw new Error("Expected a workspace directory for the missing file.")
    return join(canonical, relative(entry, target))
  }
  if (!info.isFile()) throw new Error("Expected a regular workspace file.")
  return canonical
}

async function readText(path: string, signal?: AbortSignal): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxFileBytes) throw new Error("Preview supports text files up to 4 MiB.")
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    signal?.throwIfAborted()
    // Also detect atomic replacements and ancestors redirected since authorization.
    const [after, current] = await Promise.all([lstat(path), realpath(path)])
    if (current !== path || after.dev !== info.dev || after.ino !== info.ino || offset !== info.size
      || after.size !== info.size || after.mtimeMs !== info.mtimeMs) {
      throw new Error("File changed while loading the preview. Refresh and try again.")
    }
    if (!isUtf8(bytes)) throw new Error("File is not valid UTF-8.")
    const text = bytes.toString("utf8")
    if (/[\x00-\x08\x0e-\x1f\x7f]/.test(text)) throw new Error("Cannot preview a binary file.")
    return text
  } finally { await file.close() }
}

export async function readExcerpt(root: string, path: string, start: number, end: number, signal?: AbortSignal): Promise<Excerpt> {
  signal?.throwIfAborted()
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 1_000_000 || end - start >= 400) {
    throw new Error("Expected a range of 1–400 lines between lines 1 and 1,000,000.")
  }
  const absolute = await authorizePath(root, path)
  signal?.throwIfAborted()
  const source = await readText(absolute, signal)
  signal?.throwIfAborted()

  // Avoid splitting a newline-dense file into millions of strings. A final
  // newline terminates the last line; it doesn't create another selectable row.
  const lines: string[] = []
  let offset = 0
  for (let line = 1; line <= end && offset < source.length; line++) {
    const newline = source.indexOf("\n", offset)
    const until = newline === -1 ? source.length : newline
    if (line >= start) lines.push(source.slice(offset, source[until - 1] === "\r" ? until - 1 : until))
    offset = until + 1
  }
  if (!lines.length) throw new Error("The requested start line no longer exists in this file.")
  const text = lines.join("\n")
  if (Buffer.byteLength(text) > maxExcerptBytes) throw new Error("Excerpt exceeds 64 KiB. Select fewer lines.")
  return { text, start, end: start + lines.length - 1 }
}
