import { chromium } from "playwright-core";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const cwd = await mkdtemp(join(tmpdir(), "jello-native-"));
const jj = (...args) => execFileSync("jj", args, { cwd, stdio: "pipe", encoding: "utf8" });
let browser, worker;
try {
  jj("git", "init", ".");
  jj("config", "set", "--repo", "user.name", "Example Author");
  jj("config", "set", "--repo", "user.email", "sample@example.com");
  await writeFile(join(cwd, "hello.ts"), "export const sample = 1\n");
  jj("describe", "-m", "Add sample data");
  jj("bookmark", "set", "demo");
  jj("new", "-m", "Render the revision graph");
  await writeFile(join(cwd, "hello.ts"), "export const sample = 2\n");
  await writeFile(join(cwd, "index.ts"), "import { sample } from './hello'\n");
  worker = spawn("bun", ["src/hosts/web/worker.ts"], { env: { ...process.env, JELLO_CWD: cwd } });
  worker.stderr.pipe(process.stderr);
  const pending = new Map();
  let seq = 0;
  createInterface({ input: worker.stdout }).on("line", (line) => {
    const { id, error, result } = JSON.parse(Buffer.from(line.slice(6), "base64"));
    const job = pending.get(id);
    if (job) {
      pending.delete(id);
      if (error) job.reject(Error(error));
      else job.resolve(result);
    } else if (error) console.error(error);
  });
  browser = await chromium.launch(
    process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "chrome" },
  );
  const p = await browser.newPage({ viewport: { width: 560, height: 800 } });
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  await p.exposeFunction(
    "call",
    (name, input) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        worker.stdin.write(
          Buffer.from(JSON.stringify({ id, name, input })).toString("base64") + "\n",
        );
      }),
  );
  p.setDefaultTimeout(4000);
  await p.route("http://localhost/**", (r) =>
    r.request().url().endsWith(".js")
      ? r.fulfill({ path: "dist/native/jello.js", contentType: "text/javascript" })
      : r.fulfill({
          contentType: "text/html",
          body: '<body style="margin:0;height:100vh"><div id="host"></div><script type=module>import {mount} from "/jello.js"; mount(document.querySelector("#host"),(n,i)=>window.call(n,i))</script>',
        }),
  );
  await p.goto("http://localhost/");
  const key = (k) => p.keyboard.press(k);
  const wait = (s) => p.getByText(s, { exact: true }).first().waitFor();
  const patch = async (s) => {
    await p.locator(".preview").getByText(s).first().waitFor();
  };
  await patch("hello.ts");
  if (process.env.CAPTURE) await p.screenshot({ path: "/tmp/jello-compact.png" });
  await key("l");
  await wait("Changed files");
  await key("j");
  await key("h");
  await key("Space");
  await key("j");
  await p
    .locator(".summary")
    .getByText(/Compare/)
    .first()
    .waitFor();
  await key("Escape");
  await key("Shift+L");
  await wait("Revset");
  await p.getByPlaceholder(/Default log/).fill("@");
  await key("Enter");
  await patch("hello.ts");
  assert.equal(await p.locator(".row").count(), 1);
  await key("Escape");
  await p.locator(".row").nth(2).waitFor();
  await key("@");
  await patch("index.ts");
  await key("?");
  await wait("JJ Log · Actions");
  await key("Escape");
  await p.setViewportSize({ width: 1110, height: 680 });
  await key("d");
  await wait("JJ Diff");
  await patch("hello.ts");
  await key("Escape");
  await patch("hello.ts");
  if (process.env.CAPTURE) await p.screenshot({ path: "/tmp/jello-wide.png" });
  await key("Enter");
  await p.getByRole("textbox", { name: "Describe" }).fill("Edited via Jello");
  await key("Enter");
  await wait("Edited via Jello");
  assert.equal(jj("log", "-r", "@", "--no-graph", "-T", "description").trim(), "Edited via Jello");
  await key("n");
  await p.getByRole("button", { name: "New change", exact: true }).click();
  await wait("No description");
  assert.deepEqual(errors, []);
  console.log("Native smoke passed");
} finally {
  worker?.kill();
  await browser?.close();
  await rm(cwd, { force: true, recursive: true });
}
