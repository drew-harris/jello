import { strict as assert } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { launch } from "../src/hosts/web/serve"

type Listener = Awaited<ReturnType<typeof launch>>
function post(app: Listener, path: string, body: unknown, token = app.token, origin = app.url) {
  return fetch(app.url + "/api/" + path, {
    method: "POST", headers: { authorization: "Bearer " + token, origin }, body: JSON.stringify(body),
  })
}

test("Jello pins each listener to one checkout and exposes only authenticated reads", {
  skip: spawnSync("jj", ["--version"]).status !== 0, timeout: 30000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), "jello-web-"))
  const apps: Listener[] = []
  const assets = temp + "/"
  try {
    await mkdir(join(temp, "assets"))
    await writeFile(join(temp, "index.html"), "Jello")
    await assert.rejects(launch(temp, 0, assets))
    for (const name of ["left", "right"]) {
      const cwd = join(temp, name)
      await mkdir(join(cwd, "sub"), { recursive: true })
      const jj = (...args: string[]) => execFileSync("jj", ["--config", 'user.name="Test"',
        "--config", 'user.email="test@example.org"', ...args], { cwd, stdio: "pipe" })
      jj("git", "init", ".")
      await writeFile(join(cwd, "note"), name + "\n")
      jj("describe", "-m", name)
      const app = await launch(join(cwd, "sub"), 0, assets)
      apps.push(app)
      assert.equal(app.root, await realpath(cwd))
      assert.equal(await (await fetch(app.url)).text(), "Jello")
      const result = await post(app, "log", { revset: "@", limit: 100 })
      assert.equal(result.status, 200)
      const { data } = await result.json()
      assert.equal(data.commits[0].description.trim(), name)
      const commitID = data.commits[0].commitID
      const patch = await (await post(app, "preview", { commitID })).json()
      assert.ok(patch.data.patch.includes("+" + name))
      assert.equal((await (await post(app, "files", { commitID })).json()).data[0].path, "note")
      assert.equal((await post(app, "status", {})).status, 200)
    }
    const [a, b] = apps
    assert.notEqual(a.url, b.url)
    await assert.rejects(launch(b.root, Number(new URL(a.url).port), assets), /EADDRINUSE|in use/i)
    assert.equal((await post(a, "status", {}, b.token)).status, 403)
    assert.equal((await post(a, "status", {}, a.token, "https://example.org")).status, 403)
    assert.equal((await post(a, "status", { directory: b.root })).status, 400)
    assert.equal((await post(a, "preview", { commitID: "../etc" })).status, 400)
    assert.equal((await post(a, "log", { revset: "", limit: 2001 })).status, 400)
    assert.equal((await post(a, "commit", {})).status, 400)
    assert.equal((await fetch(a.url + "/assets/%2e%2e/left/note")).status, 404)
    assert.equal((await fetch(a.url + "/api/log")).status, 404)
    const again = await launch(a.root, 0, assets)
    apps.push(again)
    assert.notEqual(again.token, a.token)
    assert.equal((await post(again, "status", {}, a.token)).status, 403)
  } finally {
    for (const { server } of apps) { server.close(); server.closeAllConnections() }
    await rm(temp, { recursive: true, force: true })
  }
})
