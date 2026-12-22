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
    const signal = { Version: () => 0, Connect: () => ({ Disconnect() {} }), Fire() {} }
    const delayed = new Map<() => Promise<void>, number>()
    const s = { id: "ses_parent", serverId: "remote", directory: "/work" }
    type Options = Record<string, any>
    let reviewVersion = ""
    const view = { reducedMotion: false, Memo: (key: string, version: string, f: () => unknown) => {
      if (key === "review") reviewVersion = version
      return f()
    } }
    const panels = new Map<string, Options>()
    const dialogs = new Map<string, Options>()
    let dialog = ""
    let focused = ""
    let pick = ""
    let choices: Options[] = []
    const copied: string[] = []
    let cards!: Options
    const source = `const label = "😺"; café()`
    const queries: Options[] = []
    const controls: Options[] = []
    let placements = 0
    const node = (props: Options, children: unknown[] = []) => {
      controls.push(props)
      return children
    }
    const ui = { row: node, frame: node, col: node, box: node, field: node, segmented: node, diffView: node,
      dragItem: node, dropZone: node,
      button: (props: Options) => {
        if (props.icon) assert.ok(props.text, "use a centered iconButton for icon-only actions")
        return node(props)
      },
      iconButton: (props: Options) => {
        assert.ok(props.icon && props.label)
        return node(props)
      },
      canvas: node, splitPane: node, text: String, icon: String, rich: (parts: Options[], props: Options) => {
        controls.push({ ...props, parts })
        return parts.map(p => p.text).join("")
      }, virtualList: (props: Options) =>
        Array.from({ length: props.count }, (_, i) => props.renderRow(i)) }
    runInNewContext(code, {
      module, task: { signal: new AbortController().signal, defer: (f: () => Promise<void>) => tasks.push(f),
        delay(seconds: number, run: () => Promise<void>) {
          if (seconds < 1) delayed.set(run, seconds)
          return run
        },
        cancel: (run: () => Promise<void>) => delayed.delete(run),
      },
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
    const mainHeader = "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n"
    const first = "@@ -1 +1 @@\n-old\n+new\n"
    const last = "@@ -34,0 +35 @@ function main()\n+extra\n\\ No newline at end of file\n"
    const reviewPatch = "diff --git a/README.md b/README.md\nold mode 100644\nnew mode 100755\n"
      + mainHeader + first + last
      + "diff --git a/test/main.ts b/test/main.ts\n--- a/test/main.ts\n+++ b/test/main.ts\n@@ -1 +0,0 @@\n-test\n"
    const doc = { Files: () => ["README.md", "src/main.ts", "test/main.ts"].map(path => ({ path, status: "modified" })),
      Active: () => path, Focus: (p: string) => { path = p }, Version: () => 1, Totals: () => ({ added: 3, removed: 1 }), Close() {} }
    const errors: string[] = []
    const commands = new Map<string, Options>()
    const logCalls: Options[] = []
    const logDocs = new Set<object>()
    const logRows = ["a", "b", "c"].map((letter, i) => ({
      ...revision, current: i === 0, commitID: letter.repeat(40), changeID: "klm"[i].repeat(32),
      changeIDPrefix: "klm"[i], description: ["First revision", "Second revision", "Third revision"][i],
      author: "Drew", parents: i === 0 ? ["b".repeat(40)] : [], immutable: i === 2,
    }))
    const patch = ["one.ts", "two.ts"].map(p => `diff --git a/${p} b/${p}\n+contents\n`).join("")
    const fromPatch = (text: string) => {
      if (text === reviewPatch) return doc
      const files = Array.from(text.matchAll(/^diff --git a\/(\S+)/gm), m => ({
        path: m[1], status: "added", added: 1, removed: 0,
      }))
      const handle = { ...doc, text, version: 1, Version() { return this.version },
        Files: () => files, Close() { assert.ok(logDocs.delete(handle)) } }
      logDocs.add(handle)
      return handle
    }
    let confirm = false, confirmations = 0
    let pause: Promise<void> | undefined
    module.exports({
      services: {
        Store: { Value: store, SessionValue: store },
        App: { VisibilityChanged: signal }, Sessions: { Routed: () => s, Get: () => s, SetOwner() {} },
        Theme: { IsDark: () => true }, Diff: { FromPatch: fromPatch },
        Dialog: { Open: (id: string) => { dialog = id }, IsOpen: (id: string) => id === dialog,
          async SelectAsync(spec: Options) { choices = spec.options; return pick },
          Close() { dialog = "" }, async ConfirmAsync() { confirmations++; return confirm } },
        Workspace: { Relative: (file: string) => file.replace(/^\/work\//, "") },
        Layout: { Focus(key: string) { focused = key }, OpenPanel: (id: string, p?: Options) => { tab = p?.instance ?? id },
          PanelSidebar: () => ({ side: "end" }), MovePanelSidebar(side: string) { assert.equal(side, "end"); placements++ } },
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
            if (method.startsWith("log")) {
              logCalls.push({ method, ...input })
              if (method === "logPreview" && pause) await pause
            }
            const output = {
              log: { commits: logRows, hasMore: false }, logPreview: { patch }, logRebase: { rebased: true },
              overview: { text: "Working copy", revisions: [revision, { ...revision, current: false, depth: 1, immutable: true }],
                lines: { modified: 7, added: 3, deleted: 0 } },
              stack: { changes: [{ ...logRows[0], bookmarks: [], added: 3, removed: 1 }],
                base: logRows[1].commitID, branch: "main", protectedNames: ["main"] },
              revisionFiles: [{ path: "src/main.ts", status: "added" }],
              diff: { revision, patch: reviewPatch, workingCopySource: true },
              diffContext: { patch: `diff --git a/${path} b/${path}\n+contents\n` },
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
        Toast: { Show: () => ({ Dismiss() {} }), Success() {}, Info() {}, Error: (_: string, error: string) => errors.push(error) },
        System: { RandomId: () => "question", CopyText: (text: string) => copied.push(text) }, Tabs: { Open() {} },
      },
      AddCommand(spec: { id: string; run: typeof fork }) {
        commands.set(spec.id, spec)
        if (spec.id === "side.new") fork = spec.run
      },
      AddSlot(spec: { at: string; render: (view: object) => unknown }) {
        if (spec.at === "window.bottom") render = () => JSON.stringify(spec.render(view))
      },
      CreateSignal: () => signal, CreateEditor: () => {
        let value = ""
        let press: ((key: string) => void) | undefined
        return { Changed: signal, KeyPressed: { Connect(handler: typeof press) {
          press = handler
          return { Disconnect() { press = undefined } }
        } }, press: (key: string) => press?.(key), Version: () => 0, Text: () => value,
          SetText(text: string) { value = text }, Focus() { focused = "editor" }, SelectAll() {} }
      },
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

    const panel = (id: string, width = 720) => {
      controls.length = 0
      return JSON.stringify(panels.get(id)!.render(view, { sessionId: s.id, active: true, width, height: 550, instance: tab }))
    }
    const drain = async () => { while (tasks.length) await tasks.shift()!() }
    assert.equal(panels.has("jj"), false)
    assert.equal(panels.get("jj-log")!.fallback, true)
    assert.doesNotMatch(toml, /name = "tree"/)
    panel("stack")
    await drain()
    assert.match(panel("stack"), /First revision/)
    controls.find(c => c.text === "JJ Log")!.onPress()
    assert.equal(tab, "jj-log")
    await drain()
    assert.match(panel("stack"), /1 changed file.*file-document.*src\/main.ts/)
    controls.find(c => c.help === "Open diff · src/main.ts")!.onPress()
    assert.match(tab, /^jj-diff\/change\//)
    panel("jj-diff")
    assert.ok(controls.some(c => c.key === "jello-review" && c.focusable), "focus target exists during the initial read")
    await drain()
    assert.equal(focused, "jello-review")
    assert.match(panel("jj-diff"), /@ working copy.*src.*main.ts.*test.*main.ts/)
    await drain()
    assert.equal(controls.find(c => c.diff)!.file, "src/main.ts")
    controls.find(c => c.help === "test/main.ts")!.onPress({})
    panel("jj-diff")
    assert.equal(controls.find(c => c.diff)!.file, "test/main.ts")
    const reviewKey = async (keyName: string, width = 720) => {
      const frame = controls.find(c => c.key === "jello-review")!
      assert.ok(frame.keys.includes(keyName), keyName)
      await frame.onKey({ keyName })
      return panel("jj-diff", width)
    }
    await reviewKey("h")
    assert.equal(path, "src/main.ts")
    const shown = () => controls.find(c => c.diff)!.diff
    assert.match(await reviewKey("j"), /Hunk 1 of 2/)
    assert.equal(shown().text, mainHeader + first)
    const initialLayout = reviewVersion
    shown().version++
    panel("jj-diff")
    assert.notEqual(reviewVersion, initialLayout, "invalidate when Rune applies the hunk layout")
    assert.match(await reviewKey("j"), /Hunk 2 of 2/)
    assert.equal(shown().text, mainHeader + last)
    const end = shown()
    await reviewKey("j")
    assert.equal(shown(), end, "stop at the last hunk")
    await reviewKey("k")
    assert.equal(shown().text, mainHeader + first)
    assert.equal(path, "src/main.ts")
    await reviewKey("Escape")
    assert.equal(shown(), doc)
    assert.equal(logDocs.size, 0, "release hunk previews")
    await reviewKey("k")
    assert.equal(shown().text, mainHeader + last)
    await reviewKey("shift+g")
    assert.equal(path, "README.md", "follow the folder-first sidebar order")
    assert.equal(shown(), doc, "changing files exits hunk focus")
    await reviewKey("j")
    assert.equal(shown(), doc, "metadata-only changes have no hunks")
    await reviewKey("l")
    assert.equal(path, "README.md")
    await reviewKey("g")
    await reviewKey("ArrowRight")
    assert.equal(path, "test/main.ts")
    await reviewKey("ArrowLeft")
    await reviewKey("y")
    await reviewKey("shift+y")
    assert.deepEqual(copied, ["src/main.ts", revision.changeID8])
    pick = "l"
    await reviewKey("?")
    assert.ok(choices.some(a => a.value === "l" && a.label === "Next file"))
    assert.ok(choices.some(a => a.value === "j" && a.label === "Next hunk"))
    assert.equal(path, "test/main.ts")
    await reviewKey("f")
    assert.equal(placements, 1)
    assert.equal(controls.find(c => c.diff)!.diff, doc)
    await reviewKey("/")
    await drain()
    assert.equal(focused, "editor")
    const field = controls.find(c => c.placeholder === "Filter files")!
    assert.deepEqual([...field.keys], ["ArrowDown", "ArrowUp", "Enter", "Escape"])
    const filter = field.editor
    filter.SetText("missing")
    assert.match(panel("jj-diff"), /No matching files/)
    filter.press("Enter")
    assert.equal(focused, "editor")
    filter.SetText("TS")
    assert.doesNotMatch(panel("jj-diff"), /README\.md/)
    filter.press("ArrowUp")
    assert.equal(path, "src/main.ts")
    assert.equal(focused, "editor")
    filter.press("Enter")
    assert.equal(focused, "jello-review")
    panel("jj-diff")
    await reviewKey("l")
    await reviewKey("l")
    assert.equal(path, "test/main.ts", "navigation stays inside the filter")
    assert.match(await reviewKey("j"), /Hunk 1 of 1/)
    assert.match(shown().text, /@@ -1 \+0,0 @@\n-test\n$/)
    await reviewKey("Escape")
    assert.equal(filter.Text(), "TS", "leaving a hunk preserves the filter")
    await reviewKey("Escape")
    assert.equal(filter.Text(), "")
    await reviewKey("l")
    assert.equal(path, "README.md")
    panel("jj-diff", 350)
    pick = "src/main.ts"
    await reviewKey("/")
    assert.equal(path, "src/main.ts", "narrow panels use the file picker")
    await reviewKey("o")
    assert.equal(dialog, "source")
    dialog = ""
    assert.match(await reviewKey("e"), /Loading unchanged lines/)
    await drain()
    panel("jj-diff")
    assert.ok(controls.find(c => c.diff)!.expand)
    const expanded = shown()
    await reviewKey("j")
    assert.equal(shown().text, mainHeader + first)
    await reviewKey("Escape")
    assert.equal(shown(), expanded)
    await reviewKey("e")
    for (const keyName of ["c", "t", "f", "e"]) await reviewKey(keyName)
    await drain()
    assert.equal(controls.find(c => c.diff)!.mode, "split")
    assert.equal(controls.find(c => c.diff)!.file, undefined)
    assert.equal(controls.some(c => c.placeholder === "Filter files"), false)
    await reviewKey("k")
    assert.equal(shown().text, mainHeader + last)
    assert.equal(controls.find(c => c.diff)!.mode, "split")
    assert.equal(calls.filter(c => c.endsWith("/diffContext")).length, 1)
    assert.equal(calls.filter(c => c.endsWith("/diff")).length, 1)
    await reviewKey("r")
    await reviewKey("r")
    await drain()
    assert.equal(calls.filter(c => c.endsWith("/diff")).length, 2)
    assert.equal(logDocs.size, 0, "refresh releases the old hunk preview")
    panels.get("jj-diff")!.onClose({ sessionId: s.id, instance: tab })
    filter.SetText("closed")
    filter.press("Escape")
    assert.equal(filter.Text(), "closed", "closed tabs disconnect filter shortcuts")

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

    // Drive the actual bundled JJ Log with a controllable timer and RPC.
    assert.equal(commands.get("jj.log")!.bind, "mod+shift+j")
    assert.equal(commands.get("jj.log")!.slash.name, "jjui")
    for (const name of ["jj", "tree", "jjui"]) {
      tab = ""
      const command = [...commands.values()].find(c => c.slash?.name === name)!
      command.run()
      assert.equal(tab, "jj-log")
    }
    const log = (width = 920) => panel("jj-log", width)
    const key = async (keyName: string) => {
      const frame = controls.find(c => c.key === "jello-log")!
      assert.ok(frame.keys.includes(keyName), keyName)
      await frame.onKey({ keyName })
      return log()
    }
    const load = (expectedDelay = 0.065) => {
      assert.equal(delayed.size, 1)
      const [[run, seconds]] = delayed
      assert.equal(seconds, expectedDelay)
      delayed.delete(run)
      return run()
    }
    assert.match(log(), /Reading JJ log/)
    await drain()
    assert.match(log(), /First revision.*Loading patch/)
    assert.ok(!controls.find(c => c.key === "jello-log")!.keys.includes("ctrl+l"), "leave Ctrl+L to the composer")
    const buttons = controls.filter(c => ["Toggle preview (p)", "Jump to working copy", "New change (n)", "Revision actions"].includes(c.label))
    assert.equal(buttons.length, 4)
    assert.ok(buttons.every(c => c.w === buttons[0].w && c.h === buttons[0].h))
    assert.equal(buttons.find(c => c.label === "Toggle preview (p)")!.pressed, true)
    const selection = () => controls.filter(c => c.key === "selection" || c.key === "highlight").map(c => c.key)
    assert.deepEqual(selection(), ["highlight", "selection", "selection", "selection"])
    assert.equal(controls.find(c => c.key === "highlight")!.enter, "fade spring:0.15")
    assert.equal(controls.filter(c => c.onContextMenu && c.help).length, 0)
    await key("j")
    assert.deepEqual(selection(), ["selection", "highlight", "selection", "selection"], "keep the selection slot on each row")
    await key("j")
    assert.equal(logCalls.length, 1)
    let release!: () => void
    pause = new Promise<void>(resolve => { release = resolve })
    const stale = load()
    assert.equal(logCalls.at(-1)!.commitID, logRows[2].commitID)
    await key("k")
    release()
    await stale
    assert.equal(logDocs.size, 0)
    await load()
    assert.match(log(), /2 files/)
    assert.equal(logDocs.size, 1)
    const snapshot = () => controls.find(c => c.key?.startsWith("preview:"))!
    const second = snapshot()
    assert.doesNotMatch(second.enter, /fade/)
    assert.equal(second.exit, "none")
    assert.ok(second.key.includes(logRows[1].commitID))
    const split = () => controls.find(c => c.key === "log-preview")!
    const layout = () => controls.find(c => c.key?.startsWith("with-preview"))!
    const side = layout()
    const previewDoc = controls.find(c => c.diff)!.diff
    assert.equal(split().dir, "horizontal")
    assert.equal(side.exit, "none")
    await key("shift+p")
    const below = layout()
    assert.equal(split().dir, "vertical")
    assert.notEqual(below.key, side.key, "switch the whole split without interpolating the divider")
    assert.equal(below.exit, "none")
    assert.equal(controls.find(c => c.diff)!.diff, previewDoc)
    await key("shift+p")
    assert.equal(layout().key, side.key)
    log(729)
    assert.equal(layout().key, below.key)
    view.reducedMotion = true
    log()
    const reduced = layout().key
    log(729)
    assert.equal(layout().key, reduced, "avoid a remount fade under reduced motion")
    view.reducedMotion = false
    log()
    assert.equal(delayed.size, 0)
    assert.doesNotMatch(await key("k"), /Loading patch/)
    assert.equal(snapshot().key, second.key, "keep the previous patch with its own heading during debounce")
    assert.equal(controls.filter(c => c.diff).length, 1)
    await key("j")
    assert.equal(delayed.size, 0)
    const beforeToggle = placements
    await key("p")
    assert.equal(placements, beforeToggle + 1)
    assert.equal(layout().key, side.key)
    assert.equal(split().onResize, undefined)
    assert.ok(controls.some(c => c.key === "split-first"), "preserve the native split's list path while hidden")
    assert.equal(snapshot(), undefined)
    assert.deepEqual(selection(), ["selection", "highlight", "selection", "selection"])
    controls.find(c => c.label === "Toggle preview (p)")!.onPress()
    log()
    assert.equal(placements, beforeToggle + 2)
    assert.equal(layout().key, side.key)
    assert.equal(split().dir, "horizontal")
    assert.equal(controls.find(c => c.diff)!.diff, previewDoc)
    assert.equal(delayed.size, 0)
    assert.match(await key("l"), /Changed files/)
    await key("j")
    await drain()
    log()
    assert.equal(controls.find(c => c.diff)!.diff.Files()[0].path, "two.ts")
    assert.equal(logDocs.size, 2)
    await key("h")
    assert.equal(logDocs.size, 1)
    assert.equal(logCalls.length, 3)
    pause = new Promise<void>(resolve => { release = resolve })
    await key("k")
    const pending = load()
    assert.equal(snapshot().key, second.key)
    await load(0.185) // Slow-read timer.
    assert.match(log(), /Loading patch/)
    assert.equal(controls.filter(c => c.diff).length, 0)
    release()
    await pending
    assert.match(log(), /2 files/)
    assert.ok(snapshot().key.includes(logRows[0].commitID))
    await key("j")
    await key("Space")
    assert.match(await key("k"), /Base.*Compare.*Loading patch/)
    await load()
    assert.equal(logCalls.at(-1)!.baseCommitID, logRows[1].commitID)
    assert.equal(logCalls.at(-1)!.commitID, logRows[0].commitID)
    await key("d")
    assert.equal(tab, `jj-diff/base/${logRows[1].commitID}//${logRows[0].commitID}/%2Fwork`)
    await key("Escape")
    await key("r")
    await key("j")
    await key("Enter")
    assert.equal(confirmations, 0, "cannot rebase onto the existing parent")
    await key("j")
    await key("Enter")
    assert.equal(confirmations, 1)
    assert.ok(!logCalls.some(c => c.method === "logRebase"))
    confirm = true
    await key("Enter")
    assert.equal(logCalls.at(-1)!.method, "logRebase")
    assert.equal(logCalls.at(-1)!.destinationID, logRows[2].commitID)
    await drain()
    log()
    await key("shift+l")
    assert.equal(dialog, "log-revset")
    controls.length = 0
    dialogs.get(dialog)!.render(view)
    controls.find(c => c.help === "mine() & mutable()")!.onPress()
    log()
    await drain()
    assert.equal(logCalls.at(-1)!.revset, "mine() & mutable()")
    log()
    panels.get("jj-log")!.onClose({ sessionId: s.id })
    assert.equal(logDocs.size, 0)
    assert.equal(delayed.size, 0)
    assert.deepEqual(errors, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
