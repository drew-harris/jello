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
    assert.match(toml, /capabilities = \["server-write", "windows"\]/,
      "the packaged diff viewer needs Windows.ParentBounds and Windows.Displays for display scale")
    const entry = toml.match(/^entry = "(.*)"$/m)![1]
    const code = await readFile(join(dirname(manifest), entry), "utf8")
    assert.ok(Buffer.byteLength(code) < 2 * 1024 * 1024)

    const module = { exports: (ctx: unknown) => {} }
    const tasks: (() => Promise<void>)[] = []
    let frame = () => 1 / 60
    const signal = { Version: () => 0, Connect: () => ({ Disconnect() {} }), Fire() {} }
    const events = new Map<string, (event: any) => void>()
    const listen = (name: string) => ({ Connect(fn: (event: any) => void) { events.set(name, fn) } })
    let ghost = "", prediction = "run the tests", generations = 0
    let attached = false
    const delayed = new Map<() => Promise<void>, number>()
    const s = { id: "ses_parent", serverId: "remote", directory: "/work", projectId: "p", busy: false, parentId: "" }
    let routed = s
    let selfCleanup = ""
    let duringRemoval: (() => void) | undefined
    let coldMain = false
    type Options = Record<string, any>
    const sessionRow = { ...s, id: "ses_old", directory: "/two" }
    let cleanupMenu!: Options
    const openedFiles: string[][] = []
    const view = { reducedMotion: false, Memo: (_key: string, _version: string, f: () => unknown) => f() }
    const panels = new Map<string, Options>()
    const slots = new Map<string, Options>()
    let location = { kind: "session", server: s.serverId, directory: s.directory }
    const draftTabs: Options[] = []
    const tabFrames: Array<() => void> = []
    let tabServerOverride: string | undefined
    const successes: string[] = []
    let composerText = ""
    let menuItems: Options[] = []
    const popovers = new Map<string, Options>()
    let popover = ""
    let menuChoice = "Cleanup Workspace… · two"
    const hostCommands: string[] = []
    let cleanupBody = ""
    let teardown: string | undefined
    let blocker = ""
    const workspaceCalls: Options[] = []
    const moves: Options[] = []
    const project = { id: "p", canonical: "/main" }
    let duringLocation: (() => void) | undefined
    const changes: Options[] = []
    const dialogs = new Map<string, Options>()
    let dialog = ""
    let focused = ""
    let composerBlur: ((focused: boolean) => void) | undefined
    const logOpens: string[] = []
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
    const ui = { row: node, frame: node, col: node, box: node, field: node, segmented: node, keybind: node,
      dragItem: node, dropZone: node, progressBar: node, slider: node,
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
      }, virtualList: (props: Options) => {
        controls.push(props)
        return Array.from({ length: props.count }, (_, i) => props.renderRow(i))
      } }
    runInNewContext(code, {
      module, task: { signal: new AbortController().signal,
        defer(f: () => Promise<void>) { tasks.push(f); return f },
        wait: async () => frame(),
        delay(seconds: number, run: () => Promise<void>) {
          if (seconds < 1) delayed.set(run, seconds)
          return run
        },
        cancel(run: () => Promise<void>) {
          delayed.delete(run)
          const i = tasks.indexOf(run)
          if (i >= 0) tasks.splice(i, 1)
        },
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
    const mainHeader = "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n"
    const first = "@@ -1 +1 @@\n-old\n+new\n"
    const last = "@@ -34,0 +35 @@ function main()\n+extra\n\\ No newline at end of file\n"
    const reviewPatch = "diff --git a/README.md b/README.md\nold mode 100644\nnew mode 100755\n"
      + mainHeader + first + last
      + "diff --git a/test/main.ts b/test/main.ts\n--- a/test/main.ts\n+++ b/test/main.ts\n@@ -1 +0,0 @@\n-test\n"
    const errors: string[] = []
    const commands = new Map<string, Options>()
    const logCalls: Options[] = []
    const logRows = ["a", "b", "c"].map((letter, i) => ({
      ...revision, current: i === 0, commitID: letter.repeat(40), changeID: "klm"[i].repeat(32),
      changeIDPrefix: "klm"[i], description: ["First revision", "Second revision", "Third revision"][i],
      author: "Drew", parents: i === 0 ? ["b".repeat(40)] : [], immutable: i === 2,
      workspaceNames: i === 1 ? ["one", "two"] : [], workspaceRoots: i === 1 ? ["/one", "/two"] : [],
    }))
    const patch = "diff --git a/one.ts b/one.ts\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-contents of one.ts\n" +
      "diff --git a/interaction.blood b/interaction.blood\nnew file mode 100644\n@@ -0,0 +1 @@\n+pub struct User {\n"
    let confirm = false, confirmations = 0
    let pause: Promise<void> | undefined
    module.exports({
      services: {
        Store: { Value: store, SessionValue: store },
        App: { Platform: "macos", VisibilityChanged: signal, Route: () => location },
        Commands: { Run(id: string) { hostCommands.push(id); return true } },
        Sessions: { Routed: () => location.kind === "session" ? routed : null,
          Changed: listen("changed"), RoutedChanged: listen("route"),
          List: () => [routed, sessionRow], Get: (id: string) => id === sessionRow.id ? sessionRow : routed, SetOwner() {} },
        Popover: { Open({ id }: Options) { popover = id }, IsOpen: (id: string) => id === popover,
          Close() { popover = "" } },
        Theme: { IsDark: () => true, Current: () => ({ id: "oc-2" }), Resolve: () => "#3b5cf6ff", Font: () => "OpenMono" },
        Windows: { ParentBounds: () => ({ scale: 2 }) },
        Dialog: { Open: (id: string) => { dialog = id }, IsOpen: (id: string) => id === dialog,
          async SelectAsync(spec: Options) { choices = spec.options; return pick },
          Close() { dialog = "" }, async ConfirmAsync(spec: Options) { cleanupBody = spec.body; confirmations++; return confirm } },
        Workspace: { Relative: (file: string) => file.replace(/^\/work\//, ""),
          OpenFile: (sessionId: string, file: string) => openedFiles.push([sessionId, file]) },
        Composer: { Text: () => composerText, SetText: (text: string) => { composerText = text },
          IsEmpty: () => !composerText && !attached, Directory: () => location.directory,
          Picker: () => null, Composing: () => false, Focus() { focused = "prompt" },
          TextChanged: listen("text"), PickerChanged: signal, Submitted: listen("submitted"),
          SetGhostText(text: string) { ghost = text }, ClearGhostText() { ghost = "" },
          InsertText(text: string) { composerText += text },
          Focused: () => focused === "prompt", FocusChanged: { ...signal, Once(callback: (focused: boolean) => void) {
          composerBlur = callback
          return { Disconnect() { composerBlur = undefined } }
        } } },
        Layout: { Focus(key: string) { focused = key },
          OpenPanel: (id: string, p?: Options) => {
            tab = p?.instance ?? id
            if (id === "jj-log") logOpens.push(p?.mode ?? "open")
          },
          PanelState: (id: string) => tab === id ? "visible" : "listed", RegionFocused: () => false,
          PanelSidebar: () => ({ side: "end" }), MovePanelSidebar(side: string) { assert.equal(side, "end"); placements++ } },
        Server: {
          Connected: signal, OnEvent: listen,
          async RpcAsync(id: string, method: string, input: Record<string, string>, options: { server: string; directory: string }) {
            const expected = method === "workspaceResolve" ? "/two" : selfCleanup && method.startsWith("log") ? routed.directory : "/work"
            assert.equal(options.directory, expected)
            if (method === "link") {
              assert.equal(input.child, child.id)
              assert.equal(input.boundary, "msg_inherited")
              return { ok: true, json: { output: input } }
            }
            if (method === "quote") {
              assert.equal(input.sessionID, s.id)
              if (input.path === "src/interaction.blood") {
                assert.equal(input.start, 1)
                return { ok: true, json: { output: { start: 1, end: 1, text: "pub struct User {" } } }
              }
              return { ok: true, json: { output: { start: 2, end: 2, text: source } } }
            }
            if (id === "jello.artifacts" && method === "diff") {
              assert.equal(input.sessionID, s.id)
              assert.equal(input.path, "src/main.ts")
              return { ok: true, json: { output: { patch: mainHeader + first + last, head: revision.commitID, commitID: revision.commitID } } }
            }
            assert.equal(input.directory, expected)
            if (["describe", "newChange", "edit", "setBookmark", "squashBelow", "commit", "abandon", "gitPush"].includes(method)) {
              changes.push({ method, ...input, server: options.server })
              return { ok: true, json: { output: {} } }
            }
            if (method.startsWith("workspace")) {
              if (coldMain && method === "workspaceInspect") {
                coldMain = false
                return { ok: false, status: 400, json: { _tag: "RpcError", type: "rpc.unavailable" } }
              }
              workspaceCalls.push({ method, ...input, server: options.server })
              if (method === "workspaceRemove") duringRemoval?.()
              if (selfCleanup && method === "workspaceMove" && selfCleanup !== "delayed")
                routed = selfCleanup === "switched" ? { ...s, id: "ses_unrelated" } : s
              const output = {
                workspaceResolve: { name: "two", main: "/work", commitID: logRows[1].commitID },
                workspaceCreate: { directory: "/new" },
                workspaceOpen: { directory: input.root },
                workspaceTeardown: { token: "torn-down" },
                workspaceInspect: { token: "before", main: "/work", teardown, submodules: teardown ? ["vendor/btorrent"] : [], chats: selfCleanup && selfCleanup !== "missing"
                  ? [{ id: s.id, title: "This session", archived: false }] : [{ id: "ses_old", title: "Old", archived: true }] },
                workspaceMove: { token: "moved" }, workspaceRemove: { removed: true },
              }[method]
              return { ok: true, json: { output } }
            }
            if (method === "lookup" || method === "hover") queries.push(input)
            calls.push([options.server, id, method].join("/"))
            if (method.startsWith("log")) {
              logCalls.push({ method, ...input })
              if (method === "logPreview" && pause) await pause
            }
            const commits = !selfCleanup ? logRows : logRows.flatMap((row, i) => {
              const linked = expected === "/two"
              if (!linked && i === 1 && (selfCleanup === "removed" || selfCleanup === "delayed" && !input.revset)) return []
              return [{ ...row, current: linked ? i === 1 : i === 0,
                workspaceNames: i === 0 ? ["default"] : linked ? row.workspaceNames.slice(selfCleanup === "immediate" ? 1 : 0) : [],
                workspaceRoots: i === 0 ? ["/work"] : linked ? row.workspaceRoots.slice(selfCleanup === "immediate" ? 1 : 0) : [] }]
            })
            const output = {
              bookmarks: ["main", "feature"], changedFiles: [{ path: "one.ts", status: "modified" }],
              squashDetails: { sourceDescription: logRows[0].description, parents: [logRows[1]] },
              log: { commits, canonical: "/work", hasMore: false }, logPreview: { patch }, logRebase: { rebased: true },
              overview: { text: "Working copy", revisions: [revision, { ...revision, current: false, depth: 1, immutable: true }],
                lines: { modified: 7, added: 3, deleted: 0 } },
              stack: { changes: [{ ...logRows[0], bookmarks: [], added: 3, removed: 1 }],
                base: logRows[1].commitID, branch: "main", protectedNames: ["main"] },
              revisionFiles: [{ path: "src/main.ts", status: "added" }],
              diff: { revision, patch: reviewPatch, workingCopySource: true },
              diffContext: { patch: `diff --git a/${input.path} b/${input.path}\n@@ -1,34 +1,35 @@\n-old\n+new\n` +
                " context\n".repeat(33) + "+extra\n\\ No newline at end of file\n" },
              document: { queryable: true, text: `// demo\n${source}` },
              hover: { text: "function café(): void" },
              lookup: { locations: [{ path: "/work/src/definition.ts", line: 0, character: 0 }] },
            }[method]
            assert.ok(output, method)
            return { ok: true, json: { output } }
          },
          async RequestAsync(method: string, path: string, body: { text?: string }, options: { server: string; directory: string }) {
            assert.equal(options.server, "remote")
            if (path === "/api/session/ses_parent/generate") {
              assert.equal(method, "POST")
              assert.equal(options.directory, "/work")
              generations++
              if (pause) await pause
              return { ok: true, json: { data: { text: prediction } } }
            }
            if (dialog === "replay") {
              if (path === "/api/experimental/generate/text") {
                assert.equal(method, "POST")
                const { prompt } = body as { prompt: string }
                assert.match(prompt, /Fix it.*app.ts.*after.*extra.ts/)
                assert.doesNotMatch(prompt, /Hidden|Tests passed|Next task/)
                return { ok: true, json: { data: { text: JSON.stringify({ overview: "A guided review", steps: [
                  { id: 2, title: "Add helper", why: "Shared logic" }, { id: 1, title: "Update app", why: "Use helper" },
                ] }) } } }
              }
              assert.equal(method, "GET")
              assert.equal(options.directory, "/work")
              const time = { created: 1000 }
              if (path.includes("/diff?")) {
                assert.ok(path.endsWith("from=msg_start&to=msg_start&context=3"))
                return { ok: true, json: { data: [{ file: "app.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+net change" }] } }
              }
              if (path.endsWith(origin.id)) return { ok: true, json: { data: { ...origin, revert: { messageID: "undo" } } } }
              if (path.endsWith("cursor=a%2Fb")) return { ok: true, json: { data: [
                { type: "user", text: "Next task", time },
                { type: "assistant", time, content: [{ type: "tool", time, name: "patch", state: { status: "completed",
                  input: {}, metadata: { files: [{ file: "app.ts", additions: 2, deletions: 1, status: "modified",
                    patch: "Index: /work/app.ts\n--- /work/app.ts\n+++ /work/app.ts\n@@ -42 +42 @@\n-after\n+const result = 1\n@@ -90,0 +91 @@\n+return result" }] } } }] },
                { type: "user", id: "undo", text: "Undone", time },
              ], cursor: {} } }
              assert.ok(path.endsWith("/message?limit=32&order=asc"))
              return { ok: true, json: { cursor: { next: "a/b" }, data: [
                { type: "user", id: "msg_start", text: "Fix it", time },
                { type: "assistant", time, content: [{ type: "reasoning", text: "Hidden" },
                  { type: "tool", time, name: "shell", state: { status: "completed", input: { command: "ls" }, content: [] } },
                  { type: "tool", time, name: "shell", state: { status: "error", input: { command: "bun run lint" }, error: { message: "Exit 1" } } },
                  { type: "tool", time, name: "patch", state: { status: "completed",
                    input: { patchText: "*** Update File: app.ts\n-before\n+after\n*** Add File: extra.ts\n+function helper() {}" }, content: [] } },
                  { type: "text", text: "Testing helper" },
                  { type: "tool", time, name: "shell", state: { status: "completed",
                    input: { command: "bun test" }, content: [{ type: "text", text: "Tests passed" }] } }] },
              ] } }
            }
            if (path === "/api/location") {
              assert.equal(method, "GET")
              assert.equal(options.directory, "/work")
              duringLocation?.()
              return { ok: true, json: { directory: options.directory, project } }
            }
            if (path.endsWith("/move")) {
              moves.push({ method, path, ...body, server: options.server, source: options.directory })
              return { ok: true, status: 204 }
            }
            if (options.directory === "/two") {
              if (path.endsWith("/active")) return { ok: true, json: { data: blocker === "active" ? { ses_old: {} } : {} } }
              const busy = blocker && path.includes(blocker) || blocker === "late" && path.includes("terminal") &&
                workspaceCalls.at(-1)?.method === "workspaceMove"
              return { ok: true, json: { data: busy ? [{ status: "running" }] : [] } }
            }
            if (path.endsWith("/prompt")) prompts.push(path + ":" + body.text)
            if (path.includes("/message?")) return { ok: true, json: { data: [{ id: "msg_inherited" }], cursor: {} } }
            return { ok: true, json: { data: path.endsWith(origin.id) ? origin : child } }
          },
        },
        Toast: { Show: () => ({ Dismiss() {} }), Success(title: string) { successes.push(title) }, Info() {},
          Error: (_: string, error: string) => errors.push(error) },
        System: { RandomId: () => "question", CopyText: (text: string) => copied.push(text) },
        Tabs: { List: () => draftTabs, Open(spec: Options) {
          if (spec.sessionId) return
          assert.equal(spec.focus, false, "focused opens reapply Desktop's new-worktree default")
          const id = `new-tab-${draftTabs.length}`
          const server = tabServerOverride ?? (spec.server === "sidecar" ? "local" : spec.server)
          tabFrames.push(() => {}, () => draftTabs.push({ ...spec, server, kind: "draft", active: false, id }))
          return id
        }, Focus(id: string) {
          const target = draftTabs.find(t => t.id === id)
          assert.ok(target, "remote plugins cannot focus a tab until it exists")
          tabFrames.push(() => {}, () => {
            draftTabs.find(t => t.active)!.text = composerText
            draftTabs.forEach(t => { t.active = t.id === id })
            location = { ...location, directory: target.directory }
            composerText = ""
          })
        } },
      },
      AddMenuItem(spec: Options) { if (spec.menu === "session.row") cleanupMenu = spec },
      AddCommand(spec: { id: string; run: typeof fork }) {
        commands.set(spec.id, spec)
        if (spec.id === "side.new") fork = spec.run
      },
      AddSlot(spec: { at: string; render: (view: object) => unknown }) {
        slots.set(spec.at, spec)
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
      AddPopover(spec: Options) { popovers.set(spec.id, spec) }, AddSettingsPage() {}, AddComposerPill() {}, AddCodeBlock(spec: Options) { cards = spec }, AddTheme() {},
    })
    const finish = (outcome = "succeeded") => {
      const data = { sessionID: s.id, inboxID: "in", item: { type: "user", payload: { text: "fix this" } } }
      for (const type of ["session.inbox.enqueued", "session.execution.started", "session.inbox.delivered", `session.execution.${outcome}`]) {
        events.get(type.startsWith("session.execution.") ? "session.execution." : type)!({ type, serverId: s.serverId, data })
      }
    }
    const predict = async () => {
      finish()
      const run = delayed.keys().next().value!
      delayed.delete(run)
      await run()
    }
    const accept = commands.get("suggestion.accept")!
    finish("interrupted")
    assert.equal(delayed.size, 0)
    await predict()
    assert.equal(ghost, prediction)
    assert.equal(accept.run(), false)
    focused = "prompt"
    attached = true
    assert.equal(accept.run(), false)
    attached = false
    composerText = "draft"
    assert.equal(accept.run(), false)
    events.get("text")!(composerText)
    assert.equal(ghost, "")
    composerText = ""
    events.get("text")!("")
    assert.equal(accept.run(), true)
    assert.equal(composerText, prediction)
    assert.equal(ghost, "")
    await predict()
    assert.equal(generations, 1)
    composerText = ""
    await predict()
    s.serverId = "other"
    events.get("route")!(s)
    assert.equal(ghost, "")
    assert.equal(accept.run(), false)
    s.serverId = "remote"
    events.get("route")!(s)
    assert.equal(ghost, prediction)
    assert.equal(commands.get("suggestion.dismiss")!.run(), true)
    events.get("route")!(s)
    assert.equal(ghost, "")
    let releasePrediction!: () => void
    pause = new Promise<void>(resolve => { releasePrediction = resolve })
    const stalePrediction = predict()
    events.get("submitted")!({})
    releasePrediction()
    await stalePrediction
    pause = undefined
    assert.equal(ghost, "")
    for (prediction of ["NONE", "...", "fix this", "line one\nline two"]) {
      await predict()
      assert.equal(ghost, "")
    }
    focused = ""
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
    commands.get("replay")!.run()
    const replay = () => {
      controls.length = 0
      return JSON.stringify(dialogs.get("replay")!.render(view))
    }
    assert.match(replay(), /Loading history/)
    assert.equal(controls.find(c => c.key === "replay-header")!.pl, 78)
    await drain()
    const replayKey = async (keyName: string) => {
      controls.find(c => c.key === "jello-replay")!.onKey({ keyName })
      await drain()
      return replay()
    }
    assert.equal(dialogs.get("replay")!.size, "fullscreen")
    assert.match(replay(), /Prompt.*Fix it.*2 commands.*1 failed.*app.ts.*extra.ts.*Reply.*Testing helper.*1 command.*before.*after.*Edit 1 of 2/)
    assert.doesNotMatch(replay(), /Hidden|Tests passed|bun test|bun run lint/)
    assert.equal(controls.find(c => c.key === "edit-timeline")!.scrollToIndex, 2)
    controls.find(c => c.label === "2 commands")!.onPress()
    assert.match(replay(), /ls.*bun run lint.*Edit 1 of 2/)
    assert.equal(controls.find(c => c.key === "edit-timeline")!.scrollToIndex, undefined)
    assert.match(await replayKey("j"), /bun run lint.*Edit 2 of 2/)
    assert.equal(controls.find(c => c.key === "edit-timeline")!.scrollToIndex, 5)
    controls.find(c => c.label === "2 commands")!.onPress()
    assert.doesNotMatch(replay(), /bun run lint/)
    assert.match(await replayKey("k"), /Edit 1 of 2/)
    assert.ok(!controls.some(c => c.text === "Play" || c.text === "Pause" || c.key === "replay-position"))
    await controls.find(c => c.text === "Combined diff")!.onPress()
    await drain()
    assert.match(replay(), /net change/)
    await controls.find(c => c.text === "Back to edits")!.onPress()
    await drain()
    replay()
    assert.match(await replayKey("ArrowRight"), /function helper.*Edit 2 of 2/)
    assert.ok(controls.some(c => c.parts?.length > 1 && c.parts[0].text === "function"))
    assert.match(await replayKey("j"), /Next task.*const result.*Edit 3 of 3/)
    assert.doesNotMatch(replay(), /Undone|Relative lines/)
    assert.equal(controls.find(c => c.key === "edit-timeline")!.scrollToIndex, 7)
    assert.match(await replayKey("l"), /Hunk 1\/2/)
    assert.match(await replayKey("l"), /Hunk 2\/2/)
    assert.match(await replayKey("h"), /Hunk 1\/2/)
    assert.match(await replayKey("["), /Edit 1 of 3/)
    assert.match(await replayKey("]"), /Edit 3 of 3/)
    assert.match(await replayKey("g"), /Edit 1 of 3/)
    const splitBefore = controls.find(c => c.label === "Unified / split (t)")!.pressed
    assert.match(await replayKey("t"), /Edit 1 of 3/)
    assert.equal(controls.find(c => c.label === "Unified / split (t)")!.pressed, !splitBefore)
    const repeat = controls.find(c => c.key === "jello-replay")!
    assert.ok(!repeat.keys.includes("Space"))
    repeat.onKey({ keyName: "j" })
    repeat.onKey({ keyName: "j" })
    assert.equal(tasks.length, 1, "skip parsing intermediate edits")
    await drain()
    assert.match(replay(), /const result.*Edit 3 of 3/)
    assert.match(await replayKey("g"), /Edit 1 of 3/)
    confirm = true
    await controls.find(c => c.text === "Explain changes")!.onPress()
    confirm = false
    confirmations = 0
    assert.match(replay(), /Update app.*Use helper/)
    assert.match(await replayKey("j"), /Add helper.*Shared logic/)
    dialogs.get("replay")!.onDismiss()
    dialog = ""
    assert.equal(panels.has("jj"), false)
    assert.equal(panels.get("jj-log")!.fallback, true)
    assert.deepEqual(["jj-log", "stack", "side-chats"].map(id => panels.get(id)!.description), ["", "", ""])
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
    const skeleton = () => controls.find(c => c.key === "diff-loading")
    const beam = () => controls.find(c => c.gradient && c.angle === 90)!
    assert.doesNotMatch(panel("jj-diff"), /Loading revision diff/)
    assert.equal(skeleton()!.role, "status")
    assert.equal(skeleton()!.label, "Loading revision diff")
    assert.ok(controls.some(c => c.key === "jello-review" && c.focusable), "focus target exists during the initial read")
    assert.equal(controls.find(c => c.key === "diff-loading-tree")!.w, 240)
    assert.ok(controls.some(c => c.key === "diff-loading-border" && c.clip && c.h === 2))
    assert.equal(beam().loop, "slide:1.5:3:0")
    assert.equal(beam().pin.left, -beam().w)
    assert.equal(beam().pin.left + 3 * beam().w, 720, "the light clears the far edge before looping")
    view.reducedMotion = true
    panel("jj-diff", 350)
    assert.ok(!controls.some(c => c.key === "diff-loading-tree" || c.loop))
    assert.equal(beam().pin.left + beam().w / 2, 175, "reduced motion centers the stationary accent")
    view.reducedMotion = false
    await drain()
    assert.equal(focused, "jello-review")
    assert.match(panel("jj-diff"), /@ working copy.*src.*main.ts.*test.*main.ts/)
    assert.equal(skeleton(), undefined)
    await drain()
    const lists = () => controls.filter(c => c.label === "Diff" && c.role === "list")
    const headers = () => controls.filter(c => c.key === "file-header")
    const path = () => headers()[0].label.split(",")[0]
    const shown = () => controls.filter(c => c.key === "text" && c.parts)
      .map(c => c.parts.map((p: Options) => p.text).join("").replaceAll("\u200b", ""))
    const hasSplit = () => controls.some(c => c.key === "n" && c.onDrag)
    const numbers = () => controls.filter(c => (c.key === "no" || c.key === "nn") && c.onDrag)
    const viewer = () => controls.find(c => c.key?.startsWith("jello-diff:"))!
    const assertInstantFile = () => {
      assert.equal(viewer().enter, "scale spring:0.001", "use the instant viewer transition without a slide or fade")
      assert.equal(viewer().exit, "none")
    }
    const scroll = () => controls.find(c => c.key?.startsWith("scroll:diff-rows:"))!
    const anchor = () => controls.find(c => c.key?.startsWith("diff-anchor:"))
    const anchorHeight = 1 / 256
    const edge = () => anchor()!.pin.top + anchor()!.scrollToIndex * anchorHeight
    const halfPages = async (press: (key: string) => Promise<string>, render: () => string) => {
      const id = viewer().key
      controls.find(c => c.key === "diff-height")!.onScroll({ maxY: 16384 - 320 })
      scroll().onScroll({ y: 210, maxY: 700 })
      await press("ctrl+d")
      let tick = 0
      frame = () => {
        if (++tick === 1) return .4 // First wait includes idle time.
        if (tick === 2) {
          render()
          assert.equal(edge(), 210, "mount at the current position without jumping")
        }
        if (tick === 3) {
          render()
          const first = edge(), index = anchor()!.scrollToIndex
          assert.ok(first > 530 && first < 540, "first visible frame moves less than ten points")
          render() // A key event causes another layout before the next tick.
          assert.notEqual(anchor()!.scrollToIndex, index, "keep the next frame armed")
          assert.equal(edge(), first)
        }
        return 1 / 60
      }
      await drain()
      frame = () => 1 / 60
      assert.ok(tick >= 3)
      // The last measured offset can arrive between the animation task
      // requesting its final position and the host rendering that request.
      scroll().onScroll({ y: 368, maxY: 700 })
      render()
      assert.equal(edge(), 370 + 320 - anchorHeight, "reveal the bottom edge half a viewport down")
      scroll().onScroll({ y: 370, maxY: 700 })
      await press("ctrl+u")
      await drain()
      render()
      assert.equal(edge(), 210, "return to the original top edge")
      assert.equal(viewer().key, id, "scroll the displayed diff without changing the selection")
      scroll().onScroll({ y: 210, maxY: 700 })
      await press("ctrl+d")
      await press("ctrl+d")
      assert.equal(tasks.length, 1, "repeat reuses the animation task")
      controls.find(c => c.key === "diff-wheel")!.onScroll({ dy: 24 })
      assert.equal(tasks.length, 0, "the wheel takes over immediately")
      render()
      assert.equal(edge(), 186)
      scroll().onScroll({ y: 186, maxY: 700 })
    }
    const firstVisit = scroll().key
    assert.equal(path(), "src/main.ts")
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.deepEqual(numbers().map(c => c.key), ["no", "nn", "no", "nn", "no", "nn"],
      "modified files keep both columns aligned across additions and deletions")
    assert.equal(lists()[0].count, 5)
    const title = () => controls.find(c => c.label?.startsWith("Open working file:"))
    title()!.onPress()
    assert.deepEqual(openedFiles, [[s.id, "src/main.ts"]])
    const clickTestFile = () => controls.find(c => c.help?.startsWith("test/main.ts ·"))!.onPress({})
    const beforeClick = placements
    clickTestFile()
    panel("jj-diff")
    assert.equal(path(), "test/main.ts")
    assert.equal(placements, beforeClick + 1, "snap the layout on a tree selection")
    assertInstantFile()
    assert.equal(openedFiles.length, 1, "a single tree click still selects the diff")
    clickTestFile()
    assert.deepEqual(openedFiles[1], [s.id, "test/main.ts"])
    const reviewKey = async (keyName: string, width = 720) => {
      const frame = controls.find(c => c.key === "jello-review")!
      assert.ok(frame.keys.includes(keyName), keyName)
      await frame.onKey({ keyName })
      return panel("jj-diff", width)
    }
    await reviewKey("h")
    assert.equal(path(), "src/main.ts")
    assert.equal(placements, beforeClick + 2, "keyboard navigation also snaps the layout")
    assertInstantFile()
    assert.notEqual(scroll().key, firstVisit, "a revisit gets a fresh onScroll extent from Rune")
    const doc = lists()[0].key
    const gutter = controls.filter(c => c.key === "nn")[1]
    gutter.onDrag({ phase: "down" })
    gutter.onDrag({ phase: "move", y: 65 })
    gutter.onDrag({ phase: "up" })
    panel("jj-diff")
    await reviewKey("mod+c")
    assert.equal(copied.pop(), "new\nextra", "copy raw source from the pressed side across the gap")
    const selectedKeys = controls.find(c => c.key === "jello-review")!.keys
    assert.ok(!["ArrowDown", "Space", "Escape"].some(key => selectedKeys.includes(key)))
    gutter.onDrag({ phase: "down" })
    gutter.onDrag({ phase: "up" })
    gutter.onDrag({ phase: "down" })
    gutter.onDrag({ phase: "up" })
    panel("jj-diff")
    assert.ok(!controls.find(c => c.key === "jello-review")!.keys.includes("mod+c"))
    const codeCell = controls.filter(c => c.key === "code" && c.onDrag)[1]
    codeCell.onDrag({ phase: "down", x: codeCell.pl + 8, y: 10 })
    codeCell.onDrag({ phase: "move", x: codeCell.pl + 24, y: 65 })
    codeCell.onDrag({ phase: "up" })
    panel("jj-diff")
    await reviewKey("mod+c")
    assert.equal(copied.pop(), "ew\next", "drag on code copies the selected characters across rows")
    const banner = await reviewKey("j")
    assert.match(banner, /Hunk 1\/2/)
    assert.doesNotMatch(banner, /Show full diff/)
    assert.ok(!controls.find(c => c.key === "jello-review")!.keys.includes("mod+c"))
    assert.equal(lists()[0].key, doc)
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.match(headers()[0].label, /\+2, -1/)
    assert.doesNotMatch(viewer().enter, /slide|fade/)
    assert.equal(tasks.length, 1)
    assert.equal(lists()[0].onVisibleRows, undefined, "a single file doesn't need per-row visibility events")
    controls.find(c => c.key === "diff-height")!.onScroll({ maxY: 16384 - 321 })
    await drain()
    panel("jj-diff")
    assert.equal(lists()[0].mt, 120, "center the first pair of lines even in a short file")
    title()!.onPress()
    assert.deepEqual(openedFiles[2], [s.id, "src/main.ts"])
    assert.match(await reviewKey("j"), /Hunk 2\/2/)
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.equal(lists()[0].key, doc)
    assert.match(await reviewKey("j"), /Hunk 2\/2/, "stop at the last hunk")
    assert.match(await reviewKey("k"), /Hunk 1\/2/)
    assert.match(await reviewKey("k"), /Hunk 1\/2/, "stop at the first hunk")
    assert.equal(tasks.length, 1, "rapid presses retarget a single scroll")
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.equal(path(), "src/main.ts")
    await reviewKey("?")
    assert.ok(choices.some(a => a.label === "Dismiss hunk counter"))
    assert.ok(!choices.some(a => a.label === "Show full diff"))
    assert.doesNotMatch(await reviewKey("Escape"), /Hunk \d/)
    assert.equal(tasks.length, 0, "dismissing the counter stops a pending scroll")
    assert.equal(lists()[0].key, doc)
    assert.match(await reviewKey("k"), /Hunk 2\/2/, "start at the last hunk when going backward")
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.doesNotMatch(await reviewKey("shift+g"), /Hunk \d/, "changing files clears the hunk counter")
    assert.equal(tasks.length, 0)
    assert.equal(path(), "README.md", "follow the folder-first sidebar order")
    assertInstantFile()
    assert.match(await reviewKey("j"), /File mode changed/, "metadata-only changes have no hunks")
    await reviewKey("l")
    assert.equal(path(), "README.md")
    view.reducedMotion = true
    panel("jj-diff")
    await reviewKey("g")
    assertInstantFile()
    view.reducedMotion = false
    panel("jj-diff")
    await reviewKey("ArrowRight")
    assert.equal(path(), "test/main.ts")
    await reviewKey("ArrowLeft")
    await reviewKey("y")
    await reviewKey("shift+y")
    assert.deepEqual(copied, ["src/main.ts", revision.changeID8])
    pick = "l"
    await reviewKey("?")
    assert.ok(choices.some(a => a.value === "l" && a.label === "Next file"))
    assert.ok(choices.some(a => a.value === "j" && a.label === "Next hunk"))
    assert.equal(path(), "test/main.ts")
    const beforeTree = placements
    await reviewKey("f")
    assert.equal(placements, beforeTree + 1)
    assert.deepEqual(shown(), ["test"])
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
    panel("jj-diff")
    assert.equal(path(), "src/main.ts")
    assertInstantFile()
    assert.equal(focused, "editor")
    filter.press("Enter")
    assert.equal(focused, "jello-review")
    panel("jj-diff")
    await reviewKey("l")
    await reviewKey("l")
    assert.equal(path(), "test/main.ts", "navigation stays inside the filter")
    assert.match(await reviewKey("j"), /Hunk 1\/1/)
    assert.deepEqual(shown(), ["test"])
    assert.match(headers()[0].label, /\+0, -1/)
    await reviewKey("Escape")
    assert.equal(filter.Text(), "TS", "dismissing the hunk counter preserves the filter")
    await reviewKey("Escape")
    assert.equal(filter.Text(), "")
    await reviewKey("l")
    assert.equal(path(), "README.md")
    panel("jj-diff", 350)
    pick = "src/main.ts"
    await reviewKey("/")
    assert.equal(path(), "src/main.ts", "narrow panels use the file picker")
    await reviewKey("o")
    assert.equal(dialog, "source")
    dialog = ""
    assert.match(await reviewKey("e"), /Loading unchanged lines/)
    const beforeContext = viewer().key
    assert.match(await reviewKey("j"), /Hunk 1\/2/)
    assert.deepEqual(shown(), ["old", "new", "extra"], "the patch stays usable during a context read")
    await drain()
    assert.match(panel("jj-diff"), /Hunk 1\/2/)
    assert.equal(viewer().key, beforeContext, "remote context replaces rows in the same viewer")
    assert.deepEqual(shown(), ["old", "new", ...Array(33).fill("context"), "extra"])
    const expanded = lists()[0].key
    assert.match(await reviewKey("j"), /Hunk 2\/2/)
    assert.equal(lists()[0].key, expanded)
    assert.equal(shown().length, 36, "navigating original hunks retains all expanded context")
    await drain()
    panel("jj-diff")
    assert.ok(anchor(), "the last original edit in the merged hunk requests a scroll")
    scroll().onScroll({ y: 0, maxY: 717 })
    panel("jj-diff")
    assert.ok(anchor(), "an extent-only event must not drop a pending scroll")
    scroll().onScroll({ y: 717, maxY: 717 })
    panel("jj-diff")
    assert.equal(anchor(), undefined)
    await reviewKey("k")
    assert.equal(controls.find(c => c.key === "scroll-bar")!.onDrag, undefined, "a hidden scrollbar can't start a drag")
    const wheel = controls.find(c => c.key === "diff-wheel")!
    wheel.onScroll({ dy: 32 })
    wheel.onScroll({ dy: 10 })
    assert.equal(tasks.length, 0, "wheel input stops the active hunk scroll")
    panel("jj-diff")
    assert.equal(edge(), 675, "keep all wheel deltas from the same frame")
    assert.ok(!controls.some(c => c.key === "diff-wheel"), "subsequent scrolling is handled natively")
    scroll().onScroll({ y: 675, maxY: 717 })
    viewer().onHover({ entered: true })
    await reviewKey("j")
    controls.find(c => c.key === "scroll-bar")!.onDrag({ phase: "down", y: 270 })
    assert.equal(tasks.length, 0, "dragging the scrollbar takes over from the hunk animation")
    await reviewKey("Escape")
    assert.equal(lists()[0].key, expanded)
    await halfPages(reviewKey, () => panel("jj-diff"))
    await reviewKey("e")
    for (const keyName of ["c", "t", "f", "e"]) await reviewKey(keyName)
    await drain()
    assert.ok(hasSplit())
    assert.equal(headers().length, 3)
    assert.equal(title(), undefined, "don't open the selected path for an unrelated multi-file header")
    assert.equal(controls.some(c => c.placeholder === "Filter files"), false)
    const openRows = lists()[0]
    headers()[1].onPress()
    panel("jj-diff")
    assert.ok(lists()[0].count < openRows.count)
    assert.notEqual(lists()[0].version, openRows.version)
    assert.deepEqual(shown(), ["test"])
    headers()[1].onPress()
    panel("jj-diff")
    assert.equal(lists()[0].count, openRows.count)
    const all = lists()[0].key
    assert.match(await reviewKey("k"), /Hunk 2\/2/)
    assert.equal(lists()[0].key, all)
    assert.equal(headers().length, 3)
    assert.deepEqual(shown(), ["old", "new", "extra", "test"])
    assert.ok(hasSplit())
    assert.match(await reviewKey("c"), /Hunk 2\/2/, "switching layouts keeps the current hunk")
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.match(await reviewKey("c"), /Hunk 2\/2/)
    assert.equal(headers().length, 3)
    assert.equal(calls.filter(c => c.endsWith("/diffContext")).length, 1)
    assert.equal(calls.filter(c => c.endsWith("/diff")).length, 1)
    await reviewKey("r")
    assert.equal(skeleton(), undefined, "a refresh keeps the cached diff visible")
    assert.equal(lists().length, 1)
    await reviewKey("r")
    await drain()
    assert.equal(calls.filter(c => c.endsWith("/diff")).length, 2)
    assert.doesNotMatch(panel("jj-diff"), /Hunk \d/, "a new patch clears the old counter")
    panels.get("jj-diff")!.onClose({ sessionId: s.id, instance: tab })
    filter.SetText("closed")
    filter.press("Escape")
    assert.equal(filter.Text(), "closed", "closed tabs disconnect filter shortcuts")

    const card = () => {
      controls.length = 0
      return JSON.stringify(cards.render(view, { language: "jello-diff",
        code: JSON.stringify({ path: "src/main.ts", scope: "pr", highlight: [35] }) }))
    }
    assert.match(card(), /Loading comparison/)
    await drain()
    assert.match(card(), /No newline at end of file/)
    assert.deepEqual(shown(), ["old", "new", "extra"])
    assert.equal(lists()[0].scrollToIndex, 3, "reveal the highlighted source line in split mode")
    controls.find(c => c.label === "Copy patch")!.onPress()
    assert.equal(copied.pop(), mainHeader + first + last)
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
    const bloodQuote = () => {
      controls.length = 0
      return JSON.stringify(cards.render(view, { language: "jello-quote",
        code: JSON.stringify({ path: "src/interaction.blood", line: 1, highlight: [1] }) }))
    }
    assert.match(bloodQuote(), /Loading source/)
    await drain()
    assert.match(bloodQuote(), /pub/)
    const bloodParts: Options[] = controls.find(c => c.parts?.some((p: Options) => p.text.trim() === "pub"))!.parts
    const bloodColor = (token: string) => bloodParts.find(p => p.text.trim() === token)!.color
    assert.notEqual(bloodColor("pub"), bloodColor("User"), "Blood excerpts get syntax colors")
    assert.equal(bloodColor("pub"), bloodColor("struct"))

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
    logOpens.length = 0
    focused = "prompt"
    commands.get("jj.log")!.run()
    tab = "stack"
    composerBlur!(false)
    assert.equal(tab, "stack", "don't reclaim focus after the user switches panels")
    logOpens.length = 0
    commands.get("jj.log")!.run()
    assert.deepEqual(logOpens, ["select"])
    const focusLog = () => panels.get("jj-log")!.onFocus({ sessionId: s.id, restored: false })
    focusLog()
    assert.match(log(), /Reading JJ log/)
    await drain()
    assert.equal(focused, "jello-log")
    composerBlur!(false)
    assert.deepEqual(logOpens, ["select", "open"], "activate the tab strip after moving focus off the composer")
    focusLog()
    assert.match(log(), /First revision.*Loading patch/)
    await drain()
    assert.equal(logCalls.length, 1, "activating the tab header doesn't refresh the log twice")
    assert.ok(!controls.find(c => c.key === "jello-log")!.keys.includes("ctrl+l"), "leave Ctrl+L to the composer")
    const buttons = controls.filter(c => ["Toggle preview (p)", "Jump to working copy", "New change (n)", "Revision actions"].includes(c.label))
    assert.equal(buttons.length, 4)
    assert.ok(buttons.every(c => c.w === buttons[0].w && c.h === buttons[0].h))
    assert.equal(buttons.find(c => c.label === "Toggle preview (p)")!.pressed, true)
    const selection = () => controls.filter(c => c.key === "selection" || c.key === "highlight").map(c => c.key)
    assert.deepEqual(selection(), ["highlight", "selection", "selection", "selection"])
    assert.equal(controls.find(c => c.key === "highlight")!.enter, "fade spring:0.15")
    assert.equal(controls.filter(c => c.onContextMenu && c.help).length, 0)
    const revisionMenu = () => {
      assert.equal(popover, "log-revision-actions")
      const start = controls.length
      popovers.get(popover)!.render(view)
      const nodes = controls.splice(start)
      menuItems = nodes.filter(c => c.role === "button")
      return nodes.find(c => c.key === popover)!
    }
    buttons.find(c => c.label === "Revision actions")!.onPress()
    await drain()
    assert.equal(focused, popover)
    const actions = revisionMenu()
    for (const k of ["d", "l", "y", "shift+y", "Space", "w", "r", "c", "n", "e", "Enter", "shift+b", "shift+s", "shift+g", "a"])
      assert.ok(actions.keys.includes(k), k)
    await actions.onKey({ keyName: "y" })
    assert.equal(copied.pop(), logRows[0].changeID)
    assert.equal(popover, "")
    await controls.filter(c => c.onContextMenu)[1].onContextMenu({ x: 1, y: 2 })
    await revisionMenu().onKey({ keyName: "shift+y" })
    assert.equal(copied.pop(), logRows[1].commitID)
    await controls.filter(c => c.onContextMenu)[2].onContextMenu({ x: 1, y: 2 })
    const immutable = revisionMenu()
    for (const title of ["Open diff", "Changed files", "Pin as comparison base", "New change", "Edit", "Describe", "Set bookmark"])
      assert.ok(!menuItems.some(c => c.label === title), title)
    assert.ok(menuItems.find(c => c.label === "Rebase onto…")!.disabled)
    await immutable.onKey({ keyName: "r" })
    assert.equal(popover, "log-revision-actions")
    for (const keyName of ["Home", "Enter"]) await revisionMenu().onKey({ keyName })
    assert.equal(copied.pop(), logRows[2].changeID)
    await controls.filter(c => c.onContextMenu)[0].onContextMenu({ x: 1, y: 2 })
    await revisionMenu().onKey({ keyName: "Escape" })
    assert.equal(popover, "")
    log()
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
    assert.equal(lists().length, 0, "an abandoned request can't mount a stale diff")
    await load()
    assert.match(log(), /2 files/)
    assert.deepEqual(shown(), ["contents of one.ts", "pub struct User {"])
    assert.deepEqual(numbers().map(c => c.key), ["no", "nn"], "deleted and added files each have one number column")
    const snapshot = () => controls.find(c => c.key?.startsWith("preview:"))!
    const second = snapshot()
    assert.doesNotMatch(second.enter, /fade/)
    assert.equal(second.exit, "none")
    assert.ok(second.key.includes(logRows[1].commitID))
    const split = () => controls.find(c => c.key === "log-preview")!
    const layout = () => controls.find(c => c.key?.startsWith("with-preview"))!
    const side = layout()
    const previewDoc = lists()[0].key
    await halfPages(key, log)
    assert.deepEqual(selection(), ["selection", "highlight", "selection", "selection"])
    assert.equal(split().dir, "horizontal")
    assert.equal(side.exit, "none")
    await key("shift+p")
    const below = layout()
    assert.equal(split().dir, "vertical")
    assert.notEqual(below.key, side.key, "switch the whole split without interpolating the divider")
    assert.equal(below.exit, "none")
    assert.equal(lists()[0].key, previewDoc)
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
    assert.equal(lists().length, 1)
    await key("j")
    assert.equal(delayed.size, 0)
    const beforeToggle = placements
    await key("p")
    assert.equal(placements, beforeToggle + 1)
    assert.equal(layout().key, side.key)
    assert.equal(split().onResize, undefined)
    assert.ok(controls.some(c => c.key === "split-first"), "preserve the native split's list path while hidden")
    assert.equal(snapshot(), undefined)
    assert.ok(!controls.find(c => c.key === "jello-log")!.keys.includes("ctrl+d"))
    assert.deepEqual(selection(), ["selection", "highlight", "selection", "selection"])
    controls.find(c => c.label === "Toggle preview (p)")!.onPress()
    log()
    assert.equal(placements, beforeToggle + 2)
    assert.equal(layout().key, side.key)
    assert.equal(split().dir, "horizontal")
    assert.equal(lists()[0].key, previewDoc)
    assert.equal(delayed.size, 0)
    const beforeDetail = placements
    assert.match(await key("l"), /Changed files/)
    assert.equal(placements, beforeDetail + 1, "swap the heading, list and shortcuts together on entry")
    const detail = snapshot().key
    const beforeMove = placements
    await key("j")
    assert.equal(snapshot().key, detail, "the revision heading stays in place between files")
    assertInstantFile()
    await key("k")
    assertInstantFile()
    assert.equal(placements, beforeMove + 2, "JJ Log switches files instantly in both directions")
    await key("j")
    await drain()
    log()
    assert.equal(path(), "interaction.blood")
    assert.deepEqual(numbers().map(c => c.key), ["nn"])
    const inset = controls.find(c => c.key === "bar")!.w + numbers()[0].w + controls.find(c => c.key === "code")!.pl
    assert.equal(inset, 37, "leave the rest of the preview width for code")
    await halfPages(key, log)
    assert.equal(path(), "interaction.blood")
    assert.deepEqual(shown(), ["pub struct User {"])
    const parts: Options[] = controls.find(c => c.key === "text" && c.parts)!.parts
    const color = (token: string) => parts.find(p => p.text.trim() === token)!.color
    assert.notEqual(color("pub"), color("User"), "Blood gets syntax colors even without server spans")
    const beforeBack = placements
    assert.match(await key("h"), /Revisions/)
    assert.equal(placements, beforeBack + 1, "remove file rows before showing the graph")
    assert.equal(lists()[0].key, previewDoc, "the full preview reuses the cached document")
    await key("p")
    const beforeFilesClick = placements
    controls.find(c => c.help === "Files")!.onPress()
    assert.match(log(), /Changed files/)
    assert.equal(placements, beforeFilesClick + 1, "opening Files and revealing the preview use one layout change")
    controls.find(c => c.label === "Back to log (h)")!.onPress()
    assert.match(log(), /Revisions/)
    assert.equal(placements, beforeFilesClick + 2)
    view.reducedMotion = true
    log()
    const beforeFiles = placements
    await key("l")
    await key("j")
    assertInstantFile()
    await key("h")
    assert.equal(placements, beforeFiles + 3, "reduced motion avoids remount fades in file detail")
    view.reducedMotion = false
    log()
    assert.equal(logCalls.length, 3)
    pause = new Promise<void>(resolve => { release = resolve })
    await key("k")
    const pending = load()
    assert.equal(snapshot().key, second.key)
    await load(0.185) // Slow-read timer.
    assert.match(log(), /Loading patch/)
    assert.equal(lists().length, 0)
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
    assert.equal(delayed.size, 0)
    assert.deepEqual(errors, [])

    const move = commands.get("session.move-local")!
    assert.equal(move.title, "Move session to local repository")
    assert.equal(move.requiresSession, true)
    assert.equal(move.enabled(), true)
    s.busy = true
    assert.equal(move.enabled(), false)
    await move.run()
    s.busy = false
    s.parentId = "ses_root"
    assert.equal(move.enabled(), false)
    await move.run()
    s.parentId = ""
    duringLocation = () => { location.kind = "home" }
    await move.run()
    assert.equal(move.enabled(), false)
    location.kind = "session"
    duringLocation = () => { s.busy = true }
    await move.run()
    s.busy = false
    duringLocation = undefined
    project.id = "different"
    await move.run()
    assert.match(errors.pop()!, /Could not verify/)
    project.id = "p"
    project.canonical = "/work"
    await move.run()
    assert.deepEqual(moves, [])
    project.canonical = "/main"
    await move.run()
    assert.deepEqual(moves, [{ method: "POST", path: "/api/session/ses_parent/move", directory: "/main", server: "remote", source: "/work" }])
    assert.equal(successes.at(-1), "Moved session to local repository")

    location.kind = "home"
    assert.ok(!commands.get("jj.log")!.requiresSession)
    commands.get("jj.log")!.run()
    assert.equal(dialog, "jj-log-home")
    const home = () => {
      controls.length = 0
      return JSON.stringify(dialogs.get("jj-log-home")!.render(view))
    }
    const press = async (keyName: string) => {
      const frame = controls.find(c => c.key === "jello-log")!
      assert.ok(frame.keys.includes(keyName), keyName)
      await frame.onKey({ keyName })
    }
    assert.match(home(), /Reading JJ log/)
    await drain()
    assert.match(home(), /one@  two@/)
    assert.ok(!controls.find(c => c.key === "jello-log")!.keys.includes("shift+x"))
    await press("j")
    home()
    await load()
    assert.match(home(), /2 files/)
    assert.equal(logCalls.at(-1)?.commitID, logRows[1].commitID)
    assert.equal(draftTabs.length, 0)
    const pickFromMenu = async () => {
      const frame = revisionMenu()
      const item = menuItems.find(c => c.label === menuChoice)
      if (item && !item.disabled) await item.onPress()
      else await frame.onKey({ keyName: "Escape" })
    }
    const chooseWorkspaceAction = async () => {
      home()
      await controls.filter(c => c.onContextMenu)[1].onContextMenu({ x: 1, y: 2 })
      await pickFromMenu()
      await drain()
    }
    confirm = false
    const beforeInspection = logCalls.filter(c => c.method === "log").length
    teardown = "make dev-down"
    await chooseWorkspaceAction()
    home()
    await drain()
    assert.equal(logCalls.filter(c => c.method === "log").length, beforeInspection)
    assert.equal(menuItems.filter(c => c.label.startsWith("Open workspace draft")).length, 2)
    assert.equal(menuItems.filter(c => c.label.startsWith("Cleanup Workspace")).length, 2)
    for (const title of ["Rebase onto…", "Git push", "Abandon"])
      assert.ok(menuItems.some(c => c.label === title && !c.disabled), title)
    assert.ok(!menuItems.some(c => c.label === "Diff against default branch" || c.label === "Commit working copy"))
    assert.match(cleanupBody, /ignored files.*Old \(archived\)/s)
    assert.match(cleanupBody, /make dev-down/)
    assert.match(cleanupBody, /permanently deletes all files.*vendor\/btorrent/s)
    assert.deepEqual(workspaceCalls.map(c => c.method), ["workspaceInspect"])
    assert.equal(workspaceCalls[0].root, "/two")
    home()
    await press("shift+x")
    assert.equal(workspaceCalls.length, 1)
    await pickFromMenu()
    assert.deepEqual(menuItems.map(c => c.label), ["Cleanup Workspace… · one", "Cleanup Workspace… · two"])
    assert.equal(workspaceCalls.at(-1)?.root, "/two")
    assert.equal(workspaceCalls.at(-1)?.method, "workspaceInspect")
    confirm = true
    for (blocker of ["active", "inbox", "/job", "/terminal", "/shell", "/pty"]) {
      await chooseWorkspaceAction()
      assert.equal(workspaceCalls.at(-1)?.method, "workspaceInspect")
      assert.ok(errors.pop())
    }
    blocker = "late"
    await chooseWorkspaceAction()
    assert.equal(workspaceCalls.at(-1)?.method, "workspaceMove")
    assert.equal(workspaceCalls.at(-2)?.method, "workspaceTeardown")
    assert.equal(workspaceCalls.at(-1)?.token, "torn-down")
    assert.equal(workspaceCalls.at(-1)?.deleteSubmodules, true)
    assert.match(errors.pop()!, /Sessions moved to main/)
    teardown = undefined
    blocker = ""
    await chooseWorkspaceAction()
    assert.deepEqual(workspaceCalls.slice(-3).map(c => c.method), ["workspaceInspect", "workspaceMove", "workspaceRemove"])
    assert.doesNotMatch(cleanupBody, /submodules/)
    assert.equal(workspaceCalls.at(-2)?.deleteSubmodules, undefined)
    assert.equal(workspaceCalls.at(-1)?.token, "moved")
    assert.match(home(), /Reading JJ log/)
    assert.ok(!controls.some(c => c.onContextMenu))
    await drain()
    dialogs.get(dialog)!.onDismiss()
    assert.equal(slots.has("home.main"), false)
    location.kind = "draft"
    controls.length = 0
    slots.get("new-session.composer.after")!.render(view, location)
    controls.find(c => c.text === "Choose worktree")!.onPress()
    assert.deepEqual(hostCommands, ["session.location.select"])
    controls.find(c => c.text === "JJ Log")!.onPress()
    home()
    await drain()
    draftTabs.push({ ...location, id: "original", active: true })
    composerText = "Keep my draft"
    const form = (id: string) => {
      assert.equal(dialog, id)
      controls.length = 0
      return JSON.stringify(dialogs.get(id)!.render(view))
    }
    const resumeLog = async () => {
      assert.equal(dialog, "jj-log-home")
      home()
      await drain()
      home()
      assert.equal(composerText, "Keep my draft")
      assert.equal(draftTabs.length, 1)
    }
    home()
    await press("j")
    home()
    await press("Enter")
    assert.match(form("message"), /Describe change/)
    assert.equal(controls.find(c => c.editor)!.editor.Text(), "Second revision")
    controls.find(c => c.text === "Cancel")!.onPress()
    await resumeLog()
    assert.equal(changes.length, 0, "cancel leaves the revision unchanged")
    await press("j")
    home()
    await press("Enter")
    await press("e")
    await press("a")
    assert.equal(dialog, "jj-log-home", "immutable revisions cannot be described")
    assert.equal(changes.length, 0)
    await press("k")
    home()
    const description = "New description"
    const reads = logCalls.filter(c => c.method === "log").length
    await press("Enter")
    form("message")
    controls.find(c => c.editor)!.editor.SetText(description)
    await controls.find(c => c.text === "Save")!.onPress()
    const secondTarget = { server: "remote", directory: "/work", commitID: logRows[1].commitID }
    assert.deepEqual(changes, [{ method: "describe", ...secondTarget, message: description }])
    await resumeLog()
    assert.equal(focused, "jello-log")
    assert.equal(logCalls.filter(c => c.method === "log").length, reads + 1)
    await press("shift+b")
    form("bookmark")
    await drain()
    form("bookmark")
    controls.find(c => c.editor)!.editor.SetText("draft-bookmark")
    form("bookmark")
    await controls.find(c => c.text === "Create bookmark")!.onPress()
    assert.deepEqual(changes.at(-1), { method: "setBookmark", ...secondTarget, name: "draft-bookmark" })
    await resumeLog()
    await press("shift+l")
    assert.match(form("log-revset"), /Workspaces/)
    dialogs.get(dialog)!.onDismiss()
    await resumeLog()
    confirm = false
    await press("a")
    await press("shift+g")
    assert.equal(changes.length, 2, "cancelling abandon and push sends no writes")
    confirm = true
    await press("shift+g")
    assert.deepEqual(changes.at(-1), { method: "gitPush", ...secondTarget })
    await resumeLog()
    await press("a")
    assert.deepEqual(changes.at(-1), { method: "abandon", ...secondTarget })
    await resumeLog()
    await press("e")
    assert.deepEqual(changes.at(-1), { method: "edit", ...secondTarget })
    await resumeLog()
    await press("c")
    form("message")
    await drain()
    assert.match(form("message"), /one.ts/)
    controls.find(c => c.editor)!.editor.SetText("From draft")
    form("message")
    await controls.find(c => c.text === "Commit")!.onPress()
    assert.deepEqual(changes.at(-1), { method: "commit", server: "remote", directory: "/work", message: "From draft" })
    await resumeLog()
    await press("shift+s")
    form("squash")
    await drain()
    form("squash")
    await controls.find(c => c.text === "Squash below")!.onPress()
    assert.deepEqual(changes.at(-1), { method: "squashBelow", server: "remote", directory: "/work",
      commitID: logRows[0].commitID, parentID: logRows[1].commitID, message: "Second revision\n\nFirst revision" })
    await resumeLog()
    await press("r")
    home()
    await press("End")
    home()
    await press("Enter")
    assert.equal(logCalls.at(-1)?.method, "logRebase")
    assert.equal(logCalls.at(-1)?.commitID, logRows[0].commitID)
    assert.equal(logCalls.at(-1)?.destinationID, logRows[2].commitID)
    await resumeLog()
    await press("j")
    home()
    assert.ok(controls.some(c => c.help === "New change (n)"))
    await press("n")
    assert.deepEqual(changes.at(-1), { method: "newChange", ...secondTarget })
    await resumeLog()
    assert.ok(controls.find(c => c.key === "jello-log")!.keys.includes("c"), "new selects the working copy")
    await press("j")
    home()
    frame = () => { tabFrames.shift()?.(); return 1 / 60 }
    await press("w")
    await drain()
    assert.equal(dialog, "")
    assert.equal(workspaceCalls.at(-1)?.commitID, logRows[1].commitID)
    assert.equal(draftTabs.length, 2)
    assert.equal(draftTabs[0].text, "Keep my draft")
    assert.equal(draftTabs[1].active, true)
    assert.equal(draftTabs[1].server, "remote")
    assert.equal(draftTabs[1].directory, "/new")
    assert.equal(location.directory, "/new")
    assert.equal(composerText, "Keep my draft")
    // Return to the original draft and choose one of two existing workspaces
    // on the same revision. This must never issue another workspaceCreate.
    draftTabs[1].active = false
    draftTabs[0].active = true
    location.directory = "/work"
    commands.get("jj.log")!.run()
    home()
    await drain()
    menuChoice = "Open workspace draft · one"
    const beforeOpen = workspaceCalls.length
    await chooseWorkspaceAction()
    assert.deepEqual(workspaceCalls.slice(beforeOpen), [{ method: "workspaceOpen", server: "remote",
      directory: "/work", root: "/one", name: "one", commitID: logRows[1].commitID }])
    assert.equal(location.directory, "/one")
    assert.equal(composerText, "Keep my draft")
    assert.equal(dialog, "")
    // Desktop 2.6.7 exposes the built-in server as "sidecar" through Route
    // and slot props, but as "local" through the tab list.
    draftTabs.forEach(t => { t.active = false })
    location = { kind: "draft", server: "sidecar", directory: "/work" }
    draftTabs.push({ ...location, server: "local", id: "local-original", active: true })
    controls.length = 0
    slots.get("new-session.composer.after")!.render(view, location)
    controls.find(c => c.text === "JJ Log")!.onPress()
    home()
    await drain()
    home()
    await press("w")
    await drain()
    assert.equal(location.directory, "/new", "the local workspace is selected automatically")
    assert.equal(draftTabs.at(-1)!.server, "local")
    assert.equal(draftTabs.at(-1)!.active, true)
    assert.equal(successes.at(-1), "Draft in new")
    assert.equal(composerText, "Keep my draft")
    assert.equal(dialog, "")
    assert.deepEqual(errors, [])

    // A genuinely different server still must not receive the draft text.
    tabServerOverride = "other"
    draftTabs.forEach(t => { t.active = t.id === "local-original" })
    location.directory = "/work"
    commands.get("jj.log")!.run()
    home()
    await drain()
    home()
    await press("w")
    await drain()
    assert.match(errors.pop()!, /Could not select it/)
    assert.equal(draftTabs.at(-1)!.active, false)
    assert.equal(location.directory, "/work")
    assert.equal(composerText, "Keep my draft")

    // The move event can reach the window before or after workspaceRemove.
    location = { kind: "session", server: s.serverId, directory: "/two" }
    menuChoice = "Cleanup Workspace… · two"
    duringRemoval = () => {
      assert.match(log(), /Cleaning up JJ workspace/)
      assert.ok(controls.some(c => c.indeterminate && c.label === "Cleaning up JJ workspace…"))
      assert.ok(!controls.some(c => c.onContextMenu))
    }
    for (selfCleanup of ["busy", "missing", "switched", "immediate", "delayed", "removed"]) {
      routed = { ...s, directory: "/two", busy: selfCleanup === "busy" }
      coldMain = selfCleanup === "immediate"
      const before: number = workspaceCalls.length
      focusLog()
      log()
      await drain()
      log()
      assert.equal(controls.find(c => c.key?.startsWith("log-rows:"))!.scrollToIndex, 1)
      await controls.find(c => c.onContextMenu)!.onContextMenu({ x: 1, y: 2 })
      await pickFromMenu()
      assert.ok(!menuItems.some(c => c.label === "Cleanup Workspace… · default"))
      log()
      if (selfCleanup === "immediate") {
        await key("j")
        log()
        await key("shift+x")
      } else {
        await controls.filter(c => c.onContextMenu)[1].onContextMenu({ x: 1, y: 2 })
        await pickFromMenu()
      }
      if (selfCleanup === "busy") {
        assert.equal(menuItems.find(c => c.label === menuChoice)?.disabled, true)
        assert.equal(workspaceCalls.length, before)
        continue
      }
      if (selfCleanup !== "immediate") assert.ok(menuItems.some(c => c.label === menuChoice && !c.disabled))
      if (selfCleanup === "missing") {
        assert.deepEqual(workspaceCalls.slice(before).map(c => c.method), ["workspaceInspect"])
        assert.match(errors.pop()!, /verify this session/)
        continue
      }
      assert.match(cleanupBody, /This session will move to \/work/)
      if (selfCleanup === "switched") {
        assert.deepEqual(workspaceCalls.slice(before).map(c => c.method), ["workspaceInspect", "workspaceMove"])
        assert.match(errors.pop()!, /Sessions moved to main.*Location changed/)
        routed = s
        log()
        await drain()
        continue
      }
      assert.deepEqual(workspaceCalls.slice(before).map(c => [c.method, c.server, c.directory]), [
        ["workspaceInspect", "remote", "/work"], ["workspaceMove", "remote", "/work"], ["workspaceRemove", "remote", "/work"],
      ])
      assert.equal(successes.at(-1), "Removed workspace two")
      if (selfCleanup === "delayed") {
        assert.match(log(), /Moving session to main.*\/work/)
        assert.ok(controls.some(c => c.indeterminate))
      }
      routed = s
      assert.match(log(), /Restoring revision in JJ log/)
      await drain()
      log()
      if (selfCleanup !== "immediate") {
        await drain()
        log()
        assert.ok(logCalls.at(-1)?.revset.includes(`commit_id(${logRows[1].commitID})`))
      }
      await key("shift+y")
      assert.equal(copied.at(-1), logRows[selfCleanup === "removed" ? 0 : 1].commitID)
      assert.deepEqual(errors, [])
    }
    duringRemoval = undefined
    const cleanupCommand = commands.get("jj.cleanup-workspace")!
    assert.equal(cleanupCommand.requiresSession, true)
    const beforeCommand = workspaceCalls.length
    for (const state of [{ busy: true }, { parentId: "ses_other" }, { projectId: "global" }, { projectId: "" }]) {
      routed = { ...s, directory: "/two", ...state }
      assert.equal(cleanupCommand.enabled(), false)
      await cleanupCommand.run()
    }
    selfCleanup = "immediate"
    routed = { ...s, directory: "/two" }
    assert.equal(cleanupCommand.enabled(), true)
    assert.equal(workspaceCalls.length, beforeCommand)
    confirm = false
    await cleanupCommand.run()
    assert.match(cleanupBody, /This session will move to \/work/)
    assert.deepEqual(workspaceCalls.slice(beforeCommand).map(c => c.method), ["workspaceResolve", "workspaceInspect"])
    confirm = true
    await cleanupCommand.run()
    assert.deepEqual(workspaceCalls.slice(-4).map(c => [c.method, c.directory]), [
      ["workspaceResolve", "/two"], ["workspaceInspect", "/work"], ["workspaceMove", "/work"], ["workspaceRemove", "/work"],
    ])
    assert.equal(routed, s)
    selfCleanup = ""
    const beforeRow = workspaceCalls.length
    assert.equal(cleanupMenu.title, "Cleanup Workspace…")
    assert.equal(cleanupMenu.when(sessionRow.id), true)
    assert.equal(cleanupMenu.when("missing"), false)
    sessionRow.busy = true
    assert.equal(cleanupMenu.enabled(sessionRow.id), false)
    await cleanupMenu.run(sessionRow.id)
    assert.equal(workspaceCalls.length, beforeRow)
    sessionRow.busy = false
    confirm = false
    await cleanupMenu.run(sessionRow.id)
    assert.deepEqual(workspaceCalls.slice(beforeRow).map(c => c.method), ["workspaceResolve", "workspaceInspect"])
    assert.match(cleanupBody, /^\/two\nRevision bbbbbbbbbbbb/)
    confirm = true
    await cleanupMenu.run(sessionRow.id)
    assert.deepEqual(workspaceCalls.slice(-4).map(c => [c.method, c.directory]), [
      ["workspaceResolve", "/two"], ["workspaceInspect", "/work"], ["workspaceMove", "/work"], ["workspaceRemove", "/work"],
    ])
    assert.equal(routed, s)
    assert.deepEqual(errors, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
