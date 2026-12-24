import { createServer, type IncomingMessage } from "node:http"
import { randomBytes } from "node:crypto"
import { hostname } from "node:os"
import { readFile, readdir, realpath } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { runJJ } from "../../features/jj/command.ts"
import { operations } from "./operations.ts"

async function requestData(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    if ((length += chunk.length) > 8192) throw Error("Request too large")
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString())
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Expected an object")
  return data as Record<string, unknown>
}

async function assets(dir = fileURLToPath(new URL("../../../dist/web/", import.meta.url))) {
  const files = new Map<string, { type: string; body: Buffer }>()
  for (const name of ["index.html", ...(await readdir(dir + "assets")).map(f => "assets/" + f)]) {
    const type = name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "text/html"
    files.set(name === "index.html" ? "/" : "/" + name, { type, body: await readFile(dir + name) })
  }
  return files
}

export async function launch(cwd: string, port = 0, assetDirectory?: string) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error("Invalid port")
  const result = await runJJ(["root", "--ignore-working-copy"], { cwd, timeout: 10000, maxBuffer: 65536 })
  const root = await realpath(result.stdout.replace(/\r?\n$/, ""))
  const files = await assets(assetDirectory).catch(() => { throw Error("Build Jello first with bun run build:web") })
  const run = operations(root)
  const host = hostname()
  const token = randomBytes(24).toString("hex")
  const server = createServer(async (req, res) => {
    const path = req.url ?? ""
    const authority = req.headers.host ?? ""
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("Referrer-Policy", "no-referrer")
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    res.setHeader("X-Content-Type-Options", "nosniff")
    const send = (code: number, value: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" })
      res.end(JSON.stringify(value))
    }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(authority)) return send(403, "Invalid host")
    const file = files.get(path)
    if (req.method === "GET" && file) {
      res.writeHead(200, { "Content-Type": file.type })
      return res.end(file.body)
    }
    if (req.method !== "POST" || !path.startsWith("/api/")) return send(404, "Not found")
    if (req.headers.origin !== "http://" + authority || req.headers.authorization !== "Bearer " + token)
      return send(403, "Open the latest Jello link from the terminal.")
    const controller = new AbortController()
    res.on("close", () => controller.abort())
    try {
      const input = await requestData(req)
      const data = await run(path, input, controller.signal)
      send(200, { root, host, data })
    } catch (e) {
      if (!res.destroyed) send(400, e instanceof Error ? e.message : "Read failed")
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw Error("No listener")
  return { server, root, url: "http://127.0.0.1:" + address.port, token }
}

if (import.meta.main) {
  try {
    const { root, url, token } = await launch(process.cwd(), Number(process.env.JELLO_PORT ?? 0))
    console.log("Jello · JJ Log · " + root + "\nOpen in Preview (keep this link private)\n" + url + "/#" + token)
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exitCode = 1
  }
}
