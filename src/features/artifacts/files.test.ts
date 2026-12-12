import { strict as assert } from "node:assert"
import { mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { authorizePath, readExcerpt } from "./files.ts"

async function workspace(run: (root: string) => Promise<void>) {
  const parent = join(tmpdir(), "opencode")
  await mkdir(parent, { recursive: true })
  const fixture = await realpath(await mkdtemp(join(parent, "jello-artifacts-")))
  try {
    const root = join(fixture, "workspace")
    await mkdir(root)
    await run(root)
  } finally { await rm(fixture, { recursive: true, force: true }) }
}

test("authorizes canonical files and missing historical paths only inside the workspace", () => workspace(async root => {
  await mkdir(join(root, "src"))
  const file = join(root, "src", "a b.ts")
  await writeFile(file, "current")
  await symlink("src", join(root, "alias"))
  await symlink("alias/a b.ts", join(root, "link"))
  assert.equal(await authorizePath(root, "link"), file)
  assert.equal(await authorizePath(root, "alias/old/deleted.ts", true), join(root, "src/old/deleted.ts"))
  assert.equal(await authorizePath(root, "gone/tree/file", true), join(root, "gone/tree/file"))
  await assert.rejects(authorizePath(root, "gone/tree/file"))
  await assert.rejects(authorizePath(root, "src", true), /regular/)
  for (const path of ["", " ", ".", "..", "../file", "src/../link", "src//file", "src/", "src/\0", file,
    "C:/file", "C:\\file", "\\\\server\\share", "..\\file", "src\\..\\file"]) {
    await assert.rejects(authorizePath(root, path, true), `Invalid path: ${JSON.stringify(path)}`)
  }
}))

test("rejects symlink escapes and broken links even with missing descendants", () => workspace(async root => {
  const outside = `${root}-other`
  await mkdir(outside)
  await writeFile(join(outside, "secret"), "private")
  await symlink(outside, join(root, "escape"))
  await symlink("escape/secret", join(root, "leaf"))
  await symlink(join(outside, "missing"), join(root, "dangling"))
  await symlink("missing", join(root, "broken"))
  for (const path of ["leaf", "escape/secret", "escape/gone", "escape/gone/deleted.ts",
    "dangling", "dangling/dir/file", "broken", "broken/file"]) {
    await assert.rejects(authorizePath(root, path, true), path)
  }
  await assert.rejects(readExcerpt(root, "leaf", 1, 1), /inside this workspace/)
}))

test("excerpts use inclusive line numbers, preserve blank lines and clamp only the end", () => workspace(async root => {
  const file = join(root, "source")
  await writeFile(file, "header\r\n  café  \r\n\r\nlast 🍎\r\n")
  assert.deepEqual(await readExcerpt(root, "source", 2, 3), { start: 2, end: 3, text: "  café  \n" })
  assert.deepEqual(await readExcerpt(root, "source", 3, 30), { start: 3, end: 4, text: "\nlast 🍎" })
  await assert.rejects(readExcerpt(root, "source", 5, 5), /start line/)
  await writeFile(file, "first\nlast")
  assert.deepEqual(await readExcerpt(root, "source", 2, 2), { start: 2, end: 2, text: "last" })
  await writeFile(file, "")
  await assert.rejects(readExcerpt(root, "source", 1, 1), /start line/)
}))

test("enforces range boundaries and cancellation even on densely packed lines", () => workspace(async root => {
  await writeFile(join(root, "source"), "\n".repeat(999_999) + "end")
  assert.deepEqual(await readExcerpt(root, "source", 999_601, 1_000_000),
    { start: 999_601, end: 1_000_000, text: "\n".repeat(399) + "end" })
  for (const [start, end] of [[0, 1], [1.5, 2], [1, 2.5], [1, NaN], [3, 2], [1, 401], [1_000_000, 1_000_001]]) {
    await assert.rejects(readExcerpt(root, "source", start, end), /range/)
  }
  await assert.rejects(readExcerpt(root, "source", 1, 1, AbortSignal.abort()), { name: "AbortError" })
}))

test("rejects binary or malformed files and bounds file and excerpt bytes independently", () => workspace(async root => {
  const file = join(root, "source")
  await writeFile(file, "ok\n\0binary")
  await assert.rejects(readExcerpt(root, "source", 1, 1), /binary/)
  await writeFile(file, Buffer.from([0x61, 0x0a, 0xc3]))
  await assert.rejects(readExcerpt(root, "source", 1, 1), /UTF-8/)
  await writeFile(file, "é".repeat(32_768) + "\nok")
  assert.equal((await readExcerpt(root, "source", 1, 1)).text.length, 32_768)
  await assert.rejects(readExcerpt(root, "source", 1, 2), /64 KiB/)
  assert.equal((await readExcerpt(root, "source", 2, 2)).text, "ok")
  await truncate(file, 4 * 1024 * 1024 + 1)
  await assert.rejects(readExcerpt(root, "source", 1, 1), /4 MiB/)
}))
