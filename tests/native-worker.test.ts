import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { nativeOperations } from "../src/hosts/web/native";
import type { TreeCommit } from "../src/features/jj/tree/model";

test(
  "native Jello checks targets, performs reviewed writes and pushes only to a test remote",
  {
    skip: spawnSync("jj", ["--version"]).status !== 0,
    timeout: 30000,
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "jello-actions-"));
    const cwd = join(dir, "checkout");
    const jj = (...args: string[]) =>
      execFileSync("jj", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
    try {
      execFileSync("jj", ["git", "init", cwd], { stdio: "pipe" });
      jj("config", "set", "--repo", "user.name", "Test");
      jj("config", "set", "--repo", "user.email", "test@example.org");
      const remote = join(dir, "local.git");
      execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
      jj("git", "remote", "add", "origin", remote);
      jj("config", "set", "--repo", "git.push", "origin");
      const run = nativeOperations(cwd);
      const call = (name: string, input: Record<string, unknown>) =>
        run(name, input, new AbortController().signal);
      const row = async (revset = "@") =>
        ((await call("log", { revset, limit: 1 })) as { commits: TreeCommit[] }).commits[0];
      const write = (action: string, c: TreeCommit, extra = {}) =>
        call("write", { action, commitID: c.commitID, confirmed: true, ...extra });
      const stale = await row();
      await writeFile(join(cwd, "note"), "one\n");
      await assert.rejects(write("abandon", stale), /rewritten/);
      const first = await row();
      await assert.rejects(write("commit", first, { confirmed: false }), /Review/);
      await assert.rejects(write("commit", first, { commitID: "-r all()" }), /commit ID/);
      await write("commit", first, { message: "base" });
      const base = await row("@-");
      assert.equal(base.description.trim(), "base");
      await write("bookmark", base, { message: "demo" });
      const tagged = await row("demo");
      await assert.rejects(write("push", tagged, { bookmarks: [] }), /Bookmarks changed/);
      await write("new", tagged);
      await writeFile(join(cwd, "other"), "two\n");
      await write("describe", await row(), { message: "child" });
      const child = await row();
      await write("squash", child, { destination: tagged.commitID, message: "combined" });
      const combined = await row("demo");
      assert.equal(combined.description.trim(), "combined");
      await write("edit", combined);
      assert.equal((await row()).commitID, combined.commitID);
      await write("new", combined);
      await write("describe", await row(), { message: "move" });
      const moving = await row();
      await write("new", combined);
      await write("describe", await row(), { message: "destination" });
      const onto = await row();
      await write("rebase", moving, { destination: onto.commitID });
      const moved = await row(moving.changeID);
      assert.deepEqual(moved.parents, [onto.commitID]);
      await write("abandon", moved);
      await write("push", combined, { bookmarks: combined.bookmarks });
      assert.equal(
        execFileSync("git", ["--git-dir", remote, "rev-parse", "refs/heads/demo"], {
          encoding: "utf8",
        }).trim(),
        combined.commitID,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
