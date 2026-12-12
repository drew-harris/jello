import { Command, SettingsPage, Style, Theme, type Plugin } from "@opencode/plugin/gui"
import { sonokai } from "./themes/sonokai"
import { setupJJ } from "../features/jj/gui"
import { setupSide } from "../features/side/gui"
import { setupArtifacts } from "../features/artifacts/gui"
import type { definition } from "./definition"
import { SettingsView } from "./settings"
import css from "./style.css?inline"
import { createRepositoryServices, RepositoryServices } from "../shared/gui/repository"
import { setupIntelligence } from "../features/intelligence/gui"
import { onCleanup } from "solid-js"

// Shared Jello window setup. Each feature registers its own contributions.
export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Theme, sonokai)
  const repositories = createRepositoryServices()
  ctx.provide(RepositoryServices, repositories)
  onCleanup(repositories.queries.dispose)
  setupIntelligence(ctx)
  ctx.add(Style, css)
  setupJJ(ctx)
  setupSide(ctx)
  setupArtifacts(ctx)

  ctx.add(Command, (): Command => ({
    id: "hello",
    title: "Say hello from Jello",
    group: "Jello",
    slash: { name: "jello-hello" },
    run: () => {
      ctx.toast.show({
        variant: "success",
        title: `${ctx.stores.prefs.value.greeting} from Jello!`,
      })
    },
  }))

  ctx.add(SettingsPage, {
    id: ctx.id,
    icon: "extensions",
    title: "Jello",
    entries: [
      { id: "font-size", title: "Diff code font size", description: "Change the code font size in the JJ diff panel.", keywords: "diff code text font size" },
      { id: "side-pills", title: "Side chats", description: "Choose composer controls and native sidebar visibility.", keywords: "sessions relay back children hide pills" },
    ],
    render: (input) => <SettingsView highlight={input.target} />,
  })
}
