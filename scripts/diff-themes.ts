// Refresh the checked-in subset of OpenCode's MIT-licensed themes.json.
// Run manually with `bun scripts/diff-themes.ts [local themes.json]`.
// The GUI contract exposes chrome colors but not syntax or code backgrounds.
import { readFileSync, writeFileSync } from "node:fs"
import { inks } from "../src/features/jj/diff/syntax"

const url = "https://raw.githubusercontent.com/anomalyco/opencode/v2.6.7/packages/desktop/apps/desktop/assets/themes.json"
type Tokens = Record<string, string>
const themes: { id: string; light: Tokens; dark: Tokens }[] = JSON.parse(
  process.argv[2] ? readFileSync(process.argv[2], "utf8") : await (await fetch(url)).text(),
)
const keys = inks.map(name => name === "plain" ? "text-base" : "syntax-" + name)
function colors(tokens: Tokens, dark: boolean) {
  const selection = dark ? "blue-400" : "blue-1100"
  return ["background-stronger", selection, ...keys].map(key => {
    const value = tokens[key]
    // The default theme's brand ramp lives in the shared theme.json.
    if (!value && key === selection) return dark ? "#a2bcff" : "#22388f"
    if (!/^#[a-f0-9]{6}ff$/i.test(value)) throw new Error(`Expected an opaque ${key}, got ${value}`)
    return value.slice(0, 7)
  }).join(" ")
}
const rows = themes.map(t => `  "${t.id}": ${JSON.stringify([colors(t.light, false), colors(t.dark, true)])}`)
writeFileSync("desktop/diff/themes.json", "{\n" + rows.join(",\n") + "\n}\n")
