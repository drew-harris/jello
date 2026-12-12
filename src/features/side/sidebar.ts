import { createMemo, createSignal } from "solid-js"

// Desktop 2.5.1 uses the same vertical slot and session href for the tab
// strip, Recent, and link-based navigation. Match the complete route including
// its base64url server key. Unknown markup (e.g. button-only rows) stays visible.
function routePrefix(server: string) {
  const bytes = new TextEncoder().encode(server)
  const encoded = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
  return `/server/${encoded}/session/`
}

export function createSidebarFilter(servers: () => readonly string[]) {
  // Link records are append-only. Keep previously visited projects filtered
  // across tab changes and Home, without opening additional remote locations.
  const known = new Map<string, Set<string>>()
  const [revision, refresh] = createSignal(0)
  function record(server: string, children: readonly string[]) {
    if (!children.length) return
    const ids = known.get(server) ?? new Set<string>()
    const size = ids.size
    for (const child of children) {
      if (/^[A-Za-z0-9_-]+$/.test(child)) ids.add(child)
    }
    if (ids.size === size) return
    known.set(server, ids)
    refresh(n => n + 1)
  }
  const css = createMemo(() => {
    if (!revision()) return
    const active = servers()
    const rules: string[] = []
    for (const [server, ids] of known) {
      if (!active.includes(server)) continue
      const prefix = routePrefix(server)
      const links = Array.from(ids, id => `[href="${prefix}${id}"]`).join(",")
      rules.push(`[data-titlebar-tab-slot][data-orientation="vertical"]:has(a[data-titlebar-tab-link]:is(${links}))`)

      // Inbox uses "inbox:<server>\0<session>". CSS cannot represent NUL.
      // Match both ends and exclude longer server keys sharing this prefix.
      const starts = (key: string) => `[data-focus-key^="inbox:${CSS.escape(key)}"]`
      const exclude = active.filter(key => key !== server && key.startsWith(server))
        .map(key => `:not(${starts(key)})`).join("")
      const ends = Array.from(ids, id => `[data-focus-key$="${id}"]`).join(",")
      rules.push(`[data-slot="sidebar-inbox-item"]${starts(server)}${exclude}:is(${ends})`)
    }
    if (rules.length) return `${rules.join(",\n")} { display: none !important; }`
  })
  return { record, css }
}
