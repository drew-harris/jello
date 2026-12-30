import { strict as assert } from "node:assert"
import { execFile } from "node:child_process"
import { access, chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { promisify } from "node:util"
import { createJJWorktreeStrategy } from "./strategy"
import { worktreeOptions } from "./options"
import { jjRepository } from "./repository"
import { setupJJWorktrees } from "./server"
import { workspaceActions } from "./cleanup"
import { readTeardown, runTeardown } from "./teardown"
import type { Plugin } from "@opencode/plugin"
import type { WorktreeDefinition } from "@opencode/plugin/promise/worktree"

const execute = promisify(execFile)
const context = () => ({ signal: new AbortController().signal })
const defaults = worktreeOptions(undefined)!

async function fixture(work: (f: { base: string; root: string; jj(args: string[], cwd?: string): Promise<string> }) => Promise<void>) {
  const parent = join(tmpdir(), "opencode")
  await mkdir(parent, { recursive: true })
  const base = await realpath(await mkdtemp(join(parent, "jello-worktrees-")))
  const root = join(base, "main repo")
  const jj = async (args: string[], cwd = root) => (await execute("jj", ["--config", "user.name=Jello Test", "--config", "user.email=test@example.invalid", ...args], { cwd })).stdout
  try {
    await execute("jj", ["git", "init", root])
    await writeFile(join(root, ".gitignore"), "build/\n")
    await writeFile(join(root, "tracked.txt"), "base\n")
    await jj(["commit", "-m", "base"])
    await work({ base, root, jj })
  } finally { await rm(base, { recursive: true, force: true }) }
}

test("JJ worktree options validate budgets and offer an opt-out", () => {
  assert.equal(worktreeOptions(false), undefined)
  assert.equal(defaults.sparsePatterns, "copy")
  assert.equal(defaults.start, "main")
  for (const value of [null, [], "yes", { writeTimeoutMs: 0 }, { maxOutputBytes: Infinity }, { colocate: "yes" }, { start: "head" }, { unknown: true }]) {
    assert.throws(() => worktreeOptions(value))
  }
  assert.equal(worktreeOptions({ writeTimeoutMs: 900_000 })!.writeTimeoutMs, 900_000)
})

test("defaults to main unless the caller selects another base", { timeout: 30_000 }, async () => fixture(async ({ base, root, jj }) => {
  await jj(["bookmark", "set", "main", "-r", "@-"])
  await writeFile(join(root, "tracked.txt"), "feature\n")
  await jj(["commit", "-m", "feature"])
  await jj(["bookmark", "set", "feature", "-r", "@-"])
  const id = (ref: string, cwd = root) => jj(["log", "--no-graph", "-r", ref, "-T", "commit_id"], cwd)
  const strategy = createJJWorktreeStrategy(root, defaults)
  const directory = join(base, "default")
  await strategy.create({ sourceDirectory: root, directory }, context())
  assert.equal(await id("@-", directory), await id("main"))
  const explicit = join(base, "explicit")
  await strategy.create({ sourceDirectory: root, directory: explicit, branch: "feature" }, context())
  assert.equal(await id("@-", explicit), await id("feature"))
  const current = join(base, "current")
  await createJJWorktreeStrategy(root, worktreeOptions({ start: "current" })!).create({ sourceDirectory: root, directory: current }, context())
  assert.equal(await id("@-", current), await id("@"))
}))

test("without main, create snapshots current work once, creates a fresh child and lists without snapshotting", { timeout: 30_000 }, async () => fixture(async ({ base, root, jj }) => {
  const strategy = createJJWorktreeStrategy(root, defaults)
  await writeFile(join(root, "tracked.txt"), "source edits\n")
  const directory = join(base, "task with spaces ☃")
  assert.deepEqual(await strategy.create({ sourceDirectory: root, directory }, context()), { directory })
  assert.equal(await readFile(join(directory, "tracked.txt"), "utf8"), "source edits\n")
  const original = await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@", "-T", "commit_id"])
  const parent = await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@-", "-T", "commit_id"], directory)
  assert.equal(parent, original)
  assert.notEqual(await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@", "-T", "commit_id"], directory), original)
  await access(join(directory, ".git"))
  await writeFile(join(directory, "tracked.txt"), "not snapshotted by list\n")
  const before = await jj(["op", "log", "--ignore-working-copy", "--limit", "1", "--no-graph", "-T", "id"])
  const list = await strategy.list(directory, context())
  const after = await jj(["op", "log", "--ignore-working-copy", "--limit", "1", "--no-graph", "-T", "id"])
  assert.equal(after, before)
  assert.deepEqual(list, [{ directory: root, type: "root" }, { directory, type: "worktree" }])
}))

test("explicit refs, sparse copy, alternate sparse modes and sibling starts", { timeout: 30_000 }, async () => fixture(async ({ base, root, jj }) => {
  await jj(["bookmark", "set", "base", "-r", "@-"])
  await jj(["sparse", "set", "--clear", "--add", "tracked.txt"])
  const strategy = createJJWorktreeStrategy(root, defaults)
  const directory = join(base, "sparse")
  await strategy.create({ sourceDirectory: root, directory, branch: "base" }, context())
  assert.equal(await jj(["sparse", "list"], directory), await jj(["sparse", "list"]))
  assert.equal(await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@-", "-T", "commit_id"], directory), await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "base", "-T", "commit_id"]))
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: join(base, "multi"), branch: "all()" }, context()), /exactly one/)
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: join(base, "flag"), branch: "--help" }, context()))
  const empty = join(base, "empty")
  await createJJWorktreeStrategy(root, { ...defaults, sparsePatterns: "empty" }).create({ sourceDirectory: root, directory: empty }, context())
  await assert.rejects(access(join(empty, "tracked.txt")))
  const sibling = join(base, "sibling")
  await createJJWorktreeStrategy(root, { ...defaults, start: "parents" }).create({ sourceDirectory: root, directory: sibling }, context())
  assert.equal(await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@-", "-T", "commit_id"], sibling), await jj(["log", "--no-graph", "--ignore-working-copy", "-r", "@-", "-T", "commit_id"]))
}))

test("remove protects changes and ignored files, and force uses JJ to forget and remove", { timeout: 30_000 }, async () => fixture(async ({ base, root, jj }) => {
  const strategy = createJJWorktreeStrategy(root, defaults)
  const directory = join(base, "remove-me")
  await strategy.create({ sourceDirectory: root, directory }, context())
  await mkdir(join(directory, "build"))
  await writeFile(join(directory, "build", "valuable.txt"), "ignored")
  await assert.rejects(strategy.remove({ directory, force: false }, context()), (error: unknown) => (error as { forceRequired: boolean }).forceRequired === true)
  await access(join(directory, "build", "valuable.txt"))
  await writeFile(join(directory, "tracked.txt"), "preserve this commit\n")
  await assert.rejects(strategy.remove({ directory, force: false }, context()), (error: unknown) => (error as { forceRequired: boolean }).forceRequired === true)
  await strategy.remove({ directory, force: true }, context())
  await assert.rejects(access(directory))
  assert.equal((await strategy.list(root, context())).length, 1)
  assert.match(await jj(["log", "--ignore-working-copy", "--no-graph", "-r", "all()", "-T", "description"]), /base/)
  const { stdout } = await execute("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", "all()", "-T", 'commit_id ++ "\\n"'], { cwd: root })
  const contents = await Promise.all(stdout.trim().split("\n").map(async (id) => {
    try { return await jj(["file", "show", "--ignore-working-copy", "-r", id, "tracked.txt"]) } catch { return "" }
  }))
  assert.ok(contents.includes("preserve this commit\n"), "force removal must snapshot tracked edits before deleting the checkout")
  const clean = join(base, "clean")
  await strategy.create({ sourceDirectory: root, directory: clean }, context())
  await strategy.remove({ directory: clean, force: false }, context())
  await assert.rejects(access(clean))
}))

test("sparse checkout removal requires confirmation even for an empty change", { timeout: 30_000 }, async () => fixture(async ({ base, root }) => {
  const strategy = createJJWorktreeStrategy(root, { ...defaults, sparsePatterns: "empty" })
  const directory = join(base, "sparse-remove")
  await strategy.create({ sourceDirectory: root, directory }, context())
  // This path exists in the repo but is outside the JJ sparse checkout.
  await writeFile(join(directory, "tracked.txt"), "not snapshotted by sparse JJ\n")
  await assert.rejects(strategy.remove({ directory, force: false }, context()), (error: unknown) => (error as { forceRequired: boolean; message: string }).forceRequired && /sparse/.test((error as Error).message))
  assert.equal(await readFile(join(directory, "tracked.txt"), "utf8"), "not snapshotted by sparse JJ\n")
}))

test("queued cancellation cannot mutate later or block subsequent operations", { timeout: 30_000 }, async () => fixture(async ({ base, root }) => {
  let entered!: () => void; let release!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  const strategy = createJJWorktreeStrategy(root, defaults, async () => { entered(); await held })
  const other = createJJWorktreeStrategy(root, defaults)
  const directory = join(base, "held")
  await strategy.create({ sourceDirectory: root, directory }, context())
  const removal = strategy.remove({ directory, force: true }, context())
  await started
  const controller = new AbortController()
  const cancelled = other.create({ sourceDirectory: root, directory: join(base, "cancelled") }, { signal: controller.signal })
  controller.abort(new Error("queued cancellation"))
  try { await assert.rejects(cancelled, /queued cancellation/) } finally { release() }
  await removal
  await other.create({ sourceDirectory: root, directory: join(base, "next") }, context())
  await assert.rejects(access(join(base, "cancelled")))
}))

test("a custom JJ executable respects read timeouts and in-flight cancellation", { timeout: 30_000 }, async () => fixture(async ({ base, root }) => {
  const command = join(base, "slow-jj")
  await writeFile(command, "#!/bin/sh\nexec sleep 30\n")
  await chmod(command, 0o755)
  const strategy = createJJWorktreeStrategy(root, { ...defaults, command, readTimeoutMs: 50 })
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: join(base, "timed-out") }, context()))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error("in-flight cancellation")), 50)
  try {
    const cancellable = createJJWorktreeStrategy(root, { ...defaults, command })
    await assert.rejects(cancellable.create({ sourceDirectory: root, directory: join(base, "aborted") }, { signal: controller.signal }))
  } finally { clearTimeout(timer) }
  await assert.rejects(access(join(base, "timed-out")))
  await assert.rejects(access(join(base, "aborted")))
}))

test("refuse canonical roots, unrelated repositories, subdirectories, symlinks and overlapping destinations", { timeout: 30_000 }, async () => fixture(async ({ base, root }) => {
  const strategy = createJJWorktreeStrategy(root, defaults)
  await assert.rejects(strategy.remove({ directory: root, force: true }, context()), /main or canonical/)
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: join(root, "nested") }, context()), /overlap/)
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: root }, context()), /already exists/)
  const directory = join(base, "secondary")
  await strategy.create({ sourceDirectory: root, directory }, context())
  const sub = join(directory, "sub"); await mkdir(sub)
  await assert.rejects(strategy.remove({ directory: sub, force: true }, context()), /exact/)
  const alias = join(base, "alias"); await symlink(directory, alias)
  await assert.rejects(strategy.remove({ directory: alias, force: true }, context()), /symlink/)
  const other = join(base, "unrelated"); await execute("jj", ["git", "init", other])
  await assert.rejects(strategy.remove({ directory: other, force: true }, context()), /does not belong/)
  await assert.rejects(strategy.create({ sourceDirectory: other, directory: join(base, "bad") }, context()), /does not belong/)
  const blocked = createJJWorktreeStrategy(root, defaults, async () => { throw new Error("Running session") })
  await assert.rejects(blocked.remove({ directory, force: true }, context()), /Running session/)
  await access(directory)
}))

test("non-colocated and renamed workspaces, duplicate basenames, missing roots and cancellation", { timeout: 30_000 }, async () => fixture(async ({ base, root, jj }) => {
  const strategy = createJJWorktreeStrategy(root, { ...defaults, colocate: false })
  await mkdir(join(base, "one")); await mkdir(join(base, "two"))
  const a = join(base, "one", "task"); const b = join(base, "two", "task")
  await Promise.all([strategy.create({ sourceDirectory: root, directory: a }, context()), strategy.create({ sourceDirectory: root, directory: b }, context())])
  await assert.rejects(access(join(a, ".git")))
  assert.equal((await jjRepository(a))!.store, (await jjRepository(root))!.store)
  await jj(["workspace", "rename", "renamed workspace"], a)
  await strategy.remove({ directory: a, force: true }, context())
  await rm(b, { recursive: true, force: true })
  assert.deepEqual(await strategy.list(root, context()), [{ directory: root, type: "root" }])
  const controller = new AbortController(); controller.abort(new Error("cancelled"))
  await assert.rejects(strategy.create({ sourceDirectory: root, directory: join(base, "cancelled") }, { signal: controller.signal }), /cancelled/)
  await assert.rejects(access(join(base, "cancelled")))
}))

test("setup registers only for JJ and supports disabling without touching a broken repository", async () => fixture(async ({ root, base }) => {
  let registered = 0
  const ctx = (directory: string, options: unknown = {}) => ({
    options, location: { directory, project: { canonical: directory } },
    worktree: { transform: async (fn: (editor: { add(): void }) => void) => fn({ add: () => { registered++ } }) },
  }) as unknown as Plugin.Context
  const stopJJ = await setupJJWorktrees(ctx(root))
  assert.equal(registered, 1)
  const stopGit = await setupJJWorktrees(ctx(base))
  stopJJ?.()
  stopGit?.()
  await setupJJWorktrees(ctx("/does-not-exist", { jjWorktrees: false }))
  assert.equal(registered, 1)
  const broken = join(base, "broken")
  await mkdir(join(broken, ".jj"), { recursive: true })
  await assert.rejects(setupJJWorktrees(ctx(broken)), /metadata is incomplete/)
  assert.equal(registered, 1)
}))

test("an open Git checkout switches to JJ and back without replacing the host strategy", async () => fixture(async ({ base, root }) => {
  const marker = join(root, ".jj")
  const saved = join(base, "saved-jj")
  await rename(marker, saved)
  let selected: WorktreeDefinition | undefined
  let replay!: () => void
  const ctx = {
    options: {}, location: { directory: root, project: { canonical: root, id: "project" } },
    worktree: {
      transform: async (fn: (editor: { add(strategy: WorktreeDefinition): void }) => void) => {
        replay = () => {
          selected = undefined
          fn({ add: (strategy) => { selected = strategy } })
        }
        replay()
      },
      reload: async () => replay(),
    },
  }
  const stop = await setupJJWorktrees(ctx as unknown as Plugin.Context)
  assert.ok(stop)
  const expectJJ = async (enabled: boolean) => {
    for (let i = 0; i < 100 && !!selected !== enabled; i++) await delay(20)
    assert.equal(selected?.id, enabled ? "jello.jj" : undefined)
  }
  try {
    await expectJJ(false)
    await mkdir(marker)
    await expectJJ(true)
    await assert.rejects(selected!.create({ sourceDirectory: root, directory: join(base, "blocked") }, context()), /metadata is incomplete/)
    await rm(marker, { recursive: true })
    await expectJJ(false)
    await rename(saved, marker)
    await expectJJ(true)
    assert.deepEqual(await selected!.list(root, context()), [{ directory: root, type: "root" }])
    await rename(marker, saved)
    await expectJJ(false)
  } finally { stop() }
  await rename(saved, marker)
  await delay(150)
  assert.equal(selected, undefined)
}))

test("server registration protects busy sessions across pages, including force removal", { timeout: 30_000 }, async () => fixture(async ({ base, root }) => {
  let registered!: WorktreeDefinition
  let busy = true
  const pages: unknown[] = []
  const directory = join(base, "session-workspace")
  const stop = await setupJJWorktrees({
    options: {}, location: { directory: root, project: { canonical: root, id: "project" } },
    worktree: { transform: async (fn: (editor: { add(strategy: WorktreeDefinition): void }) => void) => fn({ add: (strategy) => { registered = strategy } }) },
    session: { list: async (input: { cursor?: string }) => {
      pages.push(input)
      return input.cursor ? {
        data: [{ time: { busy: 20, idle: busy ? 10 : 20 }, location: { directory } }], cursor: {},
      } : { data: [], cursor: { next: "page-2" } }
    } },
  } as unknown as Plugin.Context)
  stop?.()
  await registered.create({ sourceDirectory: root, directory }, context())
  await assert.rejects(registered.remove({ directory, force: true }, context()), /running OpenCode session/)
  await access(directory)
  assert.deepEqual(pages, [{ project: "project", limit: 100 }, { cursor: "page-2", limit: 100 }])
  busy = false
  await registered.remove({ directory, force: false }, context())
  await assert.rejects(access(directory))
}))

test("unidentified global projects cannot create under an unstable project identity", async () => fixture(async ({ root, base }) => {
  let registered!: WorktreeDefinition
  const stop = await setupJJWorktrees({
    options: {}, location: { directory: root, project: { canonical: root, id: "global" } },
    worktree: { transform: async (fn: (editor: { add(strategy: WorktreeDefinition): void }) => void) => fn({ add: (strategy) => { registered = strategy } }) },
  } as unknown as Plugin.Context)
  stop?.()
  await assert.rejects(registered.create({ sourceDirectory: root, directory: join(base, "no-project") }, context()), /initial commit/)
  await assert.rejects(access(join(base, "no-project")))
}))

function service(main: string, directory: string, location = main) {
  const session = (id: string, archived = 0) => ({ id, title: id, location: { directory }, time: { busy: 0, idle: 0, archived: archived || undefined } })
  const chats = [session("a"), session("b", 1)]
  const moves: string[] = []
  const find = (id: string) => chats.find(c => c.id === id)!
  const state = { fail: "", skip: "", refreshed: false }
  const actions = workspaceActions({
    options: {}, location: { directory: location, project: { canonical: main, id: "test" } },
    worktree: { refresh: async () => { state.refreshed = true } },
    session: {
      list: async ({ cursor, directory }: { cursor?: string; directory?: string }) => directory
        ? { data: chats.filter(c => c.location.directory === directory), cursor: {} }
        : cursor ? { data: chats.slice(1), cursor: {} }
        : { data: chats.slice(0, 1), cursor: { next: "2" } },
      get: async ({ sessionID }: { sessionID: string }) => find(sessionID),
      move: async ({ sessionID, directory }: { sessionID: string; directory: string }) => {
        moves.push(sessionID)
        if (sessionID === state.fail) throw new Error("move failed")
        if (sessionID !== state.skip) find(sessionID).location.directory = directory
      },
    },
  } as unknown as Plugin.Context)
  return { chats, moves, state, actions, session }
}

test("cleanup updates a stale linked checkout and verifies the selected revision", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "linked")
    await jj(["workspace", "add", "--colocate", "--name", "other", path])
    await writeFile(join(path, "tracked.txt"), "keep this change\n")
    await jj(["status"], path)
    await writeFile(join(root, "new.txt"), "updated from main\n")
    await jj(["rebase", "-r", "other@", "-d", "@"])
    const commitID = await jj(["log", "--no-graph", "-r", "other@", "-T", "commit_id"])
    await assert.rejects(jj(["--config", "snapshot.auto-update-stale=false", "status"], path), /working copy is stale/)
    const { actions, state } = service(root, path)
    const { signal } = context()
    const review = await actions.inspect(root, { root: path, name: "other", commitID }, signal)
    const moved = await actions.move(root, review.token, signal)
    await actions.remove(root, moved.token, signal)
    await assert.rejects(access(path))
    assert.ok(state.refreshed)
    assert.equal(await jj(["file", "show", "-r", commitID, "tracked.txt"]), "keep this change\n")
  }))

test("cleanup preserves unsnapshotted edits on JJ’s divergent revision after a stale update", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "linked")
    await jj(["workspace", "add", "--colocate", "--name", "other", path])
    await writeFile(join(path, "tracked.txt"), "unsnapshotted edit\n")
    await writeFile(join(root, "new.txt"), "updated from main\n")
    await jj(["rebase", "-r", "other@", "-d", "@"])
    const commitID = await jj(["log", "--no-graph", "-r", "other@", "-T", "commit_id"])
    const { actions } = service(root, path)
    const { signal } = context()
    const review = await actions.inspect(root, { root: path, name: "other", commitID }, signal)
    const moved = await actions.move(root, review.token, signal)
    await actions.remove(root, moved.token, signal)
    assert.equal(await jj(["file", "show", "-r", 'files("tracked.txt") & ~::@', "tracked.txt"]), "unsnapshotted edit\n")
  }))

test("native removal handles stale workspaces with and without force", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const strategy = createJJWorktreeStrategy(root, defaults)
    for (const force of [false, true]) {
      const directory = join(base, "linked")
      await jj(["workspace", "add", "--colocate", "--name", "other", directory])
      await writeFile(join(root, "new.txt"), `updated from main ${force}\n`)
      await jj(["rebase", "-r", "other@", "-d", "@"])
      await assert.rejects(jj(["--config", "snapshot.auto-update-stale=false", "status"], directory), /working copy is stale/)
      await strategy.remove({ directory, force }, context())
      await assert.rejects(access(directory))
    }
  }))

test("cleanup reviews populated submodules and rejects newly populated paths", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "linked")
    const module = "vendor/local lib"
    const git = (...args: string[]) => execute("git", args, { cwd: root })
    const head = (await git("rev-parse", "HEAD")).stdout.trim()
    await writeFile(join(root, ".gitmodules"), `[submodule "lib"]\n\tpath = ${module}\n\turl = ${root}\n`)
    await git("add", ".gitmodules")
    await git("update-index", "--add", "--cacheinfo", `160000,${head},${module}`)
    await git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "submodule")
    await jj(["workspace", "add", "--colocate", "--name", "other", "-r", "@-", path])
    const target = { root: path, name: "other", commitID: await jj(["log", "-r", "@", "--no-graph", "-T", "commit_id"], path) }
    const { actions, moves } = service(root, path)
    const { signal } = context()
    const empty = await actions.inspect(root, target, signal)
    assert.deepEqual(empty.submodules, [])
    await execute("git", ["-c", "protocol.file.allow=always", "submodule", "update", "--init"], { cwd: path })
    await writeFile(join(path, module, "tracked.txt"), "local edits")
    await assert.rejects(actions.move(root, empty.token, signal), /submodule now contains files/)
    assert.deepEqual(moves, [])
    const review = await actions.inspect(root, target, signal)
    assert.deepEqual(review.submodules, [module])
    await assert.rejects(actions.move(root, review.token, signal), /Confirm deletion/)
    const strategy = createJJWorktreeStrategy(root, defaults)
    await assert.rejects(strategy.remove({ directory: path, force: false }, context()), /submodule contents/)
    const moved = await actions.move(root, (await actions.inspect(root, target, signal)).token, signal, true)
    await actions.remove(root, moved.token, signal)
    await assert.rejects(access(path))
  }))

test("cleanup runs only the reviewed main command, then rechecks before moving sessions", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "linked checkout")
    await jj(["workspace", "add", "--colocate", "--name", "other", path])
    const target = { root: path, name: "other", commitID: await jj(["log", "-r", "@", "--no-graph", "-T", "commit_id"], path) }
    const { actions, moves, chats } = service(root, path)
    const { signal } = context()
    const configure = (teardown: string) => writeFile(join(root, ".jello.json"), JSON.stringify({ workspace: { teardown } }))
    const inspect = () => actions.inspect(root, target, signal)
    const command = `printf '%s\\n' "$PWD" "$JELLO_WORKSPACE_ROOT" "$JELLO_MAIN_ROOT" "$JELLO_WORKSPACE_NAME" "$JELLO_WORKSPACE_COMMIT" >> "$JELLO_MAIN_ROOT/result"`
    await configure(command)
    const review = await inspect()
    assert.equal(review.teardown, command)
    await assert.rejects(access(join(root, "result")))
    await assert.rejects(actions.move(root, review.token, signal), /expired/)
    const stale = await inspect()
    await configure("echo failed >&2; exit 7")
    await assert.rejects(actions.teardown(root, stale.token, signal), /teardown changed/)
    await assert.rejects(actions.teardown(root, (await inspect()).token, signal), /exit 7.*failed/s)
    assert.deepEqual(moves, [])
    await access(path)
    await configure(command)
    const done = await actions.teardown(root, (await inspect()).token, signal)
    assert.equal(await readFile(join(root, "result"), "utf8"), [path, path, root, "other", target.commitID, ""].join("\n"))
    chats[1].time.busy = 1
    await assert.rejects(actions.move(root, done.token, signal), /running work/)
    assert.deepEqual(moves, [])
    chats[1].time.idle = 2
    const retry = await actions.teardown(root, (await inspect()).token, signal)
    const moved = await actions.move(root, retry.token, signal)
    await actions.remove(root, moved.token, signal)
    assert.deepEqual(moves, ["a", "b"])
    await assert.rejects(access(path))
  }))

test("teardown rejects bad configuration and bounds shell execution", async () => fixture(async ({ root }) => {
  const config = join(root, ".jello.json")
  for (const value of ["{", "null", '{"workspace":{"teardown":false}}']) {
    await writeFile(config, value)
    await assert.rejects(readTeardown(root), /jello.json/)
  }
  const target = { root, name: "test", commitID: "a".repeat(40) }
  await assert.rejects(runTeardown("echo testing", root, target, { ...defaults, maxOutputBytes: 2 }, context().signal), /output limit/)
  await assert.rejects(runTeardown("sleep 10 | cat", root, target, { ...defaults, writeTimeoutMs: 100 }, context().signal), /timed out/)
}))

test("cleanup checks identity, pending edits, staged files, busy and nested chats before any move", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "checkout")
    await jj(["workspace", "add", "--colocate", "--name", "other", path])
    const { chats, moves, actions } = service(root, path)
    const { signal } = context()
    const head = () => jj(["log", "-r", "@", "--no-graph", "-T", "commit_id"], path)
    const target = { root: path, name: "other", commitID: await head() }
    const linked = service(root, path, path).actions
    assert.deepEqual(await linked.resolveTarget(path, "test", signal), { main: root, name: "other", commitID: target.commitID })
    await assert.rejects(linked.resolveTarget(path, "different", signal), /linked JJ workspace/)
    await assert.rejects(actions.resolveTarget(root, "test", signal), /linked JJ workspace/)
    const inspect = () => actions.inspect(root, target, signal)
    await assert.rejects(actions.inspect(root, { ...target, root }, signal), /current/)
    await assert.rejects(actions.inspect(root, { ...target, name: "default" }, signal), /changed/)
    await assert.rejects(actions.inspect(root, { ...target, commitID: "f".repeat(40) }, signal), /changed/)
    chats[1].time.busy = 12
    await assert.rejects(inspect(), /running work/)
    chats[1].time.idle = 13
    chats[1].location.directory = join(path, "child")
    await assert.rejects(inspect(), /nested/)
    chats[1].location.directory = path
    const review = await inspect()
    await writeFile(join(path, "tracked.txt"), "important\n")
    await assert.rejects(actions.move(root, review.token, signal), /changed/)
    await assert.rejects(actions.move(root, review.token, signal), /expired/)
    target.commitID = await head()
    await execute("git", ["add", "tracked.txt"], { cwd: path })
    await assert.rejects(inspect(), /staged/)
    assert.deepEqual(moves, [])
    assert.equal(await readFile(join(path, "tracked.txt"), "utf8"), "important\n")
  }))

test("cleanup never removes after a changed session set, partial move or unconfirmed move", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "checkout")
    await jj(["workspace", "add", "--colocate", "--name", "other", path])
    const { chats, moves, actions, state, session } = service(root, path)
    const { signal } = context()
    await writeFile(join(path, "saved.txt"), "keep in history\n")
    await mkdir(join(path, "build"))
    await writeFile(join(path, "build", "ignored"), "only remove after confirmation")
    const commitID = await jj(["log", "-r", "@", "--no-graph", "-T", "commit_id"], path)
    const inspect = () => actions.inspect(root, { root: path, name: "other", commitID }, signal)
    const first = await inspect()
    assert.equal(first.chats[1].archived, true)
    await assert.rejects(actions.remove(root, first.token, signal), /expired/)
    const review = await inspect()
    chats.push(session("new"))
    await assert.rejects(actions.move(root, review.token, signal), /sessions changed/)
    assert.deepEqual(moves, [])
    chats.pop()
    state.fail = "b"
    await assert.rejects(actions.move(root, (await inspect()).token, signal), /1\/2 session moves verified/)
    assert.deepEqual(chats.map(c => c.location.directory), [root, path])
    state.fail = ""
    state.skip = "b"
    await assert.rejects(actions.move(root, (await inspect()).token, signal), /not finished moving/)
    state.skip = ""
    const moved = await actions.move(root, (await inspect()).token, signal)
    chats.push(session("late"))
    await assert.rejects(actions.remove(root, moved.token, signal), /sessions changed/)
    await access(join(path, "build", "ignored"))
    assert.equal(state.refreshed, false)
    const retry = await actions.move(root, (await inspect()).token, signal)
    await actions.remove(root, retry.token, signal)
    await assert.rejects(access(path))
    assert.equal(state.refreshed, true)
    assert.equal(await jj(["file", "show", "-r", commitID, "saved.txt"]), "keep in history\n")
  }))

test("non-colocated cleanup refuses extra files and rechecks registration after chat moves", { timeout: 30_000 }, async () =>
  fixture(async ({ base, root, jj }) => {
    const path = join(base, "linked-only")
    await jj(["workspace", "add", "--no-colocate", "--name", "linked", path])
    const { actions, chats } = service(root, path)
    const { signal } = context()
    const commitID = await jj(["log", "-r", "@", "--no-graph", "-T", "commit_id"], path)
    const inspect = () => actions.inspect(root, { root: path, name: "linked", commitID }, signal)
    await mkdir(join(path, "build"))
    await writeFile(join(path, "build", "cache"), "ignored")
    await assert.rejects(inspect(), /untracked or ignored/)
    await rm(join(path, "build"), { recursive: true })
    const moved = await actions.move(root, (await inspect()).token, signal)
    assert.ok(chats.every(c => c.location.directory === root))
    await jj(["workspace", "rename", "replacement"], path)
    await assert.rejects(actions.remove(root, moved.token, signal), /changed/)
    await access(join(path, "tracked.txt"))
  }))
