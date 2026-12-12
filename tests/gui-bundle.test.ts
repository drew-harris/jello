import { strict as assert } from "node:assert"
import { test } from "node:test"
import { runInNewContext } from "node:vm"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { build } from "esbuild"
import { gui } from "../scripts/build"

test("Desktop package routes reads per server, coalesces refreshes and sends /side only to the child", async () => {
  const root = await mkdtemp(join(tmpdir(), "jello-plugin-"))
  try {
    const pkg = JSON.parse(await readFile("package.json", "utf8"))
    const manifest = join(root, pkg.exports["./gui-experimental"])
    await build(gui(dirname(manifest)))
    const toml = await readFile(manifest, "utf8")
    assert.match(toml, /capabilities = \["server-write"\]/)
    const entry = toml.match(/^entry = "(.*)"$/m)![1]
    const code = await readFile(join(dirname(manifest), entry), "utf8")
    assert.ok(Buffer.byteLength(code) < 2 * 1024 * 1024)

    const module = { exports: (ctx: unknown) => {} }
    const tasks: (() => Promise<void>)[] = []
    const signal = { Version: () => 0, Connect() {}, Fire() {} }
    const s = { id: "ses_parent", serverId: "remote", directory: "/work" }
    type Options = Record<string, any>
    const view = { Memo: (_: string, _v: string, f: () => unknown) => f() }
    const panels = new Map<string, Options>()
    const dialogs = new Map<string, Options>()
    let dialog = ""
    let cards!: Options
    const source = `const label = "😺"; café()`
    const queries: Options[] = []
    const controls: Options[] = []
    const node = (props: Options, children: unknown[] = []) => {
      controls.push(props)
      return children
    }
    const ui = { row: node, frame: node, col: node, button: node, box: node, field: node, segmented: node, diffView: node,
      canvas: node, text: String, icon: String, rich: (parts: Options[], props: Options) => {
        controls.push({ ...props, parts })
        return parts.map(p => p.text).join("")
      }, virtualList: (props: Options) =>
        Array.from({ length: props.count }, (_, i) => props.renderRow(i)) }
    runInNewContext(code, {
      module, task: { signal: new AbortController().signal, defer: (f: () => Promise<void>) => tasks.push(f), delay() {} },
      require(id: string) {
        if (id === "@opencode/plugin") return { defineWindow: (fn: unknown) => fn }
        if (id === "@rune/ui") return ui
        throw new Error(`Unexpected native dependency: ${id}`)
      },
    })
    let render!: () => string
    let fork!: (input: string) => Promise<void>
    const calls: string[] = []
    const prompts: string[] = []
    const origin = { id: s.id, location: { directory: s.directory }, projectID: "p", time: {} }
    const child = { ...origin, id: "ses_child", fork: { sessionID: origin.id } }
    const store = (_name: string, value: unknown) => ({ Changed: signal, Get: () => value, Version: () => 1,
      Set: (...args: unknown[]) => { value = args.at(-1) } })
    const revision = { current: true, depth: 0, changeID: "k", changeID8: "kkkkkkkk", fullChangeID: "k".repeat(32),
      commitID: "a".repeat(40), description: "First revision", bookmarks: ["main"], timestamp: new Date().toISOString() }
    let tab = ""
    let path = "src/main.ts"
    const doc = { Files: () => ["src/main.ts", "test/main.ts"].map(path => ({ path, status: "modified" })),
      Active: () => path, Focus: (p: string) => { path = p }, Version: () => 1, Totals: () => ({ added: 3, removed: 1 }) }
    const errors: string[] = []
    module.exports({
      services: {
        Store: { Value: store, SessionValue: store },
        App: { VisibilityChanged: signal }, Sessions: { Routed: () => s, Get: () => s, SetOwner() {} },
        Theme: { IsDark: () => true }, Diff: { FromPatch: () => doc },
        Dialog: { Open: (id: string) => { dialog = id }, IsOpen: (id: string) => id === dialog },
        Workspace: { Relative: (file: string) => file.replace(/^\/work\//, "") },
        Layout: { Focus() {}, RegionFocused: () => true, OpenPanel: (_id: string, p: Options) => { tab = p.instance } },
        Server: {
          Connected: signal, OnEvent: () => signal,
          async RpcAsync(id: string, method: string, input: Record<string, string>, options: { server: string; directory: string }) {
            assert.equal(options.directory, "/work")
            if (method === "link") {
              assert.equal(input.child, child.id)
              assert.equal(input.boundary, "msg_inherited")
              return { ok: true, json: { output: input } }
            }
            if (method === "quote") {
              assert.equal(input.sessionID, s.id)
              return { ok: true, json: { output: { start: 2, end: 2, text: source } } }
            }
            assert.equal(input.directory, "/work")
            if (method === "lookup" || method === "hover") queries.push(input)
            calls.push([options.server, id, method].join("/"))
            const output = {
              overview: { text: "Working copy", revisions: [revision, { ...revision, current: false, depth: 1, immutable: true }],
                lines: { modified: 7, added: 3, deleted: 0 } },
              tree: { commits: [{ ...revision, changeID: revision.fullChangeID, changeIDPrefix: "k", parents: [], author: "Drew" }] },
              worktreeSessions: { worktreeSessions: [] },
              revisionFiles: [{ path: "src/main.ts", status: "added" }],
              diff: { revision, patch: "patch", workingCopySource: true },
              document: { queryable: true, text: `// demo\n${source}` },
              hover: { text: "function café(): void" },
              lookup: { locations: [{ path: "/work/src/definition.ts", line: 0, character: 0 }] },
            }[method]
            assert.ok(output, method)
            return { ok: true, json: { output } }
          },
          async RequestAsync(method: string, path: string, body: { text?: string }, options: { server: string }) {
            assert.equal(options.server, "remote")
            if (path.endsWith("/prompt")) prompts.push(path + ":" + body.text)
            if (path.includes("/message?")) return { ok: true, json: { data: [{ id: "msg_inherited" }], cursor: {} } }
            return { ok: true, json: { data: path.endsWith(origin.id) ? origin : child } }
          },
        },
        Toast: { Show: () => ({ Dismiss() {} }), Error: (_: string, error: string) => errors.push(error) },
        System: { RandomId: () => "question" }, Tabs: { Open() {} },
      },
      AddCommand(spec: { id: string; run: typeof fork }) { if (spec.id === "side.new") fork = spec.run },
      AddSlot(spec: { at: string; render: (view: object) => unknown }) {
        if (spec.at === "window.bottom") render = () => JSON.stringify(spec.render(view))
      },
      CreateSignal: () => signal, CreateEditor: () => ({ Changed: signal, KeyPressed: signal, Version: () => 0, Text: () => "" }),
      AddPanel: (spec: Options) => panels.set(spec.id, spec), AddDialog: (spec: Options) => dialogs.set(spec.id, spec),
      AddPopover() {}, AddSettingsPage() {}, AddComposerPill() {}, AddCodeBlock(spec: Options) { cards = spec }, AddTheme() {},
    })
    assert.match(render(), /Loading jj status/)
    render()
    assert.equal(tasks.length, 1)
    await tasks.shift()!()
    assert.match(render(), /Current.*First revision.*chevron-left.*Parent.*lock.*~7.*\+3/)
    assert.doesNotMatch(render(), /−0/)
    s.serverId = "other"
    assert.doesNotMatch(render(), /~7/)
    await tasks.shift()!()
    assert.deepEqual(calls, ["remote/jello.jj.status/overview", "other/jello.jj.status/overview"])
    s.serverId = "remote"
    await fork("test question")
    assert.deepEqual(errors, [])
    assert.deepEqual(prompts, ["/api/session/ses_child/prompt:test question"])

    const panel = (id: string) => {
      controls.length = 0
      return JSON.stringify(panels.get(id)!.render(view, { sessionId: s.id, active: true, width: 720, height: 550, instance: tab }))
    }
    const drain = async () => { while (tasks.length) await tasks.shift()!() }
    panel("jj")
    await drain()
    assert.match(panel("jj"), /Revision history.*main.*Drew.*First revision/)
    controls.find(c => c.key === "jello-history")!.onKey({ keyName: "l" })
    panel("jj")
    await drain()
    assert.match(panel("jj"), /1 changed file.*file-document.*src\/main.ts/)
    controls.find(c => c.help === "Open diff · src/main.ts")!.onPress()
    assert.match(tab, /^jj-diff\/change\//)
    panel("jj-diff")
    await drain()
    assert.match(panel("jj-diff"), /@ working copy.*src.*main.ts.*test.*main.ts/)
    assert.equal(controls.find(c => c.diff)!.file, "src/main.ts")
    controls.find(c => c.help === "test/main.ts")!.onPress({})
    panel("jj-diff")
    assert.equal(controls.find(c => c.diff)!.file, "test/main.ts")
    for (const keyName of ["c", "t", "f"]) {
      controls.find(c => c.key === "jello-review")!.onKey({ keyName })
      panel("jj-diff")
    }
    assert.equal(controls.find(c => c.diff)!.mode, "split")
    assert.equal(controls.find(c => c.diff)!.file, undefined)
    assert.equal(controls.some(c => c.placeholder === "Filter files"), false)
    assert.equal(calls.filter(c => c.endsWith("/diff")).length, 1)

    const quote = () => {
      controls.length = 0
      return JSON.stringify(cards.render(view, { language: "jello-quote",
        code: JSON.stringify({ path: "src/main.ts", line: 2, highlight: [2] }) }))
    }
    const clickSymbol = () => {
      const line = controls.find(c => c.parts?.some((p: Options) => p.text === "café"))!
      const { href } = line.parts.find((p: Options) => p.text === "café")
      line.onLink({ href })
    }
    assert.match(quote(), /Loading source/)
    await drain()
    assert.match(quote(), /café/)
    assert.equal(queries.length, 0)
    clickSymbol()
    assert.match(quote(), /Looking up symbol/)
    await drain()
    assert.match(quote(), /function café/)
    assert.equal(queries[0].line, 1)
    assert.equal(queries[0].character, source.indexOf("café"))
    assert.equal(queries[0].expectedLine, source)
    controls.find(c => c.label === "Peek source")!.onPress()
    const peek = () => {
      controls.length = 0
      return JSON.stringify(dialogs.get(dialog)!.render(view))
    }
    peek()
    await drain()
    assert.match(peek(), /Select a symbol to query/)
    clickSymbol()
    peek()
    await controls.find(c => c.text === "Definition")!.onPress()
    assert.equal(queries[1].kind, "definition")
    assert.match(peek(), /Definition: café.*src\/definition.ts:1/)
    await drain()
    peek()
    controls.find(c => c.label === "Back (Alt+Left)")!.onPress()
    assert.match(peek(), /src\/main.ts:2/)
    controls.find(c => c.label === "Forward (Alt+Right)")!.onPress()
    assert.match(peek(), /src\/definition.ts:1/)
    assert.equal(calls.filter(c => c.endsWith("/document")).length, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
