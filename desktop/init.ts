import { setupCards } from "./cards"
import { setupSide } from "./side"
import { setupReplay } from "./replay"
import { setupSuggestions } from "./suggestions"
import { setupMove } from "./move"
import { setupJJ } from "./jj"
import { setupDiff } from "./diff"
import plugin = require("@opencode/plugin")
import ui = require("@rune/ui")
import { sonokai } from "../src/gui/themes/sonokai"
import { createHost } from "./host"

export = plugin.defineWindow(ctx => {
  const host = createHost(ctx)
  const { prefs } = host
  const review = setupDiff(host)
  setupJJ(host, review.open)
  setupSide(host)
  setupReplay(host)
  setupSuggestions(host)
  setupMove(host)
  setupCards(host, review)
  ctx.AddTheme(sonokai)
  const labels = {
    suggestions: "Suggest the next prompt",
    status: "Show JJ status bar", split: "Split diffs", files: "Show diff file tree", multi: "Multi-file diffs", wrap: "Wrap source previews",
    create: "New side chat", back: "Back to parent", children: "Direct children", relay: "Relay and inbox",
    hide: "Hide side chats in the native session list",
  }
  ctx.AddSettingsPage({
    id: "settings", title: "Jello", icon: "extensions",
    entries: Object.entries(labels).map(([id, title]) => ({ id, title })),
    render: view => view.Memo("settings", prefs.Version(), () => {
      const setting = (id: keyof typeof labels, description?: string) => {
        const checked = prefs.Get()[id] ?? (id === "suggestions")
        // Trim the native row's built-in padding equally while allowing wrapped text to grow.
        return ui.settingsRow({ id, title: labels[id], description, my: -10 }, ui.switch({
          checked, onChange: () => prefs.Set({ ...prefs.Get(), [id]: !checked }),
        }))
      }
      const section = (title: string, rows: ui.Node[], note?: string) =>
        ui.col({ w: "full", gap: 8 }, [
          ui.text(title, { weight: "semibold" }),
          ui.settingsList({ w: "full" }, rows),
          note && ui.text(note, { size: 12, color: "text-weak", wrap: true }),
        ])
      return ui.col({ w: "full", gap: 20 }, [
        section("Composer", [
          setting("suggestions", "Uses an extra model request after each reply. Tab inserts the suggestion; Esc dismisses it."),
        ]),
        section("JJ review", [
          setting("status"), setting("split"), setting("files"), setting("multi"), setting("wrap"),
        ]),
        section("Side chats", [
          setting("create"), setting("back"), setting("children"), setting("relay"), setting("hide"),
        ], "Use /side to start a chat and /sessions to browse the project."),
      ])
    }),
  })
  ctx.AddCommand({ id: "hello", title: "Say hello from Jello", slash: { name: "jello-hello" },
    run: () => ctx.services.Toast.Success("Hello from Jello!") })
})
