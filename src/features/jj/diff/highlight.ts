import { setImmediate } from "node:timers/promises"
import { bloodLine } from "./blood.ts"
import { parsePatch } from "./patch.ts"
import { inks, pack, type Ink, type PatchSource } from "./syntax.ts"

// Rune syntax.rs::KINDS and OpenCode palette.rs::syntax_for_lang (MIT, see
// patch.ts). Resolve a missing capture to its closest parent, e.g. keyword.
const captures: Record<string, Ink> = {
  attribute: "property", boolean: "constant", comment: "comment", constant: "constant", constructor: "type" as const,
  "diff.minus": "diff-delete", "diff.plus": "diff-add", enum: "type", function: "primitive", hint: "comment",
  keyword: "keyword", "keyword.operator": "operator", label: "constant", link_text: "info", link_uri: "keyword",
  namespace: "constant", number: "constant", operator: "operator", predictive: "comment", preproc: "keyword",
  primary: "info", property: "variable", punctuation: "punctuation", "punctuation.special": "keyword",
  selector: "keyword", "selector.class": "property", "selector.id": "primitive", "selector.pseudo": "operator",
  string: "string", "string.escape": "constant", "string.regex": "regexp", "string.special": "constant",
  tag: "keyword", "tag.component.jsx": "type", "text.literal": "string", title: "keyword", type: "type",
  variable: "variable", "variable.parameter": "plain", "variable.special": "constant", variant: "constant",
}

function role(name: string) {
  while (!captures[name] && name.includes(".")) name = name.slice(0, name.lastIndexOf("."))
  return inks.indexOf(captures[name] ?? "plain")
}

// Rune syntax/paths.rs. Keep just the overrides to Highlights' own aliases.
const names = new Map(Object.entries({
  "cmakelists.txt": "cmake", commit_editmsg: "git-commit", "git-rebase-todo": "git-rebase",
  dockerfile: "dockerfile", makefile: "makefile",
}))
for (const name of "appraisals berksfile brewfile capfile dangerfile gemfile guardfile rakefile thorfile vagrantfile".split(" "))
  names.set(name, "ruby")
for (const name of ["buck", "build", "package", "tiltfile", "workspace"]) names.set(name, "python")
const aliases = new Map(Object.entries({
  "component.ts": "angular-ts", "component.html": "angular-html", "blade.php": "blade", "vine.ts": "typescript",
  clar: "common-lisp", rktl: "common-lisp", cls: "tex", ltx: "tex", sty: "tex", fnl: "clojure", fx: "hlsl",
  h: "objective-cpp", lhs: "haskell", ll: "llvm", mat: "matlab", mll: "ocaml", mly: "ocaml",
  nimble: "nim", nims: "nim", p: "pascal", p6: "raku", pl6: "raku", pcss: "css", phtml: "php",
  res: "gdresource", rq: "sparql", scpt: "applescript", sld: "scheme", ss: "scheme", t: "perl", vbs: "vb",
}))
for (const ext of "arb builder cr gemspec jbuilder podspec rabl rake rbw ru".split(" ")) aliases.set(ext, "ruby")
for (const ext of "bazel bxl bzl bzlmod pyi pyw sky star 🔥".split(" ")) aliases.set(ext, "python")
const plain = new Set("adoc ansi asciidoc bib csv desktop env feature htaccess http ini log mdc mediawiki org plain po pot potx properties ps qmldir reg rst text tsv txt wiki".split(" "))

export function language(path: string) {
  const name = path.split(/[/\\]/).pop()!.toLowerCase()
  if (!name || name.startsWith(".env.")) return
  const known = names.get(name)
  if (known) return known
  const trimmed = name.replace(/^\./, "")
  const dot = trimmed.indexOf(".")
  if (dot < 1) return
  const suffix = trimmed.slice(dot + 1)
  const ext = suffix.slice(suffix.lastIndexOf(".") + 1)
  if (!ext || plain.has(ext)) return
  return aliases.get(suffix) ?? aliases.get(ext) ?? ext
}

const maxPatch = 2 * 1024 * 1024
const maxSyntax = 1024 * 1024

// The GUI sandbox has no WebAssembly. Use the very same lexer version as
// Rune on the server and attach the compact result to the existing patch
// response. Missing/older servers and unusually large patches still render.
export async function withSyntax<T extends PatchSource>(result: T, signal?: AbortSignal): Promise<T & PatchSource> {
  signal?.throwIfAborted()
  if (!result.patch || Buffer.byteLength(result.patch) > maxPatch) return result
  const pause = async () => { await setImmediate(); signal?.throwIfAborted() }
  try {
    const { LiveTokenizer, isSupportedLanguage, tokenNames } = await import("@pierre/highlights")
    const roles = tokenNames.map(role)
    const { files } = await parsePatch(result.patch, pause)
    const out: string[] = []
    let bytes = 0, batches = 0
    for (const file of files) {
      const lang = language(file.path)
      if (!file.hunks.length) continue
      signal?.throwIfAborted()
      if (bytes >= maxSyntax || batches >= 256) break
      if (!lang || (lang !== "blood" && !isSupportedLanguage(lang))) {
        for (const _ of file.hunks) out.push("", "")
        bytes += file.hunks.length * 4
        continue
      }
      // A file's two revisions have independent multiline lexer states.
      // Combine hunks per side to avoid instantiating a lexer per change.
      const scan = async (which: "before" | "after") => {
        const lines: string[] = [], offsets: number[] = []
        for (const hunk of file.hunks) {
          offsets.push(lines.length)
          for (const run of hunk.runs) for (const line of run[which]) lines.push(line)
        }
        if (!lines.length) return file.hunks.map(() => "")
        const blood = { depth: 0 }
        const lexer = lang === "blood" ? undefined : new LiveTokenizer({ lang, code: lines.join("\n"),
          theme: { name: "Raw", appearance: "dark", style: {} } })
        try {
          if (lexer && lexer.lineCount !== lines.length) return file.hunks.map(() => "")
          for (let i = 0; i < lines.length; i++) {
            if (i && i % 4096 === 0) await pause()
            if (lines[i].length > 4096) {
              lines[i] = ""
              continue
            }
            if (!lexer) {
              lines[i] = bloodLine(lines[i], blood)
              continue
            }
            let end = 0, marks = ""
            for (const record of lexer.getLineRecords(i).data) {
              const next = record & 0xffffff
              marks += pack(roles[record >>> 24] ?? 0, next - end)
              end = next
            }
            lines[i] = marks
          }
          return offsets.map((start, i) => lines.slice(start, offsets[i + 1]).join("\t"))
        } finally {
          lexer?.dispose()
        }
      }
      const old = await scan("before"), next = await scan("after")
      for (let i = 0; i < file.hunks.length; i++) {
        // Account for UTF-8, escaped tabs/quotes and both newline separators.
        bytes += Buffer.byteLength(JSON.stringify(old[i])) + Buffer.byteLength(JSON.stringify(next[i]))
        if (bytes > maxSyntax) break
        out.push(old[i], next[i])
      }
      if (++batches % 8 === 0) await pause()
    }
    if (out.some(Boolean)) return { ...result, syntax: out.join("\n") }
  } catch {
    signal?.throwIfAborted()
    // Highlighting must never turn a successful JJ read into an error.
  }
  return result
}
