import { usePlugin } from "@opencode/plugin/gui"
import { createSignal, For } from "solid-js"
import { version } from "../../package.json"
import { DIFF_FONT_SIZE_MAX, DIFF_FONT_SIZE_MIN, normalizeDiffFontSize, type definition } from "./definition"

export function SettingsView(_props: { readonly highlight?: string }) {
  const ctx = usePlugin<typeof definition>()
  const diff = ctx.stores.jjDiff
  const pills = ctx.stores.sidePills
  const ui = ctx.ui
  const [fontSizeInput, setFontSizeInput] = createSignal(String(normalizeDiffFontSize(diff.value.fontSize)))
  const saveFontSize = () => {
    const input = fontSizeInput().trim()
    const parsed = Number(input)
    if (!input || !Number.isFinite(parsed)) {
      setFontSizeInput(String(normalizeDiffFontSize(diff.value.fontSize)))
      return
    }
    const fontSize = normalizeDiffFontSize(parsed)
    setFontSizeInput(String(fontSize))
    if (fontSize !== normalizeDiffFontSize(diff.value.fontSize)) {
      diff.update((draft) => { draft.fontSize = fontSize })
    }
  }

  return (
    <div class="jello-settings">
      <div class="jello-settings-field" id="font-size" data-highlight={_props.highlight === "font-size" || undefined}>
        <label for="jello-diff-font-size">Diff code font size</label>
        <p id="jello-diff-font-size-description">Font size used for code in the JJ diff panel.</p>
        <div class="jello-settings-number">
          <input id="jello-diff-font-size" type="number" min={DIFF_FONT_SIZE_MIN} max={DIFF_FONT_SIZE_MAX} step="1"
            value={fontSizeInput()} aria-describedby="jello-diff-font-size-description"
            onInput={(event) => setFontSizeInput(event.currentTarget.value)} onBlur={saveFontSize}
            onKeyDown={(event) => { if (event.key === "Enter") saveFontSize() }} />
          <span aria-hidden="true">px</span>
        </div>
      </div>
      <div class="jello-settings-field" id="side-pills" data-highlight={_props.highlight === "side-pills" || undefined}>
        <strong>Side chat pills</strong>
        <For each={[["create", "New side chat"], ["back", "Back to parent"], ["children", "Direct children"],
          ["relay", "Relay and inbox"]] as const}>{([key, label]) =>
          <ui.Switch label={label} checked={pills.value[key]} onChange={checked => pills.update(draft => { draft[key] = checked })} />}
        </For>
        <p>Use /side to start a chat and /sessions to browse the project.</p>
        <ui.Switch label="Hide side chats in the native sidebar and Inbox" checked={pills.value.hideInSidebar !== false}
          description="Experimental CSS filter. Search, counts and keyboard navigation can still include side chats."
          onChange={checked => pills.update(draft => { draft.hideInSidebar = checked })} />
      </div>
      <p class="jello-settings-version">Jello v{version}</p>
    </div>
  )
}
