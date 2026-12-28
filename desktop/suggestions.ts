import { button, result, route, routeServer, type Host } from "./host"

const prompt = `Predict the next message the human user is likely to type, in their own language and style.
Return just that message on one line in fewer than 20 words. Don't answer it, use tools, or imitate system notifications.
If there is no obvious follow-up, return only NONE.`

function prediction(raw: string, previous: string) {
  const text = raw.trim().replace(/^"([^"]+)"$/, "$1")
  if (text.length > 180 || text.split(/\s+/).length >= 20 || !/[\p{L}\p{N}]/u.test(text) ||
    /[\r\n]|^(?:[</`]|user:|assistant:|delegated task|update on pull request #|(?:none|null|n\/a|no suggestion)[.!]?$)/i.test(text) ||
    text.toLowerCase() === previous.trim().toLowerCase()) return
  return text
}

type Input = { sessionID: string; inboxID: string; item: { type: string; payload: { text?: string } } }
type Turn = { previous: string; directory?: string; text?: string; timer?: TaskHandle }

export function setupSuggestions({ ctx, prefs }: Host) {
  const { App, Composer, Sessions, Server } = ctx.services
  const changed = ctx.CreateSignal()
  const turns = new Map<string, Turn>()
  const inputs = new Map<string, string>()
  let visible = true
  let shown: Turn | undefined
  // Preferences saved before this setting existed have no suggestions field.
  const enabled = () => prefs.Get().suggestions !== false
  const key = (server: string, id: string) => JSON.stringify([routeServer(server), id])
  const sessionKey = (s: Session) => key(s.serverId, s.id)
  const active = (s: Session) => {
    const turn = turns.get(sessionKey(s))
    return turn?.directory === s.directory ? turn : undefined
  }
  function eligible(s: Session) {
    return visible && enabled() && !s.parentId && !s.busy && (!s.status || s.status === "idle") &&
      Composer.IsEmpty() && !Composer.Picker() && !Composer.Composing()
  }
  function sync() {
    const s = Sessions.Routed()
    const turn = s && active(s)
    const next = s && turn?.text && eligible(s) ? turn : undefined
    if (next === shown) return
    shown = next
    if (next) Composer.SetGhostText(next.text, { kind: "suggestion" })
    else Composer.ClearGhostText()
    changed.Fire()
  }
  function forget(id: string) {
    const turn = turns.get(id)
    if (turn?.timer) task.cancel(turn.timer)
    turns.delete(id)
    if (turn && turn === shown) sync()
  }
  // Match queued input to delivery so a steer replaces the original prompt.
  Server.OnEvent<Input>("session.inbox.enqueued", { server: "*" }).Connect(({ serverId, data }) => {
    if (!enabled() || data.item.type !== "user") return
    inputs.set(key(serverId, data.inboxID), data.item.payload.text?.slice(0, 200) ?? "")
    if (inputs.size > 128) inputs.delete(inputs.keys().next().value!)
  })
  Server.OnEvent<Omit<Input, "item">>("session.inbox.delivered", { server: "*" }).Connect(({ serverId, data }) => {
    const input = key(serverId, data.inboxID)
    const previous = inputs.get(input)
    inputs.delete(input)
    const id = key(serverId, data.sessionID)
    forget(id)
    if (previous === undefined || !enabled()) return
    turns.set(id, { previous })
    if (turns.size > 64) forget(turns.keys().next().value!)
  })
  Server.OnEvent<{ sessionID: string }>("session.execution.", { server: "*" }).Connect(event => {
    const id = key(event.serverId, event.data.sessionID)
    const turn = turns.get(id)
    if (!turn) return
    if (event.type === "session.execution.started" && turn.directory === undefined) return
    if (event.type !== "session.execution.succeeded") return forget(id)
    if (turn.directory !== undefined) return
    const s = Sessions.Routed()
    if (!s || sessionKey(s) !== id || s.parentId || !visible) return forget(id)
    turn.directory = s.directory
    // Let Desktop apply the idle status and any queued input before spending tokens.
    turn.timer = task.delay(0.2, async () => {
      turn.timer = undefined
      const current = Sessions.Routed()
      if (turns.get(id) !== turn) return
      if (!current || active(current) !== turn || !eligible(current)) return forget(id)
      try {
        const response = await Server.RequestAsync("POST", `/api/session/${encodeURIComponent(s.id)}/generate`,
          { prompt }, { ...route(s), timeout: 30 })
        if (turns.get(id) !== turn) return
        const body = result(response)
        turn.text = prediction((body.data ?? body).text, turn.previous)
        if (turn.text) sync()
      } catch {
        // Optional predictions should never interrupt the conversation or retry a paid request.
      } finally {
        if (turns.get(id) === turn && !turn.text) forget(id)
      }
    })
  })
  Sessions.RoutedChanged.Connect(sync)
  Sessions.Changed.Connect(s => {
    const turn = active(s)
    if (turn && !turn.timer && s.busy) forget(sessionKey(s))
    else if (turn?.text || (shown && !turn)) sync()
  })
  Composer.TextChanged.Connect(sync)
  Composer.PickerChanged.Connect(sync)
  Composer.FocusChanged.Connect(() => { sync(); if (shown) changed.Fire() })
  Composer.Submitted.Connect(() => {
    const s = Sessions.Routed()
    if (s) forget(sessionKey(s))
  })
  App.VisibilityChanged.Connect(value => { visible = value; sync() })
  prefs.Changed.Connect(() => {
    if (!enabled()) {
      inputs.clear()
      for (const id of turns.keys()) forget(id)
    }
  })
  function apply(accept: boolean, expected = shown) {
    const s = Sessions.Routed()
    if (!s || !expected?.text || expected !== shown || active(s) !== expected || !eligible(s)) return false
    forget(sessionKey(s))
    if (accept) {
      Composer.InsertText(expected.text)
      Composer.Focus()
    }
    return true
  }
  for (const accept of [true, false]) {
    ctx.AddCommand({
      id: accept ? "suggestion.accept" : "suggestion.dismiss",
      title: accept ? "Insert suggested prompt" : "Dismiss suggested prompt",
      bind: accept ? "tab" : "escape", editable: true, hidden: true,
      enabled: () => { changed.Version(); return !!shown && Composer.Focused() },
      run: () => Composer.Focused() && apply(accept),
    })
  }
  ctx.AddSlot({ id: "suggestion", at: "composer.toolbar", render(_view, props) {
    changed.Version()
    const turn = shown
    const s = Sessions.Routed()
    if (!turn || !s || s.id !== props.sessionId || active(s) !== turn || !eligible(s)) return
    return button("⇥ Tab", () => { apply(true, turn) })
  } })
}
