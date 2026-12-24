// A dedicated T3 terminal carries base64 JSON lines. No shell parsing of requests.
import { realpath } from "node:fs/promises";
import { hostname } from "node:os";
import { createInterface } from "node:readline";
import { runJJ } from "../../features/jj/command.ts";
import { nativeOperations } from "./native.ts";

function send(value: unknown) {
  process.stdout.write("JELLO:" + Buffer.from(JSON.stringify(value)).toString("base64") + "\n");
}
function message(error: unknown) {
  return error instanceof Error ? error.message : "Jello read failed";
}

async function start() {
  const cwd = process.env.JELLO_CWD;
  if (!cwd) throw Error("Missing checkout path from T3.");
  const { stdout } = await runJJ(["root", "--ignore-working-copy"], {
    cwd,
    timeout: 10000,
    maxBuffer: 65536,
  });
  const root = await realpath(stdout.replace(/\r?\n$/, ""));
  const run = nativeOperations(root);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  const lines = createInterface({ input: process.stdin, terminal: false });
  const host = hostname();
  const idle = setTimeout(() => process.exit(0), 360_000);
  lines.on("close", () => process.exit(0));
  lines.on("line", async (line) => {
    let id = 0;
    try {
      if (line.length > 65536) throw Error("Request too large");
      const request = JSON.parse(Buffer.from(line, "base64").toString());
      if (!Number.isSafeInteger(request.id) || request.id < 1) throw Error("Invalid request");
      id = request.id;
      idle.refresh();
      const data = await run(request.name, request.input, new AbortController().signal);
      send({ id, result: { root, host, data } });
    } catch (error) {
      send({ id, error: message(error) });
    }
  });
  send({ id: 0, ready: true });
}
start().catch((error) => {
  send({ id: 0, error: message(error) });
  process.exitCode = 1;
});
