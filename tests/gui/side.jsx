import { createMemo, createSignal, For, Show } from "solid-js"
import { render } from "solid-js/web"
import { setupSide } from "../../src/features/side/gui"
import { familyTree, member } from "../../src/features/side/model"
import { testHost as ctx } from "./sdk"
import "../../src/features/side/style.css"

// Disposable desktop adapter. Exercise production registrations, queries,
// routing, recovery and handoffs without a host account or a model.
const directory = "/fixture"
const project = { id: "project" }
const [current, route] = createSignal()
const [panel, setPanel] = createSignal(false)
const [infos, setInfos] = createSignal({})
const links = new Map()
const history = new Map()
const receipts = []
const dismissed = new Set()
const draft = new Map()
const recoveries = new Map()
const registrations = {}
const log = []
const flags = { slow: false, failLink: false, failPrompt: false, failArchive: false }
const [pills, setPills] = createSignal({ create: true, children: true, back: true, relay: true })
function change(id, patch) {
  setInfos(all => ({ ...all, [id]: { ...all[id], ...patch } }))
}
function add(id, title, source) {
  change(id, { id, title, projectID: project.id, location: { directory }, time: { updated: Object.keys(infos()).length },
    fork: source ? { sessionID: source } : undefined })
  history.set(id, [{ type: "user", id: id + "-inherited", text: "Inherited content" }])
  draft.set(id, { text: "", chips: new Map() })
  return infos()[id]
}
function link(child, parent) {
  links.set(child, { child, parent, boundary: history.get(child)[0].id, fresh: false, count: 0 })
}
const row = id => member(id, infos()[id], links.get(id)?.parent)
const children = id => [...links.values()].filter(l => l.parent === id).map(l => row(l.child))
const server = {
  id: "mock", connected: true,
  data: {
    listen: () => () => {},
    session: { get: id => infos()[id], missing: () => false, status: id => infos()[id]?.status ?? "idle" },
  },
  client: {
    session: {
      get: async ({ sessionID }) => infos()[sessionID],
      active: async () => ({}),
      inbox: { list: async () => [] },
      message: { get: async ({ sessionID, messageID }) => {
        const found = history.get(sessionID).find(m => m.id === messageID)
        if (!found) throw { _tag: "MessageNotFoundError" }
        return found
      } },
      fork: async ({ sessionID }) => {
        log.push("fork:" + sessionID)
        if (flags.slow) await new Promise(resolve => { flags.finishFork = resolve })
        return add(`child-${history.size}`, "Native fork", sessionID)
      },
      update: async ({ sessionID, title, archived }) => {
        if (archived && flags.failArchive) throw new Error("Offline")
        change(sessionID, archived ? { time: { updated: 999, archived: 999 } } : { title })
      },
      prompt: async ({ sessionID, id, text }) => {
        log.push("send:" + sessionID + ":" + text)
        history.get(sessionID).push({ id, type: "user", text })
        if (flags.failPrompt) throw new Error("Lost acknowledgement")
      },
    },
    message: { list: async ({ sessionID, limit }) => {
      log.push(`history:${sessionID}:${limit}`)
      return { data: history.get(sessionID).toReversed().slice(0, limit), cursor: {} }
    } },
    rpc: () => ({
      events: { on: () => () => {} },
      neighbors: async ({ sessionID }) => {
        log.push("neighbors:" + sessionID)
        const link = links.get(sessionID)
        return { sessionID, projectID: project.id, sideIDs: [...links.keys()], link, parent: link && row(link.parent), children: children(sessionID),
          inbox: receipts.some(r => r.parent === sessionID && !dismissed.has(r.id)) }
      },
      sessions: async () => {
        log.push("sessions")
        return { rows: Object.keys(infos()).map(row) }
      },
      family: async ({ sessionID }) => ({
        link: links.get(sessionID), latest: receipts.find(r => r.source === sessionID),
        members: familyTree(sessionID, [...links.values()]).map(m => ({ ...row(m.id), depth: m.depth })),
      }),
      link: async input => {
        if (flags.failLink) throw new Error("Offline")
        links.set(input.child, input)
      },
      accept: async receipt => { receipts.unshift(receipt); return receipt },
      dismiss: async ({ sessionID, source, to }) => {
        dismissed.add(receipts.find(r => r.parent === sessionID && r.source === source && r.to === to).id)
        return true
      },
      clearInbox: async ({ sessionID }) => {
        receipts.filter(r => r.parent === sessionID).forEach(r => dismissed.add(r.id))
        return true
      },
      inbox: async ({ sessionID }) => {
        log.push("inbox:" + sessionID)
        return { receipts: receipts.filter(r => r.parent === sessionID && !dismissed.has(r.id)) }
      },
    }),
  },
}
function navigate(id) {
  setPanel(false)
  route({ id, key: `mock\n${id}`, server, project, directory, visit: {} })
}
const screen = { composer: {
  text: () => draft.get(current().id).text,
  insert: text => { draft.get(current().id).text += text },
  attach: part => draft.get(current().id).chips.set(part.commentID, part),
  quotable: () => true, focus() {},
} }
Object.assign(ctx, {
  id: "jello", sessions: { current }, screen: { current: () => screen },
  servers: { list: () => ["mock", "mock-remote", "other"] },
  add: (registry, value) => (registrations[registry] ??= []).push(value),
  tabs: { open: ({ id }, { focus }) => { log.push(`open:${id}:${focus}`); if (focus) navigate(id) } },
  layout: { open: () => setPanel(true), toggle: () => setPanel(!panel()), state: () => panel() ? "visible" : "closed" },
  toast: { show: ({ title }) => { log.push(title); return { dismiss() {} } } },
  dialogs: { confirm: async () => true },
  stores: {
    sidePills: { get value() { return pills() } },
    sideRecovery: ({ id }) => {
      if (!recoveries.has(id)) {
        const [value, set] = createSignal({})
        recoveries.set(id, { ready: () => true, get value() { return value() }, set })
      }
      return recoveries.get(id)
    },
  },
})
Object.assign(ctx.ui, {
  Button: p => <button disabled={p.disabled} onClick={p.onClick}>{p.children}</button>,
  Tooltip: p => p.children,
})
add("root", "Parent")
draft.get("root").text = "Unrelated parent draft"
draft.get("root").chips.set("attachment", "image.png")
add("other", "Ordinary fork", "root")
for (let n = 1; n <= 10; n++) {
  add("q" + n, "Question " + n, "root")
  link("q" + n, "root")
}
add("grand", "Nested", "q10")
link("grand", "q10")
navigate("root")
const run = (name, text) => registrations.command.map(f => f()).find(c => c.slash.name === name).run(text)
window.sideTest = { flags, log, navigate, current, change, draft, run, receipts, setPills, history }
render(() => {
  setupSide(ctx)
  const props = { get session() { return current() }, screen, active: true }
  return <main>
    <For each={registrations.style.filter(style => typeof style === "function")}>{style =>
      <style>{style()}</style>}
    </For>
    <details>
      <summary>Native sidebar fixture</summary>
      <button onClick={() => setPills(old => ({ ...old, hideInSidebar: old.hideInSidebar === false }))}>Toggle filter</button>
      <For each={["root", "other", "q10", "grand", "q100"]}>{id =>
        <div data-titlebar-tab-slot="" data-orientation="vertical">
          <a data-titlebar-tab-link="" href={`/server/bW9jaw/session/${id}`}>{id}</a>
        </div>}
      </For>
      <div data-titlebar-tab-slot="" data-orientation="horizontal">
        <a data-titlebar-tab-link="" href="/server/bW9jaw/session/q10">Horizontal</a>
      </div>
      <div data-titlebar-tab-slot="" data-orientation="vertical">
        <a data-titlebar-tab-link="" href="/server/b3RoZXI/session/q10">Other server</a>
      </div>
      <div data-slot="sidebar-inbox">
        <button data-slot="sidebar-inbox-item">Draft</button>
        <For each={["root", "other", "q10", "q100"]}>{id =>
          <button data-slot="sidebar-inbox-item" data-focus-key={`inbox:mock\0${id}`}>{id}</button>}
        </For>
        <button data-slot="sidebar-inbox-item" data-focus-key={"inbox:mock-remote\0q10"}>Shared prefix</button>
        <div data-slot="sidebar-inbox-working">
          <button data-slot="sidebar-inbox-item" data-focus-key={"inbox:mock\0grand"}>Working</button>
        </div>
      </div>
    </details>
    <h1>{infos()[current().id].title}</h1>
    {registrations.slot[0].render(props)}
    <button onClick={() => run("sessions")}>/sessions</button>
    <div>
      <For each={registrations["composer-pill"]}>{pill => {
        const view = createMemo(() => pill.show(props))
        const [menu, show] = createSignal(false)
        return <Show when={view()}>{v => <>
          <button aria-label={v().title} data-tone={v().tone} onClick={() => v().rows ? show(!menu()) : v().run?.()}>{v().label}</button>
          <Show when={menu()}><For each={v().rows}>{item =>
            <button onClick={() => { show(false); item.run() }}>{item.label}</button>}
          </For></Show>
        </>}</Show>
      }}</For>
    </div>
    <Show when={panel()}><aside>{registrations.panel[0].render(props)}</aside></Show>
  </main>
}, document.getElementById("app"))
