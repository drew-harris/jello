import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer, connect } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium } from "playwright-core"

const cwd = await mkdtemp(join(tmpdir(), "jello-smoke-"))
const jj = (...args) => execFileSync("jj", ["--config", 'user.name="Smoke"',
  "--config", 'user.email="smoke@example.org"', ...args], { cwd, stdio: "pipe" })
let browser, server, forward
try {
  jj("git", "init", ".")
  await writeFile(join(cwd, "note"), "first line\n")
  jj("describe", "-m", "First change")
  jj("new", "-m", "Second change")
  await appendFile(join(cwd, "note"), "second line\n")
  server = spawn("bun", [resolve("src/hosts/web/serve.ts")], { cwd, env: { ...process.env, JELLO_PORT: "0" } })
  server.stderr.pipe(process.stderr)
  let output = ""
  for await (const chunk of server.stdout) {
    output += chunk
    if (output.includes("#") && output.endsWith("\n")) break
  }
  const url = new URL(output.trim().split("\n").at(-1))
  const target = Number(url.port)
  forward = createServer(socket => {
    const upstream = connect(target, "127.0.0.1")
    socket.pipe(upstream).pipe(socket)
    socket.on("error", () => upstream.destroy())
    upstream.on("error", () => socket.destroy())
  })
  forward.listen(0, "127.0.0.1")
  await once(forward, "listening")
  url.port = String(forward.address().port)
  browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" })
  const page = await browser.newPage({ viewport: { width: 960, height: 580 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  let previews = 0
  page.on("request", r => { if (r.url().endsWith("/preview")) previews++ })
  const wait = text => page.locator(".preview").getByText(text).first().waitFor()
  const start = Date.now()
  await page.goto(url.href)
  await wait("+second line")
  assert.equal(new URL(page.url()).hash, "")
  console.log("First patch in %d ms", Date.now() - start)
  await page.keyboard.press("Space")
  await page.keyboard.press("j")
  await wait("-second line")
  await page.keyboard.press("Escape")
  await wait("+first line")
  const before = previews
  await page.keyboard.press("k")
  await wait("+second line")
  assert.equal(previews, before)
  await page.getByText("Revision files").click()
  await wait("note")
  await page.getByText("Status", { exact: true }).click()
  await wait("note")
  await page.getByText("Patch", { exact: true }).click()
  await page.getByLabel("Search").fill("First")
  await wait("+first line")
  await page.getByLabel("Search").fill("")
  await page.getByLabel("Revset", { exact: true }).fill("@")
  await page.getByText("Apply").click()
  await wait("+second line")
  assert.equal(await page.locator(".row").count(), 1)
  await appendFile(join(cwd, "note"), "external edit\n")
  await page.getByText("Refresh").click()
  await wait("+external edit")
  await page.setViewportSize({ width: 360, height: 660 })
  await page.reload()
  await wait("+external edit")
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log("Forwarded browser smoke passed")
} finally {
  await browser?.close()
  forward?.close()
  if (server && server.exitCode === null && server.kill()) await once(server, "exit")
  await rm(cwd, { recursive: true, force: true })
}
