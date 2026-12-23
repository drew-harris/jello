import { strict as assert } from "node:assert"
import { test } from "node:test"
import { LineLayout, padding } from "../desktop/diff/layout"
import { Rows, text, type Line } from "../desktop/diff/rows"
import { hunkCenter, HunkScroll, PageScroll } from "../desktop/diff/scroll"
import { Selection } from "../desktop/diff/selection"
import { TextSelection } from "../desktop/diff/text-selection"
import { language, withSyntax } from "../src/features/jj/diff/highlight"
import { parsePatch, type Side } from "../src/features/jj/diff/patch"
import { inks, pack, unpack } from "../src/features/jj/diff/syntax"
import { alignment, words } from "../src/features/jj/diff/words"

const patch = `diff --git a/main.ts b/main.ts
--- a/main.ts
+++ b/main.ts
@@ -5,4 +5,5 @@
 first
-const item = 1
-tail
+// note
+const item = 2
+tail
 last
@@ -15,0 +17 @@
+extra
\\ No newline at end of file
`

test("parse git paths, metadata-only changes, CRLF and both missing newline markers", async () => {
  const raw = String.raw`diff --git "a/old\040\303\251" "b/dir/\360\237\230\200.ts"
rename from old name
rename to "dir/\360\237\230\200.ts"
--- "a/old\040\303\251"
+++ "b/dir/\360\237\230\200.ts"
@@ -1000 +1000 @@ fn
--- header
\ No newline at end of file
+++ header
\ No newline at end of file
diff --git a/a b/x b/a b/x
old mode 100644
new mode 100755
diff --git a/old b/old
deleted file mode 100644
diff --git a/a.png b/a.png
Binary files a/a.png and b/a.png differ
diff --git a/first b/second
copy from first
copy to second
`
  const { files, added, removed } = await parsePatch(raw.replaceAll("\n", "\r\n"))
  assert.deepEqual(files.map(f => [f.path, f.status, f.note]), [
    ["dir/😀.ts", "renamed", undefined], ["a b/x", "modified", "File mode changed"],
    ["old", "deleted", "Empty file"], ["a.png", "modified", "Binary file not shown"],
    ["second", "copied", "File moved without changes"],
  ])
  assert.deepEqual([added, removed, files[0].digits], [1, 1, 4])
  const hunk = files[0].hunks[0]
  assert.deepEqual(hunk.eof, { old: 1000, new: 1000 })
  assert.deepEqual(hunk.runs[0].before, ["-- header"])
  assert.deepEqual(hunk.runs[0].after, ["++ header"])
})

test("read plain unified patches without mistaking header-like source text for another file", async () => {
  const raw = "message\n--- /dev/null\n+++ b/first\tdate\n@@ -0,0 +1 @@\n\x1b[32m+new\x1b[0m\n" +
    "--- a/last\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n"
  const { files } = await parsePatch(raw)
  assert.deepEqual(files.map(f => [f.path, f.status]), [["first", "added"], ["last", "deleted"]])
  assert.deepEqual(files[0].hunks[0].runs[0].after, ["new"])
  assert.equal((await parsePatch("")).files.length, 0)
  await assert.rejects(parsePatch("unreadable patch"), /No readable file/)
})

test("shift split rows by similarity and enclose the first through last word edit", () => {
  assert.equal(alignment(["foo"], ["bar", " f o o "]), 1)
  assert.equal(alignment(["bar", "foo"], ["foo"]), -1)
  assert.equal(alignment(["ab"], ["ac", "ab"]), 0, "a gain of exactly 0.5 keeps position")
  assert.equal(alignment(["foo"], [...Array(4096).fill("bar"), "foo"]), 0)
  assert.deepEqual(words("const label = 1", "const other = 2"), {
    old: { start: 6, end: 15 }, new: { start: 6, end: 15 },
  })
  assert.deepEqual(words("foo(apple, beta)", "foo(apple)"), { old: { start: 9, end: 15 }, new: undefined })
  assert.deepEqual(words("a".repeat(1001), "b"), {})
  assert.deepEqual(words("😸 x", "😸 z").new, { start: 3, end: 4 })
})

test("unified and split hunk ranges use the changed rows in the full file", async () => {
  const { files, added, removed } = await parsePatch(patch)
  const [file] = files
  assert.deepEqual([added, removed, file.hunks[1].eof], [4, 2, { new: 17 }])
  for (const split of [false, true]) {
    const rows = new Rows(files, split, new Set())
    const actual = Array.from({ length: rows.count }, (_, i) => {
      const row = rows.at(i)!
      if (row.type !== "line") return row.type === "gap" ? row.hidden : row.type
      for (const side of ["old", "new"] as const) {
        const line: number | undefined = row[side]
        if (line !== undefined) assert.equal(rows.find(file, side, line)?.row, i)
      }
      return `${row.old ?? ""}:${row.new ?? ""}`
    })
    assert.deepEqual(actual, ["file", 4, "5:5", ":6",
      ...(split ? ["6:7", "7:8"] : ["6:", "7:", ":7", ":8"]), "8:9", 7, ":17"])
    assert.equal(rows.find(file, "new", 12), undefined)
    assert.deepEqual(rows.changes(file, file.hunks[0]), { start: 3, end: split ? 6 : 8 })
    assert.deepEqual(rows.changes(file, file.hunks[1]), { start: rows.count - 1, end: rows.count })
    assert.equal(rows.at(0)?.file.added, 4)
  }
})

test("original hunks locate deletions and insertions in expanded context and multi-file views", async () => {
  const header = "diff --git a/file b/file\n"
  const { files: [original] } = await parsePatch(header +
    "@@ -2,3 +2 @@\n-remove\n-these\n one\n@@ -8 +6,2 @@\n two\n+extra\n")
  const { files } = await parsePatch("diff --git a/first b/first\n@@ -0,0 +1 @@\n+first\n" +
    header + "@@ -1,9 +1,8 @@\n pre\n-remove\n-these\n one\n a\n b\n c\n two\n+extra\n tail\n")
  const file = files[1]
  assert.equal(file.hunks.length, 1)
  for (const split of [false, true]) {
    const rows = new Rows(files, split, new Set())
    assert.deepEqual(rows.changes(file, original.hunks[0]), { start: 4, end: 6 })
    assert.deepEqual(rows.changes(file, original.hunks[1]), { start: 11, end: 12 })
    assert.deepEqual(rows.changes(file, file.hunks[0]), { start: 4, end: 12 })
    assert.equal(new Rows(files, split, new Set([file])).changes(file, original.hunks[0]), undefined)
  }
})

function pageFrames(scroll: PageScroll, maxY: number, fps = 60) {
  const frames: number[] = []
  for (let i = 0; i < fps; i++) {
    const { target, done } = scroll.step(1 / fps, maxY)
    frames.push(target)
    if (done) return frames
  }
  throw new Error("Page scroll never settled")
}

test("half-page motion eases in and out at different frame rates without overshooting", () => {
  for (const amount of [300, -300]) {
    const frames = pageFrames(new PageScroll(500, amount, 1000, false), 1000)
    const deltas = frames.map((y, i) => (y - (frames[i - 1] ?? 500)) * Math.sign(amount))
    assert.ok(deltas[0] < 10 && deltas[0] < deltas[1])
    assert.ok(deltas.every(d => d > 0 && d < 24), "less than a line per frame at 60 Hz")
    assert.ok(deltas.at(-1)! < 1)
    assert.equal(frames.at(-1), 500 + amount)
    for (const fps of [30, 120]) {
      const other = pageFrames(new PageScroll(500, amount, 1000, false), 1000, fps)
      assert.ok(Math.abs(other[fps / 10 - 1] - frames[5]) < 1, "same travel after 100 ms")
      assert.equal(other.at(-1), frames.at(-1))
    }
  }
  assert.ok(new PageScroll(0, 300, 1000, false).step(.2, 1000).target < 75, "bound jumps after a stall")
})

test("page repeats carry velocity despite late viewport reports and bound queued travel", () => {
  let scroll = new PageScroll(0, 300, 10000, false)
  const first = scroll.step(1 / 60, 10000).target
  let y = scroll.step(1 / 60, 10000).target
  scroll = new PageScroll(first, 300, 10000, false, scroll)
  assert.equal(scroll.to, 600, "two taps travel a full page")
  for (let i = 0; i < 60; i++) {
    scroll = new PageScroll(y, 300, 10000, false, scroll)
    const step = scroll.step(1 / 60, 10000)
    assert.ok(step.target - y > 18 && step.target - y < 22, "no pause or speed spike on key repeat")
    y = step.target
  }
  assert.ok(scroll.to - y <= 600)
  const reverse = new PageScroll(y - 10, -300, 10000, false, scroll)
  assert.ok(reverse.step(1 / 60, 10000).target < y - 10)
  assert.equal(pageFrames(reverse, 10000).at(-1), y - 310)
})

test("held page shortcuts stop after a missed repeat instead of finishing queued pages", () => {
  for (const fps of [30, 60, 120]) for (const amount of [300, -300]) {
    for (const repeatHz of [25, 30]) {
      let y = 5000
      let scroll = new PageScroll(y, amount, 10000, false)
      // At 25 repeats/sec the intervals alternate between different frame counts.
      let repeat = 1
      for (let i = 1; i <= fps; i++) {
        const step = scroll.step(1 / fps, 10000)
        assert.ok(!step.done && (step.target - y) * amount > 0, "keep moving while held")
        y = step.target
        if (i * repeatHz >= repeat * fps) {
          scroll = new PageScroll(y, amount, 10000, false, scroll)
          repeat++
        }
      }
      const tail = pageFrames(scroll, 10000, fps)
      assert.ok(tail.length <= Math.ceil(fps / repeatHz) + 2, "stop within a repeat interval and frame tolerance")
      assert.ok(Math.abs(tail.at(-1)! - y) < Math.abs(amount) / 2, "discard queued travel")
    }
  }
})

test("a quick double tap still completes a full page", () => {
  const first = new PageScroll(0, 300, 1000, false)
  const y = first.step(1 / 30, 1000).target
  const second = new PageScroll(y, 300, 1000, false, first)
  assert.equal(pageFrames(second, 1000).at(-1), 600)
})

test("page scrolls respect reduced motion and both edges", () => {
  assert.deepEqual(new PageScroll(180, -150, 500, true).step(.001, 500), { done: true, target: 30 })
  assert.equal(new PageScroll(80, -150, 500, false).to, 0)
  const end = new PageScroll(400, 150, 500, false)
  assert.equal(end.to, 500)
  assert.equal(pageFrames(end, 480).at(-1), 480)
})

test("hunk scrolling centers wrapped changes below the sticky header and corrects new measurements", () => {
  const heights = new Map([[0, 33], [1, 32], [6, 48], [7, 48], [9, 72]])
  const range = { start: 6, end: 8 }
  assert.equal(hunkCenter(range, heights), 209)
  const scroll = new HunkScroll(range, 0, false)
  const halfway = scroll.step(.05, 0, 223, 600, heights)
  assert.ok(halfway.target! > 0 && halfway.target! < 81)
  assert.equal(halfway.done, false)
  const landing = scroll.step(.05, halfway.target!, 223, 600, heights)
  assert.equal(landing.target, 81)
  heights.set(3, 72)
  assert.equal(scroll.step(.016, 81, 223, 648, heights).target, 129)
  assert.equal(scroll.step(.016, 129, 223, 648, heights).done, true)
  const back = new HunkScroll(range, 230, false)
  assert.equal(back.step(.1, 230, 223, 648, heights).target, 129)
})

test("first and last hunks can center at the edges and reduced motion skips interpolation", () => {
  const heights = new Map([[0, 33]])
  const start = new HunkScroll({ start: 2, end: 4 }, 0, true)
  assert.deepEqual(start.step(.001, 0, 321, 105, heights), { before: 96, after: 120, target: undefined, done: true })
  const end = new HunkScroll({ start: 7, end: 8 }, 0, true)
  assert.deepEqual(end.step(.001, 0, 223, 201, heights), { before: 0, after: 83, target: 61, done: false })
  assert.equal(end.step(.001, 61, 223, 201, heights).done, true)
  const far = new HunkScroll({ start: 10000, end: 10002 }, 0, false)
  const initial = far.step(.001, 0, 320, 240057, heights).target!
  assert.ok(initial > 240000 - 480, "only animate the final screen on long jumps")
})

test("gutter selection preserves press side, shift anchor and cancel state through layout changes", async () => {
  const { files } = await parsePatch(patch)
  const rows = new Rows(files, false, new Set())
  const selection = new Selection(rows)
  selection.down(8, "old", false)
  selection.move(-140)
  selection.up(false)
  assert.equal(selection.copy(), "first\nconst item = 1\ntail\nlast")
  selection.down(6, "new", true)
  selection.up(false)
  const anchored = "first\nconst item = 1\ntail"
  assert.equal(selection.copy(), anchored, "shift keeps the side of the retained endpoint")
  selection.down(2, "old", false)
  selection.move(130)
  selection.up(true)
  assert.equal(selection.copy(), anchored)
  selection.reflow(new Rows(files, true, new Set()))
  assert.equal(selection.cursor?.row, 4)
  selection.reflow(new Rows(files, true, new Set(files)))
  assert.equal(selection.copy(), undefined)
  selection.reflow(rows)
  assert.equal(selection.copy(), anchored)
  selection.down(4, "new", false)
  selection.up(false)
  assert.equal(selection.copy(), "const item = 1", "blank gutter picks the other side")
  selection.down(4, "old", false)
  selection.up(false)
  assert.equal(selection.copy(), undefined)
  selection.down(2, "new", false)
  selection.reflow(rows, true)
  assert.equal(selection.copy(), undefined)
})

test("text drags across virtual rows copy raw source, skipping opposite-side changes", async () => {
  const { files } = await parsePatch(patch.replace("first", "a\tb.c"))
  const rows = new Rows(files, false, new Set())
  const selection = new TextSelection()
  const measure = (line: Line, side: Side) => new LineLayout(text(line, side), 500)
  const down = (i: number, x: number, shift = false) => {
    const line = rows.at(i) as Line
    selection.down(i, "new", text(line, "new"), measure(line, "new"), x, 4, shift)
  }
  down(2, padding.pl)
  selection.move(rows, new Map(), padding.pl + 39, 100, measure)
  selection.up()
  assert.equal(selection.copy(rows), "a\tb.c\n// note\nconst")
  down(8, padding.pl + 16, true)
  selection.up()
  assert.equal(selection.copy(rows), "a\tb.c\n// note\nconst item = 2\ntail\nla")
  assert.ok(selection.hover(rows, "old"))
  assert.equal(selection.copy(rows), undefined)
  down(6, 70)
  selection.up()
  down(6, 70)
  selection.up()
  assert.equal(selection.copy(rows), "item")
  down(6, 70)
  selection.up()
  assert.equal(selection.copy(rows), "const item = 2")
})

test("wrap, tab and grapheme positions map to raw UTF-16 carets", () => {
  const line = new LineLayout("a\tb.c(d/e[f", 500)
  assert.equal(line.shown, "a\t  b.\u200bc(\u200bd/\u200be[\u200bf")
  assert.equal(line.slice(2, 5), "b.\u200bc")
  const wrapped = new LineLayout("red green blue", 80)
  assert.equal(wrapped.height, 48)
  assert.equal(wrapped.hit(padding.pl + 7, 26), 11)
  assert.deepEqual(wrapped.boxes({ start: 0, end: 14 }), [
    { left: padding.pl, top: 0, w: 78 }, { left: padding.pl, top: 24, w: 31.2 },
  ])
  for (const value of ["é", "👨🏻‍💻", "🇳🇱"]) {
    const layout = new LineLayout(value, 100)
    for (let x = padding.pl; x < padding.pl + 18; x++) assert.ok([0, value.length].includes(layout.hit(x, 12)))
  }
  const truncated = new LineLayout("x".repeat(4095) + "🐈", 800)
  assert.equal(truncated.limit, 4095)
  assert.equal(truncated.height, 24, "oversized identifiers stay on one line")
})

test("syntax transport preserves hunk and side offsets, UTF-16 and multiline captures", async () => {
  const input = "diff --git a/plain.txt b/plain.txt\n@@ -1 +1 @@\n-x\n+y\n" +
    "diff --git a/source.ts b/source.ts\n@@ -1,2 +1,2 @@\n-/* old\n+const a = '😺';\n let b = 1;\n" +
    "@@ -6 +6 @@\n-*/\n+return b\n"
  const source = await withSyntax({ patch: input, head: "one" })
  assert.equal(source.head, "one")
  assert.ok(source.syntax)
  const { files } = await parsePatch(input, undefined, JSON.parse(JSON.stringify(source.syntax)))
  assert.equal(files[0].hunks[0].syntax, undefined)
  const [first, second] = files[1].hunks
  const roles = (marks: string) => {
    const result: [string, number][] = []
    unpack(marks, (ink, end) => result.push([ink, end]))
    return result
  }
  assert.deepEqual(roles(first.syntax!.old[1]), [["comment", 10]])
  assert.deepEqual(roles(first.syntax!.new[0]).at(-1), ["punctuation", 15])
  assert.deepEqual(roles(first.syntax!.new[1])[0], ["keyword", 4])
  assert.deepEqual(roles(second.syntax!.new[0])[0], ["keyword", 7])
  assert.deepEqual(roles(pack(inks.indexOf("type"), 4096)), [["type", 3200], ["type", 4096]])
})

test("Blood previews highlight declarations and keep multiline comments on their own side", async () => {
  const input = `diff --git a/lib/interaction.blood b/lib/interaction.blood
@@ -1,3 +1,3 @@
-/* old
+namespace discord
 pub struct User {
-*/
+    pub username: str = "😺"
`
  const { syntax } = await withSyntax({ patch: input })
  const { files } = await parsePatch(input, undefined, syntax)
  const marks = files[0].hunks[0].syntax
  assert.ok(marks)
  const tokens = (line: string, encoded: string) => {
    let start = 0
    const result: string[] = []
    unpack(encoded, (ink, end) => {
      const value = line.slice(start, end).trim()
      if (value) result.push(`${ink}:${value}`)
      start = end
    })
    return result
  }
  assert.deepEqual(tokens("namespace discord", marks.new[0]), ["keyword:namespace", "plain:discord"])
  assert.deepEqual(tokens("pub struct User {", marks.old[1]), ["comment:pub struct User {"])
  assert.deepEqual(tokens("pub struct User {", marks.new[1]), ["keyword:pub", "keyword:struct", "type:User", "punctuation:{"])
  const field = tokens('    pub username: str = "😺"', marks.new[2])
  assert.ok(field.includes("type:str"))
  assert.ok(field.includes('string:"😺"'))
})

test("skip unavailable highlights, respect byte budgets and propagate cancellation", async () => {
  assert.deepEqual(["BUILD", "x.h", "src/x.component.ts", "x.pyi", ".env.local", "readme.txt"].map(language),
    ["python", "objective-cpp", "angular-ts", "python", undefined, undefined])
  assert.equal((await withSyntax({ patch: "invalid" })).syntax, undefined)
  const big = { patch: patch + "🐈".repeat(524288) }
  assert.equal(await withSyntax(big), big)
  const cancel = new AbortController()
  cancel.abort(new Error("Preview changed"))
  await assert.rejects(withSyntax({ patch }, cancel.signal), /Preview changed/)
})

test("large files yield in batches and maintain a compact index for both layouts", async () => {
  const count = 100_000
  let pauses = 0
  const { files } = await parsePatch(`diff --git a/x b/x\nnew file mode 100644\n@@ -0,0 +1,${count} @@\n` +
    "+a\n".repeat(count), async () => { pauses++ })
  assert.ok(pauses >= 20)
  assert.equal(files[0].hunks[0].runs.length, 1)
  for (const split of [false, true]) {
    const rows = new Rows(files, split, new Set())
    assert.equal(rows.count, count + 1)
    assert.equal(rows.find(files[0], "new", count)?.row, count)
    assert.equal(rows.point(count)?.line, count)
  }
})
