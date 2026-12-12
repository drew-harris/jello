import { createSignal, type JSX } from "solid-js"
import { createWindowQueries } from "../../src/shared/gui/query"

export const Contract = { define: (id: string) => id }
export const Plugin = { define: (value: unknown) => value }
export const Store = { session: () => ({}), global: () => ({}) }
export const CodeBlock = "code-block"
export const Style = "style"
export const Command = "command"
export const ComposerPill = "composer-pill"
export const Slot = "slot"
export const MenuItem = "menu"
export const Panel = "panel"
export const visits: unknown[] = []
const repositories = { queries: createWindowQueries() }
const navigation = { open: (_session: unknown, target: unknown) => visits.push(target) }
const [stack, set] = createSignal({ directory: "/repo", selected: "", collapsed: [] })

// Minimal host adapter for real-browser component smoke tests. Production builds
// continue using the app-provided SDK and its real UI components.
export const testHost = {
  dialogs: { active: () => false },
  appearance: { mode: () => "light" as const, font: () => "monospace" },
  stores: { jjDiff: { value: { layout: "unified", wrap: true } }, jjStack: () => ({ get value() { return stack() }, set }) },
  sessions: { current: () => ({ directory: "/repo" }) },
  use: (id: string) => () => ({ status: "active", value: id === "jello.repositories" ? repositories : navigation }),
  system: { copy: (text: string) => visits.push(text) },
  tabs: { open: (target: unknown) => visits.push(target) },
  screen: { current: () => ({ comment: { list: () => [] }, composer: { quotable: () => false },
    file: { resolve: (path: string) => path } }) },
  links: { open: (link: { href: string }) => visits.push(link.href) },
  ui: {
    Icon(props: { name: string }) { return <span>{props.name === "chevron-down" ? "⌄" : "›"}</span> },
    IconButton(props: { icon: string; label: string; disabled?: boolean; onClick?: JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent> }) {
      return <button type="button" aria-label={props.label} disabled={props.disabled} onClick={props.onClick}>{props.icon}</button>
    },
  },
}
export const usePlugin = () => testHost
