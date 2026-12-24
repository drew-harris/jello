import { strict as assert } from "node:assert"
import { test } from "node:test"
import { bloodSourceTokens } from "./source-syntax"

test("Blood source tokens cover every line and carry multiline comment state", () => {
  const text = [
    "/* lead",
    "still comment",
    "*/",
    "pub struct User {",
    '  @name: str = "Ada" // note   ',
    "  fn run(self) -> bool { true }",
    "}",
  ].join("\n")
  const lines = text.split(/\r?\n/)
  const tokens = bloodSourceTokens(text)
  assert.equal(tokens.length, lines.length)
  tokens.forEach((line, index) => assert.equal(line.map(token => token.content).join(""), lines[index]))
  const token = (line: number, value: string) => tokens[line].find(item => item.content.trim() === value)!
  assert.ok(tokens[0].every(item => item.color === "var(--diffs-token-comment)"))
  assert.equal(token(1, "still comment").color, "var(--diffs-token-comment)")
  assert.equal(token(2, "*/").color, "var(--diffs-token-comment)")
  assert.equal(token(3, "pub").color, "var(--diffs-token-keyword)")
  assert.equal(token(3, "struct").color, "var(--diffs-token-keyword)")
  assert.equal(token(3, "User").color, "var(--diffs-token-function)")
  assert.equal(token(4, "@name").color, "var(--diffs-token-constant)")
  assert.equal(token(4, '"Ada"').color, "var(--diffs-token-string)")
  assert.equal(token(4, "// note").color, "var(--diffs-token-comment)")
  assert.equal(token(5, "fn").color, "var(--diffs-token-keyword)")
  assert.equal(token(5, "run").color, "var(--diffs-token-function)")
  assert.equal(token(5, "true").color, "var(--diffs-token-constant)")
  assert.equal(token(5, "-").color, "var(--diffs-token-keyword)")
  assert.equal(token(5, ">").color, "var(--diffs-token-keyword)")
  assert.match(token(4, "// note").content, /   $/, "keep trailing whitespace in the final run")
})
