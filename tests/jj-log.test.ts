import { strict as assert } from "node:assert"
import { test } from "node:test"
import { cursorIndex, geometry, logView, rebaseProblem, relatives, target } from "../desktop/log/model"
import { diffTabID, parseDiffTabID } from "../src/features/jj/diff/tab"
import type { TreeCommit } from "../src/features/jj/tree/model"

const revision = (hash: string, change: string, extra: Partial<TreeCommit> = {}): TreeCommit => ({
  commitID: hash.repeat(40), changeID: change.repeat(32), changeIDPrefix: change,
  author: "Sam", description: "", timestamp: "", parents: [], bookmarks: [],
  current: false, immutable: false, divergent: false, empty: false, conflict: false, ...extra,
})
const base = revision("a", "k", { immutable: true })
const left = revision("b", "l", { parents: [base.commitID], description: "Graph view", bookmarks: ["design"] })
const right = revision("c", "m", { parents: [base.commitID], current: true })
const merge = revision("d", "n", { parents: [right.commitID, left.commitID], conflict: true, description: "Merge graph" })
const commits = [merge, left, right, base]

test("JJ Log searches loaded metadata, keeps parent order and draws stubs for filtered parents", () => {
  const { rows } = logView(commits, "")
  assert.deepEqual(relatives(rows, rows[0], true).map(r => r.commit), [right, left])
  assert.deepEqual(relatives(rows, rows[3], false).map(r => r.commit), [left, right])
  const filtered = logView(commits, "GRAPH sam").rows
  assert.deepEqual(filtered.map(r => r.commit), [merge, left])
  assert.deepEqual(filtered[0].missingParents, [right.commitID])
  assert.deepEqual(filtered[1].missingParents, [base.commitID])
  assert.equal(logView(commits, "design bbbb").rows[0].commit, left)
  assert.equal(logView(commits, "conflict").rows[0].commit, merge)
  assert.equal(logView(commits, "@").rows[0].commit, right)
})

test("JJ Log follows rewrites, distinguishes divergent versions and pins comparisons by commit", () => {
  const rewritten = { ...left, commitID: "e".repeat(40) }
  const { rows } = logView([right, rewritten], "")
  assert.equal(cursorIndex(rows, left.changeID), 1)
  assert.equal(cursorIndex(rows, "missing"), 0)
  assert.equal(cursorIndex([], ""), -1)
  const both = logView([left, rewritten].map(c => ({ ...c, divergent: true })), "").rows
  assert.equal(cursorIndex(both, rewritten.commitID), 1)
  const parse = (c: TreeCommit, from?: TreeCommit) => parseDiffTabID(diffTabID(target("/dir", c, from)))
  assert.deepEqual(parse(rewritten, left), { directory: "/dir", commitID: rewritten.commitID, baseID: left.commitID })
  assert.equal(parse(rewritten)?.changeID, left.changeID)
  assert.equal(parse(both[1].commit)?.commitID, rewritten.commitID)
})

test("JJ Log blocks stale sources, immutable changes and redundant rebases", () => {
  assert.match(rebaseProblem(base, merge, commits)!, /immutable/)
  assert.match(rebaseProblem(left, right, [right])!, /changed/)
  assert.match(rebaseProblem(left, left, commits)!, /different/)
  assert.match(rebaseProblem(left, base, commits)!, /Already/)
  assert.equal(rebaseProblem(left, right, commits), undefined)
})

test("JJ Log keeps usable preview space on each side of the breakpoint", () => {
  assert.equal(geometry(729, 450, false, .5).vertical, true)
  assert.equal(geometry(920, 450, true, .5).vertical, true)
  assert.equal(geometry(920, 450, false, .5).logWidth, 460)
  assert.equal(geometry(730, 450, false, .9).extent, 404)
  assert.equal(geometry(390, 244, true, .1).extent, 110)
})
