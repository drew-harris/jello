import { lstat, readFile, realpath, stat } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"

export function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT"
}

export function contains(parent: string, child: string) {
  const path = relative(parent, child)
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`))
}

export function absolutePath(value: string) {
  if (!isAbsolute(value) || value.includes("\0")) throw new Error("Expected an absolute workspace path.")
  return resolve(value)
}

// Filesystem-only detection keeps ordinary Git projects and plugin setup cheap.
// A marker counts even while `jj git init` is still building its store. Never
// route a checkout with partial or broken JJ metadata to Git for mutation.
export async function jjRoot(directory: string): Promise<string | undefined> {
  let root = await realpath(absolutePath(directory))
  for (;;) {
    try {
      await lstat(join(root, ".jj"))
      return root
    } catch (error) {
      if (!missing(error)) throw error
      const parent = dirname(root)
      if (parent === root) return
      root = parent
    }
  }
}

// Resolve the actual store, not just the workspace path: .jj/repo may be a link
// file, a directory, or a symlink. Paths are local to this server, never the GUI.
export async function jjRepository(directory: string): Promise<{ root: string; store: string; main: boolean } | undefined> {
  const root = await jjRoot(directory)
  if (!root) return
  const metadata = join(root, ".jj")
  const pointer = join(metadata, "repo")
  try {
    const info = await stat(pointer)
    const store = await realpath(info.isDirectory() ? pointer : resolve(metadata, await readFile(pointer, "utf8")))
    return { root, store, main: info.isDirectory() }
  } catch (error) {
    if (!missing(error)) throw error
    throw new Error(`JJ metadata is incomplete at ${metadata}. Repair it before managing workspaces.`, { cause: error })
  }
}
