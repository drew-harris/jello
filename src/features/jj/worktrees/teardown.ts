import { spawn } from "node:child_process"
import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { JJWorktreeOptions } from "./options.ts"
import { missing } from "./repository.ts"

export async function readTeardown(main: string) {
  const path = join(main, ".jello.json")
  const file = await lstat(path).catch(error => {
    if (!missing(error)) throw error
  })
  if (!file) return
  if (!file.isFile() || file.size > 1024 * 1024)
    throw new Error(`${path} must be a regular file of at most 1 MiB.`)
  let config
  try { config = JSON.parse(await readFile(path, "utf8")) }
  catch (error) { throw new Error(`Cannot read ${path}: ${error}`, { cause: error }) }
  const object = (value: unknown) => value !== null && typeof value === "object" && !Array.isArray(value)
  if (!object(config) || (config.workspace !== undefined && !object(config.workspace)))
    throw new Error(`Expected an object for ${path} and its workspace settings.`)
  const command: unknown = config.workspace?.teardown
  if (command === undefined) return
  if (typeof command !== "string" || !command.trim() || command.includes("\0"))
    throw new Error(`Expected a non-empty workspace.teardown command in ${path}.`)
  return command
}

export async function runTeardown(command: string, main: string,
  target: { root: string; name: string; commitID: string }, options: JJWorktreeOptions, signal: AbortSignal) {
  signal.throwIfAborted()
  const windows = process.platform === "win32"
  const child = spawn(windows ? "cmd.exe" : "/bin/sh", windows ? ["/d", "/s", "/c", command] : ["-c", command], {
    cwd: target.root, detached: !windows, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, JELLO_WORKSPACE_ROOT: target.root, JELLO_WORKSPACE_NAME: target.name,
      JELLO_MAIN_ROOT: main, JELLO_WORKSPACE_COMMIT: target.commitID },
  })
  let failure = ""
  let output = ""
  let bytes = 0
  // Stop the shell's foreground commands too, including pipelines.
  function stop(reason: string) {
    if (failure) return
    failure = reason
    if (!windows && child.pid) {
      try { process.kill(-child.pid, "SIGKILL"); return } catch { /* already exited */ }
    }
    child.kill("SIGKILL")
  }
  const abort = () => stop("cancelled")
  // Leave room for checkout validation within Desktop's five-minute RPC budget.
  const timer = setTimeout(() => stop("timed out"), Math.min(options.writeTimeoutMs, 120_000))
  signal.addEventListener("abort", abort, { once: true })
  try {
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => {
      bytes += chunk.length
      output = (output + chunk.toString()).slice(-4096)
      if (bytes > options.maxOutputBytes) stop("output limit exceeded")
    })
    await new Promise<void>(resolve => {
      child.once("error", error => { failure ||= error.message })
      child.once("close", (code, killed) => {
        if (code !== 0) failure ||= killed ?? `exit ${code}`
        resolve()
      })
    })
    signal.throwIfAborted()
    if (failure) throw new Error(`Workspace kept. Teardown failed (${failure}).\n${output.trim()}`)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }
}
