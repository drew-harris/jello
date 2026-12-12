import { render } from "solid-js/web"
import type { MountedSession } from "@opencode/plugin/gui"
import { artifactBlocks } from "../../src/features/artifacts/gui"
import { sourceCSS } from "../../src/features/artifacts/source"
import { RangePicker } from "../../src/features/jj/stack/picker"
import { StackPanel } from "../../src/features/jj/stack/gui"
import { preview, type Stack, type StackWrite } from "../../src/features/jj/stack/model"
import { registerDiffThemes } from "../../src/features/jj/diff/theme"
import { diffTabID } from "../../src/features/jj/diff/tab"
import { visits } from "./sdk"
import "../../src/features/artifacts/style.css"
import "../../src/features/jj/stack/style.css"
import "../../src/features/intelligence/style.css"

const calls: string[] = []
const path = "src/demo.ts"
const directory = "/repo"
const changes = ["z", "y", "x", "w"].map((prefix, index) => ({
  changeID: prefix.repeat(32), commitID: String(index).repeat(40), current: index === 0,
  description: `Review ${prefix}`, bookmarks: index === 1 ? ["topic"] : [], added: 1, removed: 0,
  immutable: false, empty: index === 0, conflict: false, conflicting: [], divergent: false, changeIDPrefix: prefix,
  parents: [String(index + 1).repeat(40)], author: "Demo", timestamp: "",
}))
let stack: Stack = { changes, base: "4".repeat(40), branch: "main", protectedNames: ["main"] }
const test = { calls, visits, offline: false }
const session = {
  id: "ses_current", key: "mock", directory,
  server: {
    id: "mock", data: { session: { get: () => undefined } },
    client: {
      session: { get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID, projectID: "sandbox", title: "Verified session", location: { directory }, time: { updated: 1 },
      }) },
      rpc: () => ({
        stack: async () => structuredClone(stack),
        stackWrite: async (op: StackWrite) => {
          calls.push(op.action)
          await new Promise(resolve => setTimeout(resolve, 250))
          if (test.offline) throw new Error("Offline")
          stack = preview(stack, op)
          return { saved: true }
        },
        quote: async ({ start, end }: { start: number; end: number }) => {
          calls.push(`quote:${start}`)
          return { start, end, text: Array.from({ length: end - start + 1 }, (_, i) => `const item${start + i} = ${start + i}`).join("\n") }
        },
        diff: async () => ({ head: changes[0].changeID, commitID: changes[0].commitID,
          patch: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -32,1 +32,1 @@\n-const item32 = 30\n+const item32 = 32\n` }),
        hover: async () => ({ text: "const item32: 32" }),
        lookup: async () => ({ locations: [{ path: "/repo/src/demo.ts", line: 0, character: 6, endLine: 0, endCharacter: 12 }], truncated: false }),
        document: async () => ({ path: "/repo/src/demo.ts", text: "const item32 = 32", queryable: true }),
        events: { on: () => () => {} },
      }),
    },
  },
} as unknown as MountedSession

registerDiffThemes()
Object.assign(window, { cardsTest: test })
const block = (language: string, payload: object) => artifactBlocks.render({ language, code: JSON.stringify(payload), session })
render(() => <main>
  <style>{sourceCSS}</style>
  {location.search === "?stack" && <div style={{ height: "460px" }}><StackPanel session={session} focus={1} /></div>}
  <RangePicker session={session} tabID={diffTabID({ directory, changeID: changes[0].changeID })} />
  {block("jello-quote", { path, startLine: 31, endLine: 34, highlight: [32, "33-33"] })}
  {block("jello-diff", { path, scope: "change", head: changes[0].changeID, highlight: 32 })}
  {block("jello-stack", { title: "Flow", frames: [{ symbol: "run", path, line: 48 }, { symbol: "load", depth: 1 }] })}
  {block("jello-session", { sessionId: "ses_fixture" })}
</main>, document.getElementById("app")!)
