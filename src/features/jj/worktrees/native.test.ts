import { strict as assert } from "node:assert"
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { access, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { promisify } from "node:util"

const execute = promisify(execFile)

// Explicit opt-in: this launches an isolated OpenCode server, never using the
// user's service, database, plugins or credentials. No model/provider is invoked.
test("native OpenCode create/refresh/remove uses Jello's JJ strategy", {
  skip: process.env.JELLO_TEST_OPENCODE !== "1", timeout: 90_000,
}, async () => {
  const parent = join(tmpdir(), "opencode")
  await mkdir(parent, { recursive: true })
  const base = await realpath(await mkdtemp(join(parent, "jello-native-worktrees-")))
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith("OPENCODE_")) delete env[key]
  for (const [key, path] of Object.entries({ XDG_CONFIG_HOME: "config", XDG_DATA_HOME: "data", XDG_STATE_HOME: "state", XDG_CACHE_HOME: "cache" })) {
    env[key] = join(base, path)
    await mkdir(env[key]!, { recursive: true })
  }
  const root = join(base, "main")
  const plugin = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..")
  // Keep one server alive so the worktree registry stays cached across requests.
  env.OPENCODE_SERVER_PASSWORD = randomUUID()
  let server: ReturnType<typeof spawn> | undefined
  let url: string
  const api = async (method: string, path: string, data?: unknown, cwd = root) => {
    const target = new URL(path, url)
    target.searchParams.set("location[directory]", cwd)
    const response = await fetch(target, {
      method, body: JSON.stringify(data), signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`opencode:${env.OPENCODE_SERVER_PASSWORD}`)}` },
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  try {
    await execute("jj", ["git", "init", root], { env })
    await execute("jj", ["config", "set", "--repo", "user.name", "Jello Test"], { cwd: root, env })
    await execute("jj", ["config", "set", "--repo", "user.email", "test@example.invalid"], { cwd: root, env })
    await mkdir(join(env.XDG_CONFIG_HOME!, "opencode"))
    await writeFile(join(env.XDG_CONFIG_HOME!, "opencode", "opencode.json"), JSON.stringify({ plugins: [plugin] }))
    await writeFile(join(root, "example.txt"), "base\n")
    await writeFile(join(root, ".gitignore"), "build/\n.jello.json\n")
    await execute("jj", ["commit", "-m", "base"], { cwd: root, env })
    await execute("jj", ["bookmark", "set", "main", "-r", "@-"], { cwd: root, env })
    await writeFile(join(root, "example.txt"), "detached HEAD\n")
    await execute("jj", ["commit", "-m", "feature"], { cwd: root, env })
    await writeFile(join(root, "example.txt"), "working copy contents\n")
    server = spawn("opencode", ["serve", "--stdio", "--port", "0"], { cwd: root, env, stdio: ["pipe", "pipe", "inherit"] })
    const lines = createInterface({ input: server.stdout! })
    const [ready] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) })
    url = JSON.parse(ready).url
    const location = await api("get", "/api/location")
    const projectID = location.project.id
    const created = await api("post", "/api/worktree", { projectID, directory: join(base, "worktrees"), name: "native-jj" })
    await access(join(created.directory, ".jj"))
    assert.equal(await readFile(join(created.directory, "example.txt"), "utf8"), "base\n")
    assert.equal(await readFile(join(root, "example.txt"), "utf8"), "working copy contents\n")
    const discovered = await api("get", "/api/location", undefined, created.directory)
    assert.equal(discovered.project.id, projectID)
    assert.equal(discovered.project.canonical, root)
    await api("post", "/api/worktree/refresh", { projectID })
    const inventory = await api("get", `/api/worktree?projectID=${projectID}`) as Array<{ directory: string; strategy?: string }>
    assert.equal(inventory.find((entry) => entry.directory === created.directory)?.strategy, "jello.jj")
    // A real Jello JJ operation must work, not just Git repository discovery.
    await api("get", "/api/plugin", undefined, created.directory)
    const status = await api("post", "/api/rpc/jello.jj.status/status", { input: { directory: created.directory } }, created.directory)
    assert.match(status.output.text, /Working copy/)
    const session = await api("post", "/api/session", { title: "Session on a worktree", location: { directory: created.directory } })
    const positions = await api("post", "/api/rpc/jello.jj.status/worktreeSessions", { input: { directory: root } })
    assert.equal(positions.output.worktreeSessions.find((entry: { sessionID: string }) => entry.sessionID === session.data.id)?.title, "Session on a worktree")
    // The Desktop palette command uses the same endpoint as the location menu.
    assert.equal(discovered.directory, created.directory)
    await api("post", `/api/session/${session.data.id}/move`, { directory: discovered.project.canonical }, created.directory)
    assert.equal((await api("get", `/api/session/${session.data.id}`)).data.location.directory, root)
    assert.equal(await readFile(join(created.directory, "example.txt"), "utf8"), "base\n")
    await api("delete", `/api/session/${session.data.id}`)
    await mkdir(join(created.directory, "build"))
    await writeFile(join(created.directory, "build", "cache"), "do not silently delete\n")
    await assert.rejects(api("delete", "/api/worktree", { projectID, directory: created.directory, force: false }), /"forceRequired":true/)
    await access(join(created.directory, "build", "cache"))
    await rm(join(created.directory, "build"), { recursive: true })
    await api("delete", "/api/worktree", { projectID, directory: created.directory, force: false })
    await assert.rejects(access(created.directory))
    const { stdout } = await execute("jj", ["workspace", "list", "--ignore-working-copy", "-T", 'name ++ "\\n"'], { cwd: root, env })
    assert.equal(stdout.trim(), "default")
    const rpc = async (method: string, input: object = {}) =>
      (await api("post", `/api/rpc/jello.jj.status/${method}`, { input: { directory: root, ...input } })).output
    const revision = (await rpc("log", { limit: 1, revset: "@-" })).commits[0]
    assert.equal(revision.description.trim(), "feature")
    // New Session's "n" uses the selected parent in the existing checkout,
    // with no session ID or worktree creation.
    await rpc("newChange", { commitID: revision.commitID })
    const working = (await rpc("log", { limit: 1, revset: "@" })).commits[0]
    assert.deepEqual(working.parents, [revision.commitID])
    assert.equal(working.empty, true)
    assert.equal(working.current, true)
    // JJ only populates working_copies in multi-workspace repositories.
    const afterNew = await execute("jj", ["workspace", "list", "--ignore-working-copy", "-T", 'name ++ "\\n"'], { cwd: root, env })
    assert.equal(afterNew.stdout, stdout)
    const draft = await rpc("workspaceCreate", { commitID: revision.commitID })
    const listed = await api("get", `/api/worktree?projectID=${projectID}`)
    assert.equal(listed.find((w: { directory: string }) => w.directory === draft.directory)?.strategy, "jello.jj")
    // Start from the linked checkout's own log, as in a routed session.
    await writeFile(join(draft.directory, "example.txt"), "snapshotted workspace edit\n")
    const open = (await api("post", "/api/session", { title: "Open", location: draft })).data.id
    // A new location can answer HTTP before its plugins have activated.
    for (let i = 0; i < 30; i++) {
      const plugins = await api("get", "/api/plugin", undefined, draft.directory)
      if (plugins.data.length) break
      await delay(100)
    }
    const linked = (await api("post", "/api/rpc/jello.jj.status/log",
      { input: { directory: draft.directory, limit: 1, revset: "@" } }, draft.directory)).output
    assert.equal(linked.canonical, root)
    const copy = linked.commits[0]
    assert.equal(copy.current, true)
    assert.equal(copy.empty, false)
    assert.deepEqual(copy.workspaceRoots, [draft.directory])
    assert.deepEqual(copy.parents, [revision.commitID])
    const target = { name: copy.workspaceNames[0], root: draft.directory, commitID: copy.commitID }
    assert.deepEqual(await rpc("workspaceOpen", target), draft)
    await assert.rejects(rpc("workspaceOpen", { ...target, root }), /Workspace changed/)
    await assert.rejects(rpc("workspaceOpen", { ...target, commitID: revision.commitID }), /Workspace changed/)
    const archived = (await api("post", "/api/session", { title: "Archived", location: draft })).data.id
    await api("patch", `/api/session/${archived}`, { archived: true })
    const child = (await api("post", "/api/session", { title: "Child", parentID: open, location: draft })).data.id
    await writeFile(join(root, ".jello.json"), JSON.stringify({ workspace: { teardown: "echo hook-failed >&2; exit 1" } }))
    const failed = await rpc("workspaceInspect", target)
    await assert.rejects(rpc("workspaceTeardown", { token: failed.token }), /hook-failed/)
    const teardown = `mkdir -p "$JELLO_MAIN_ROOT/build" && pwd > "$JELLO_MAIN_ROOT/build/teardown"`
    await writeFile(join(root, ".jello.json"), JSON.stringify({ workspace: { teardown } }))
    const review = await rpc("workspaceInspect", target)
    assert.equal(review.teardown, teardown)
    assert.equal(review.main, root)
    assert.equal(review.chats.length, 3)
    assert.ok(review.chats.some((c: { id: string; archived: boolean }) => c.id === archived && c.archived))
    const checkActivity = async () => {
      const perSession = [archived, open, child].flatMap(id => [`session/${id}/inbox`,
        `experimental/job?sessionID=${id}&status=running&descendants=true`, `experimental/session/${id}/terminal`])
      for (const endpoint of ["session/active", "shell", "pty", ...perSession]) {
        const response = await api("get", `/api/${endpoint}`, undefined, draft.directory)
        if (endpoint === "session/active") assert.deepEqual(response.data, {})
        else assert.deepEqual(response.data, [])
      }
    }
    await checkActivity()
    const moveTicket = await rpc("workspaceTeardown", { token: review.token })
    assert.equal((await readFile(join(root, "build/teardown"), "utf8")).trim(), draft.directory)
    const moved = await rpc("workspaceMove", moveTicket)
    await checkActivity()
    for (const id of [archived, open, child]) {
      const chat = (await api("get", `/api/session/${id}`)).data
      assert.equal(chat.location.directory, root)
      assert.equal(!!chat.time.archived, id === archived)
    }
    await rpc("workspaceRemove", moved)
    await assert.rejects(access(draft.directory))
    const notices = await api("get", `/api/session/${open}/message?type=location-switched`)
    assert.equal(notices.data.length, 1)
    assert.equal(notices.data[0].type, "location-switched")
    assert.equal(notices.data[0].location.directory, root)
    const restored = await rpc("log", { limit: 2, revset: `@ | (present(commit_id(${copy.commitID})) & ::visible_heads())` })
    assert.equal(restored.commits.find((c: { current: boolean }) => c.current).commitID, working.commitID)
    assert.ok(restored.commits.some((c: { commitID: string }) => c.commitID === copy.commitID))
    assert.ok(!(await api("get", `/api/worktree?projectID=${projectID}`)).some((w: { directory: string }) => w.directory === draft.directory))
    for (const strategy of ["git", "jello.jj"]) {
      const marker = join(root, ".jj")
      const saved = join(base, "saved-jj")
      if (strategy === "git") await rename(marker, saved)
      else await rename(saved, marker)
      await delay(500) // Allow native filesystem events to reach the running plugin.
      const switched = await api("post", "/api/worktree", { projectID, name: `switch-${strategy}` })
      const rows = await api("get", `/api/worktree?projectID=${projectID}`) as Array<{ directory: string; strategy?: string }>
      assert.equal(rows.find((entry) => entry.directory === switched.directory)?.strategy, strategy)
      await api("delete", "/api/worktree", { projectID, directory: switched.directory, force: false })
    }
    // Document the host limitation rather than assuming that saved inventory
    // teaches native discovery how to associate a non-colocated JJ workspace.
    await writeFile(join(env.XDG_CONFIG_HOME!, "opencode", "opencode.json"), JSON.stringify({ plugins: [{ package: plugin, options: { jjWorktrees: { colocate: false } } }] }))
    await api("delete", "/api/debug/location")
    const noncolocated = await api("post", "/api/worktree", { projectID, directory: join(base, "worktrees"), name: "noncolocated-jj" })
    await assert.rejects(access(join(noncolocated.directory, ".git")))
    const noncolocatedLocation = await api("get", "/api/location", undefined, noncolocated.directory)
    assert.notEqual(noncolocatedLocation.project.id, projectID)
    await api("delete", "/api/worktree", { projectID, directory: noncolocated.directory, force: true })
    await assert.rejects(access(noncolocated.directory))
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close")
      server.stdin?.end()
      await closed
    }
    await rm(base, { recursive: true, force: true })
  }
})
