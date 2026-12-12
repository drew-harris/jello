import { strict as assert } from "node:assert"
import { test } from "node:test"
import { parsePatchFiles } from "@pierre/diffs"
import { slicePatch } from "./patch"

const header = "diff --git a/file.ts b/file.ts\n--- a/file.ts\n+++ b/file.ts\n"
const rename = `diff --git a/old.ts b/file.ts
similarity index 80%
rename from old.ts
rename to file.ts
index abc1234..def5678 100644
--- a/old.ts
+++ b/file.ts
`
const patch = rename + `@@ -10,7 +10,8 @@ function example()
 before
-old
+replacement
+extra
 middle
-first
-second
+one
+two
 after
 tail
@@ -40,3 +41,3 @@
 later
-gone
+back
 end
`

function parse(value: string) {
  const files = parsePatchFiles(value, undefined, true).flatMap((patch) => patch.files)
  assert.equal(files.length, 1)
  return files[0]
}

test("clips both edges inside edit blocks and preserves rename and hunk headers", () => {
  const clipped = slicePatch(patch, 12, 14)
  assert.equal(clipped, rename + "@@ -12,2 +12,3 @@ function example()\n+extra\n middle\n-first\n+one\n")
  const file = parse(clipped)
  assert.equal(file.prevName, "old.ts")
  assert.equal(file.name, "file.ts")
  assert.deepEqual(file.additionLines, ["extra\n", "middle\n", "one\n"])
  assert.deepEqual(file.deletionLines, ["middle\n", "first\n"])
})

test("keeps absolute coordinates across hunks and accepts open-ended bounds", () => {
  const file = parse(slicePatch(patch, 15, 42))
  assert.deepEqual(file.hunks.map((h) => [h.deletionStart, h.deletionCount, h.additionStart, h.additionCount]), [
    [14, 3, 15, 3],
    [40, 2, 41, 2],
  ])
  assert.deepEqual(file.additionLines, ["two\n", "after\n", "tail\n", "later\n", "back\n"])
  assert.equal(slicePatch(patch), patch)
  assert.deepEqual(parse(slicePatch(patch, undefined, 11)).additionLines, ["before\n", "replacement\n"])
  assert.deepEqual(parse(slicePatch(patch, 42)).additionLines, ["back\n", "end\n"])
})

test("drops context-only hunks and returns no file header when no edits remain", () => {
  assert.equal(parse(slicePatch(patch, 16, 42)).hunks.length, 1)
  assert.equal(slicePatch(patch, 16, 41), "")
  assert.equal(slicePatch(patch, 1, 9), "")
  assert.equal(slicePatch(patch, 44), "")
  assert.equal(slicePatch(patch, 15, 14), "")
  assert.equal(slicePatch("", 1, 2), "")
})

test("uses the preceding old-side gap for insertions, including new files", () => {
  const added = "diff --git a/file.ts b/file.ts\nnew file mode 100644\n--- /dev/null\n+++ b/file.ts\n"
  const file = parse(slicePatch(added + "@@ -0,0 +1,3 @@\n+first\n+second\n+third\n", 2, 2))
  assert.equal(file.type, "new")
  assert.equal(file.hunks[0].hunkSpecs, "@@ -0,0 +2,1 @@\n")
  assert.deepEqual(file.additionLines, ["second\n"])
  const middle = slicePatch(header + "@@ -7,2 +7,3 @@\n a\n+b\n c\n", 8, 8)
  assert.equal(parse(middle).hunks[0].hunkSpecs, "@@ -7,0 +8,1 @@\n")
})

test("anchors pure removals to the preceding surviving line, including EOF", () => {
  const removals = header + "@@ -4,5 +4,3 @@\n start\n-removed\n kept\n end\n-last\n"
  assert.equal(slicePatch(removals, 4, 4), header + "@@ -4,2 +4,1 @@\n start\n-removed\n")
  assert.equal(slicePatch(removals, 5, 5), "")
  const eof = parse(slicePatch(removals, 6, 6))
  assert.equal(eof.hunks[0].hunkSpecs, "@@ -7,2 +6,1 @@\n")
  assert.deepEqual(eof.deletionLines, ["end\n", "last\n"])
  assert.equal(slicePatch(removals, 7), "")
  const gap = header + "@@ -8 +7,0 @@\n-last\n"
  assert.equal(parse(slicePatch(gap, 7, 7)).hunks[0].hunkSpecs, "@@ -8,1 +7,0 @@\n")
  assert.equal(slicePatch(gap, 8), "")
})

test("anchors BOF and whole-file deletions at line 1 without inventing a new line", () => {
  const first = header + "@@ -1,2 +1 @@\n-old\n kept\n"
  assert.deepEqual(parse(slicePatch(first, 1, 1)).deletionLines, ["old\n", "kept\n"])
  const gone = "diff --git a/file.ts b/file.ts\ndeleted file mode 100644\n--- a/file.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n"
  const file = parse(slicePatch(gone, 1, 1))
  assert.equal(file.type, "deleted")
  assert.equal(file.hunks[0].additionStart, 0)
  assert.equal(file.hunks[0].additionCount, 0)
  assert.deepEqual(file.deletionLines, ["a\n", "b\n"])
  assert.equal(slicePatch(gone, 2), "")
})

test("no-newline markers travel only with their source rows", () => {
  const marker = "\\ No newline at end of file\n"
  const both = header + `@@ -9,3 +9,2 @@\n context\n-extra\n--- old\n${marker}+++ new\n${marker}`
  const file = parse(slicePatch(both, 10, 10))
  assert.deepEqual(file.deletionLines, ["extra\n", "-- old"])
  assert.deepEqual(file.additionLines, ["++ new"])
  const context = header + `@@ -9,2 +9,2 @@\n-old\n+new\n last\n${marker}`
  assert.equal(slicePatch(context, 9, 9), header + "@@ -9,1 +9,1 @@\n-old\n+new\n")
  assert.deepEqual(parse(slicePatch(context, 9, 10)).additionLines, ["new\n", "last"])
})

test("keeps CRLF and header-like source text within a single patch row", () => {
  const value = header + "@@ -1,2 +1,2 @@\n before\r\n-old\r\n+text\u2028@@ -literal\r\n"
  const file = parse(slicePatch(value, 2, 2))
  assert.deepEqual(file.additionLines, ["text\u2028@@ -literal\r\n"])
  assert.deepEqual(file.deletionLines, ["old\r\n"])
})

test("passes through file-level changes without text hunks", () => {
  const pure = "diff --git a/old.ts b/file.ts\nsimilarity index 100%\nrename from old.ts\nrename to file.ts\n"
  const binary = "diff --git a/pic b/pic\nindex abc1234..def5678 100644\nBinary files a/pic and b/pic differ\n"
  assert.equal(slicePatch(pure, 5, 7), pure)
  assert.equal(slicePatch(binary, 5, 7), binary)
})
