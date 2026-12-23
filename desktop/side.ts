import ui = require("@rune/ui")
import { archive, familyFor, inboxFor, registerSide, relay, retryInitial, startSide } from "../src/features/side/actions"
import { inheritance, pillLimit, relayBlock, sessionTree, type InboxPage, type Link, type Neighbors,
  type Receipt, type SessionsPage } from "../src/features/side/model"
import { button, feedback, hint, scope, type Host } from "./host"
import { sideSource } from "./transport"
import { small, tool, toolSize } from "./controls"
import { revisionAge } from "../src/features/jj/diff/time"

interface Recovery {
  server: string
  directory: string
  text: string
  promptID: string
  child?: string
  link?: Link
  linked?: boolean
}

export function setupSide(h: Host) {
  const { ctx, prefs } = h
  const { Sessions, Store, Layout, Toast, System, Dialog, Composer, Server } = ctx.services
  const active = () => {
    const s = Sessions.Routed()
    return s && !s.parentId ? s : undefined
  }
  const recovery = Store.SessionValue<Recovery | null>("recovery", null)
  const saved = (s: Session) => {
    const r = recovery.Get(s.id)
    return r?.server === s.serverId && r.directory === s.directory ? r : undefined
  }
  const changed = ctx.CreateSignal()
  let inbox = ""
  let cursors: string[] = []
  let expanded = ""
  let actions = ""
  function show(s: Session, receipts = false) {
    if (!h.current(s)) return
    inbox = receipts ? scope(s) : ""
    cursors = []
    expanded = ""
    changed.Fire()
    Layout.OpenPanel("side-chats", { sessionId: s.id })
  }
  const owned = new Set<string>()
  function mark(ids: string[]) {
    if (!prefs.Get().hide) return
    for (const id of ids) if (!owned.has(id)) {
      Sessions.SetOwner(id, { hideFromList: true, badge: "Side chat" })
      owned.add(id)
    }
  }
  prefs.Changed.Connect(() => {
    if (!prefs.Get().hide) {
      for (const id of owned) Sessions.SetOwner(id)
      owned.clear()
    }
    const s = active()
    if (s) h.invalidate(s, "side:neighbors")
  })
  function neighbors(s: Session) {
    return h.read(s, "side:neighbors", async () => {
      const data = await h.rpc<Neighbors>(s, "jello.side", "neighbors", { sessionID: s.id })
      if (data.sessionID !== s.id || (s.projectId && data.projectID !== s.projectId)) throw new Error("Project changed.")
      if (h.current(s)) mark(data.sideIDs ?? data.children.map(c => c.id))
      return data
    }, 20)
  }
  Server.OnEvent("rpc.jello.side").Connect(() => {
    const s = active()
    if (s) h.invalidate(s, "side:")
  })
  const act = (s: Session, title: string, work: () => Promise<void>) => h.act(s, title, work, "side:")
  async function fork(s: Session, text = "", freshParent?: string) {
    if (saved(s) || h.working(s)) {
      if (text) {
        if (!Composer.Text()) Composer.InsertText("/side " + text)
        else System.CopyText(text)
        Toast.Info("Question not sent", "A side chat is pending. Recover it in Sessions.")
      }
      return show(s)
    }
    await act(s, "Opening side chat…", async () => {
      const input: Recovery = { server: s.serverId, directory: s.directory, text, promptID: "msg_" + System.RandomId() }
      const save = (patch: Partial<Recovery>) => recovery.Set(s.id, { ...Object.assign(input, patch) })
      if (text) save({})
      try {
        await startSide(sideSource(h, s), {
          text, freshParent, promptID: input.promptID,
          created: child => save({ child: child.id }),
          beforeLink: link => save({ link }),
          linked: link => { save({ linked: true }); mark([link.child]) },
          ready: child => { h.visit(s, child.id) },
          renameFailed: () => Toast.Error("Could not name the side chat"),
        })
        recovery.Set(s.id, null)
      } catch (error) {
        if (saved(s)) {
          show(s)
          Toast.Info("Side chat interrupted", "Open /sessions in the original chat to recover.")
        }
        throw error
      }
    })
  }
  const handoff = (s: Session, finish = false) => act(s, "Relaying new work…", async () => {
    const source = sideSource(h, s)
    const receipt = await relay(source, async body => h.current(s) &&
      await Dialog.ConfirmAsync({ title: "Review Relay", body, confirmLabel: "Relay" }) && h.current(s))
    if (!receipt) return
    Toast.Success("Saved in parent Relay inbox", "Choose Attach Relay in the parent to include it in a draft.")
    if (finish) {
      await archive(source, [s.id])
      if (h.current(s)) h.visit(s, receipt.parent)
    }
  })
  ctx.AddCommand({ id: "side.new", title: "New Side Chat", group: "Session", section: "session",
    requiresSession: true, bind: "mod+alt+n", editable: true, slash: { name: "side", arguments: true },
    enabled: () => !!active(), run(text) {
      const s = active()
      if (s) return fork(s, text?.trim())
    } })
  ctx.AddCommand({ id: "side.sessions", title: "Toggle Sessions", group: "Session", section: "session",
    slash: { name: "sessions" }, requiresSession: true, run() { inbox = ""; changed.Fire(); Layout.TogglePanel("side-chats") } })

  function pill(id: string, get: (s: Session, data?: Neighbors) => ComposerPillView | undefined,
    run?: (s: Session, data?: Neighbors) => unknown) {
    ctx.AddComposerPill({ id: "side." + id, show(props) {
      const s = active()
      if (!s || s.id !== props.sessionId) return
      return get(s, neighbors(s).data)
    }, run: run ? props => {
      const s = active()
      if (s && s.id === props.sessionId) run(s, neighbors(s).data)
    } : undefined })
  }
  pill("back", (_, n) => prefs.Get().back && n?.parent ? { label: "Back · " + n.parent.title, title: "Back to " + n.parent.title, icon: "arrow-left" } : undefined,
    (s, n) => n?.parent && !n.parent.missing ? h.visit(s, n.parent.id) : show(s))
  pill("create", s => prefs.Get().create ? { label: h.working(s) || (saved(s) ? "Recover side chat" : "Side chat"),
    icon: saved(s) ? "warning" : "plus", tone: saved(s) ? "warning" : undefined,
    title: "New side chat · shared files, separate draft" } : undefined, s => fork(s))
  for (let i = 0; i < pillLimit; i++) pill("child." + i, (s, n) => {
    const child = n?.children[i]
    if (!prefs.Get().children || !child) return
    const live = Sessions.Get(child.id, s.serverId)
    const busy = live?.busy ?? child.busy
    return { label: live?.title || child.title, title: `${live?.title || child.title} · ${busy ? "Running" : child.failed ? "Failed" : "Ready"}`,
      icon: busy ? "status-active" : child.failed ? "circle-exclamation" : "circle-check",
      tone: busy ? "warning" : child.failed ? "danger" : "success" }
  }, (s, n) => { if (n?.children[i]) h.visit(s, n.children[i].id) })
  pill("more", (_, n) => prefs.Get().children && n && n.children.length > pillLimit
    ? { label: `+${n.children.length - pillLimit} more` } : undefined, s => show(s))
  pill("relay", (s, n) => prefs.Get().relay && n?.parent && !n.parent.missing && !n.parent.archived
    ? { label: "Relay", title: `Relay to ${n.parent.title}`, icon: "arrow-undo-down",
      rows: s.busy || h.working(s) ? [{ id: "wait", label: h.working(s) || "Wait for this side chat to finish" }] : [
      { id: "save", label: "Relay to parent", icon: "arrow-undo-down", run: () => handoff(s) },
      { id: "finish", label: "Relay & archive", icon: "archive", run: () => handoff(s, true) },
    ] } : undefined)
  pill("inbox", (_, n) => prefs.Get().relay && n?.inbox ? { label: "Relay inbox", icon: "outline-quote" } : undefined,
    s => show(s, true))
  ctx.AddSlot({ id: "side-header", at: "session.header", render(_view, props) {
    const s = active()
    if (!s || s.id !== props.sessionId) return
    const data = neighbors(s).data
    const link = data?.link
    if (!link) return
    const details = { icon: "branch-out", size: "small", variant: "ghost-muted", label: "Side chat details",
      help: `${inheritance(link)} · Parent: ${data.parent?.title ?? "Unavailable"} · ${data.parent?.directory === s.directory ? "Shared files" : "Check parent directory"}`,
      onPress: () => show(s) } as const
    return props.compact ? ui.iconButton({ ...details, ...toolSize })
      : ui.button({ ...details, text: link.boundary ? "Side chat · Inherited history" : "Fresh side chat" })
  } })

  function recover(s: Session, r: Recovery) {
    const clear = () => recovery.Set(s.id, null)
    return ui.col({ w: "full", gap: 6, pad: 8, fill: "surface-1" }, [
      ui.text("Recover side chat", { weight: "semibold" }),
      r.text && hint(r.text), r.text && button("Copy input", () => System.CopyText(r.text)),
      r.child && button("Open existing child", () => h.visit(s, r.child!)),
      r.link && button("Retry in existing child", () => act(s, "Retrying…", async () => {
        const source = sideSource(h, s)
        if (!r.linked) await registerSide(source, r.link!)
        if (r.text) await retryInitial(source, r.link!.child, r.promptID, r.text)
        clear()
        h.visit(s, r.link!.child)
      })),
      button("Dismiss", clear),
    ])
  }
  function details(r: Receipt, latest = false) {
    const open = expanded === r.id
    const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`
    return ui.col({ w: "full", gap: 4 }, [
      ui.row({ w: "full", gap: 5, py: 4, onPress: () => { expanded = open ? "" : r.id; changed.Fire() } }, [
        ui.icon(open ? "chevron-down" : "chevron-right", { size: 14, color: "text-weak" }),
        ui.col({ grow: 1, minW: 0, gap: 2 }, [
          ui.text(`${latest ? "Latest relay · " : ""}${revisionAge(new Date(r.created).toISOString())} · ${r.mode}${r.previous ? " · Incremental" : ""} · ${count(r.count, "message")} · ${count(r.files.length, "file")}`,
            { size: 11, wrap: true, color: r.mode === "truncated" ? "status-warning" : "text-weak" }),
          !open && ui.text(r.summary.slice(0, 160), { size: 12, truncate: true }),
        ]),
      ]),
      open && ui.frame({ ml: 6, pl: 12, gap: 4, border: "border-weak", borderSides: [0, 0, 0, 1] }, [
        ui.text(r.summary, { selectable: true, wrap: true, size: 12 }),
        ...r.files.map(path => ui.text(path, { mono: true, size: 11, wrap: true })),
      ]),
    ])
  }
  const linkTo = (s: Session, id: string, title: string) => ui.row({ align: "center", gap: 5, grow: 1, minW: 0,
    help: title, onPress: () => h.visit(s, id) }, [
    ui.text(title, { truncate: true, size: 12, shrink: true, color: "text-interactive" }),
    ui.icon("arrow-up-right", { size: 14, color: "text-interactive" }),
  ])
  function receipts(s: Session) {
    const after = cursors[cursors.length - 1]
    const q = h.read<InboxPage>(s, "side:inbox:" + (after || ""), old => inboxFor(sideSource(h, s), after, old), after ? 0 : 15)
    const dismiss = (r?: Receipt) => act(s, "Updating inbox…", async () => {
      if (!r && !await Dialog.ConfirmAsync({ title: "Clear all pages of the Relay inbox?", destructive: true })) return
      await h.rpc(s, "jello.side", r ? "dismiss" : "clearInbox",
        { sessionID: s.id, ...(r && { source: r.source, to: r.to }) })
      if (!r) cursors = []
      else if (q.data?.receipts.length === 1) cursors.pop()
      changed.Fire()
    })
    const list = q.data?.receipts ?? []
    const busy = !!h.working(s) || q.pending
    return ui.col({ w: "full", gap: 6, scrollY: true, grow: 1 }, [
      ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
        ui.text("Relay inbox", { size: 12, weight: "semibold" }),
        !!(list.length || after || q.data?.next) && button("Clear inbox", () => dismiss(), busy),
        ...(after || q.data?.next ? [
          button("Newer", () => { cursors.pop(); changed.Fire() }, !after || busy),
          small(`Page ${cursors.length + 1}`),
          button("Older", () => { cursors.push(q.data!.next!); changed.Fire() }, !q.data?.next || busy),
        ] : []),
      ]),
      feedback(q, "Reading Relay inbox…"),
      q.data && !list.length && hint(after || q.data.next ? "No relays on this page." : "Relay inbox is empty."),
      !!list.length && hint("Attach Relay adds a quote to your draft. Nothing is sent automatically."),
      ...list.map(r => ui.frame({ w: "full", pt: 10, gap: 6, border: "border-weak", borderSides: [1, 0, 0, 0] }, [
        ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
          linkTo(s, r.source, Sessions.Get(r.source, s.serverId)?.title || r.source),
          ui.button({ text: "Attach Relay", icon: "outline-quote", size: "small", onPress: () => {
          if (s.id !== r.parent || !h.current(s) || !Composer.Quotable()) return Toast.Info("Switch to the parent composer.")
          Composer.AttachQuote({ text: r.summary, label: "Relay", source: `Side chat ${r.source} · background only`, focus: true })
          Toast.Success("Relay attached to this draft")
        } }), button("Dismiss", () => dismiss(r), busy)]),
        details(r),
      ])),
    ])
  }

  let pages: SessionsPage[] = []
  let project = ""
  ctx.AddPanel({ id: "side-chats", title: "Sessions", description: "", icon: "bullet-list", render(_view, props) {
    const s = active()
    if (!s || s.id !== props.sessionId || !props.active) return
    changed.Version()
    const busy = !!h.working(s)
    const r = saved(s)
    const inboxOpen = inbox === scope(s)
    const header = (loading = false) => ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
      ui.button({ text: "Side chat", size: "small", icon: "plus", disabled: busy, onPress: () => fork(s) }),
      ui.button({ text: inboxOpen ? "Show sessions" : "Relay inbox", icon: "outline-quote", variant: "ghost-muted",
        size: "small", onPress: () => show(s, !inboxOpen) }),
      ui.box({ grow: 1 }), busy ? small("Working…") : loading && small("Loading…"),
    ])
    if (inboxOpen) return ui.col({ w: "full", h: "full", px: 12, py: 10, gap: 6 }, [header(), receipts(s)])
    const family = h.read(s, "side:family", () => familyFor(sideSource(h, s)), 20)
    const list = (cursor?: string) => h.rpc<SessionsPage>(s, "jello.side", "sessions", cursor ? { cursor } : {})
    const sessions = h.read(s, "side:sessions", () => list(), 30)
    if (project !== scope(s)) { project = scope(s); pages = [] }
    const next = (pages[pages.length - 1] ?? sessions.data)?.next
    const members = family.data?.members ?? []
    const rows = sessionTree([...(sessions.data?.rows ?? []), ...pages.flatMap(p => p.rows)].filter(m => !m.archived && !m.missing), members)
    const ids = members.filter(m => !m.missing && !m.archived).map(m => m.id)
    const link = family.data?.link
    const parent = members.find(m => m.id === link?.parent)
    const other = !!parent?.directory && parent.directory !== s.directory
    const reason = s.busy ? "Wait for this side chat to finish." : family.data && relayBlock(family.data)
    const disabled = busy || !!reason
    const familyOpen = actions === scope(s)
    const archiveIDs = (targets: string[]) => act(s, "Archiving…", async () => {
      if (await Dialog.ConfirmAsync({ title: targets.length > 1 ? `Archive all ${targets.length} family sessions?` : "Archive this session?",
        destructive: true, confirmLabel: "Archive" }) && h.current(s)) await archive(sideSource(h, s), targets)
    })
    return ui.col({ w: "full", h: "full", gap: 6, px: 12, py: 10, scrollY: true }, [
      header(sessions.pending || family.pending), !busy && r && recover(s, r),
      family.error && feedback(family, ""), sessions.error && feedback(sessions, ""),
      !!rows.length && ui.virtualList({ w: "full", h: Math.min(30 * rows.length, Math.max(90, props.height * 0.6)),
        count: rows.length, estimatedRowHeight: 30, scrollToIndex: rows.findIndex(m => m.id === s.id),
        version: JSON.stringify([scope(s), changed.Version(), family.version, sessions.version, busy, props.width, s.version]), rowKey: i => rows[i].id,
        renderRow: i => {
          const row = rows[i]
          const live = Sessions.Get(row.id, s.serverId)
          const running = live?.busy ?? row.busy
          const selected = row.id === s.id
          const status = row.missing ? "Unavailable" : row.archived ? "Archived" : running ? "Running" : row.failed ? "Failed" : "Ready"
          return ui.row({ h: 30, w: "full", align: "center", pl: Math.min(props.width * 0.35, row.depth * 14), pr: 4, gap: 6,
            radius: 6, hoverGroup: true, hover: "surface-hover", selected }, [
            ui.row({ grow: 1, minW: 0, gap: 5, align: "center", pad: 6, help: `${row.title} · ${status}\n${row.directory}`,
              onPress: () => { if (!selected && !row.missing) h.visit(s, row.id) } }, [
              ui.box({ w: 7, h: 7, radius: 4, mr: 3, fill: row.missing || row.archived ? "text-weak"
                : running ? "status-warning" : row.failed ? "status-danger" : "status-success" }),
              !!row.parent && ui.icon("branch-out", { size: 14 }),
              ui.text(live?.title || row.title, { grow: 1, minW: 0, truncate: true, size: 12,
                weight: row.unread && !selected ? "semibold" : "regular", color: selected || row.unread ? "text-strong" : "text-base" }),
              row.fork && !row.parent && small("Fork"), !!row.parent && !row.depth && small("Side chat"),
              row.archived && small("Archived"), !!row.directory && row.directory !== s.directory && small("Other directory", "status-warning"),
            ]),
            ids.includes(row.id) && ui.row({ revealOnHover: true }, [
              tool("archive", `Archive only ${row.title}`, () => archiveIDs([row.id]), busy || running),
            ]),
          ])
        } }),
      next && button("Load older sessions", () => h.act(s, "Loading sessions…", async () => {
        const page = await list(next)
        if (project === scope(s)) { pages.push(page); changed.Fire() }
      }, "side:page"), busy),
      link && ui.frame({ w: "full", pt: 10, gap: 6, border: "border-weak", borderSides: [1, 0, 0, 0] }, [
        ui.row({ w: "full", align: "center", gap: 6 }, [
          ui.text("Parent", { weight: "semibold", size: 12 }),
          parent && !parent.missing ? linkTo(s, parent.id, parent.title) : hint("Unavailable"),
        ]),
        hint(`${inheritance(link)}${parent?.directory ? other ? " · Different directories" : " · Shared files" : ""}`),
        other && hint("Relay won’t copy your edits to the parent checkout.", "status-warning"),
        ui.row({ gap: 6, wrap: true }, [
          ui.button({ text: "Relay", icon: "arrow-undo-down", size: "small", disabled, onPress: () => handoff(s) }),
          ui.button({ text: "Relay & archive", size: "small", disabled, onPress: () => handoff(s, true) }),
        ]),
        hint(reason || "Saves new work in the parent’s inbox. Attach it there to include it in a prompt."),
        family.data?.latest && details(family.data.latest, true),
      ]),
      (!!link || ids.length > 1) && ui.col({ w: "full", gap: 6 }, [
        ui.row({ align: "center", gap: 4, py: 4, onPress: () => { actions = familyOpen ? "" : scope(s); changed.Fire() } }, [
          ui.icon(familyOpen ? "chevron-down" : "chevron-right", { size: 13, color: "text-weak" }), small("Family actions"),
        ]),
        familyOpen && link && button("Start fresh sibling", () => fork(s, "", link.parent), busy || !ids.includes(link.parent)),
        familyOpen && link && hint("Same parent, no inherited messages. This chat stays available."),
        familyOpen && ids.length > 1 && button(`Archive family (${ids.length})`, () => archiveIDs(ids), busy),
      ]),
    ])
  } })
}
