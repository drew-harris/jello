// Native-only operations. The standalone HTTP server never imports this module.
import { validateCommitID } from "../../features/jj/command";
import { readLog, rebaseLogChange } from "../../features/jj/log/server";
import { commit } from "../../features/jj/commit";
import { readRevisionDiff } from "../../features/jj/diff/server";
import { withSyntax } from "../../features/jj/diff/highlight";
import { newChange } from "../../features/jj/tree/new";
import { editChange } from "../../features/jj/tree/edit";
import { describe } from "../../features/jj/tree/describe";
import { abandon } from "../../features/jj/tree/abandon";
import { setBookmark, listBookmarks } from "../../features/jj/tree/bookmarks";
import { readSquashDetails, squashBelow } from "../../features/jj/tree/squash";
import { pushChange } from "../../features/jj/tree/push";
import { operations } from "./operations";

export function nativeOperations(root: string) {
  const read = operations(root);
  let writing = false;
  return async (name: string, input: Record<string, unknown>, signal: AbortSignal) => {
    const text = (key: string) => {
      const value = input[key];
      if (typeof value !== "string" || value.includes("\0")) throw Error("Invalid " + key);
      return value;
    };
    const id = (key: string) => {
      const value = text(key);
      validateCommitID(value);
      return value;
    };
    if (name === "bookmarks") return listBookmarks(root, signal);
    if (name === "squashDetails") return readSquashDetails(root, id("commitID"), signal);
    if (name === "diff") {
      const result = await readRevisionDiff(root, id("commitID"), signal, undefined, {
        againstMain: input.main === true,
        baseID: input.base ? id("base") : undefined,
        readOnly: true,
      });
      return withSyntax({ patch: result.patch }, signal);
    }
    if (name === "preview")
      return withSyntax((await read("/api/preview", input, signal)) as { patch: string }, signal);
    if (name !== "write") return read("/api/" + name, input, signal);
    if (writing) throw Error("A change operation is still running.");
    if (input.confirmed !== true) throw Error("Review the operation first.");
    const action = text("action");
    const target = id("commitID");
    writing = true;
    try {
      const live = await readLog(root, 1, signal, "commit_id(" + target + ") & ::visible_heads()");
      const row = live.commits[0];
      if (!row || row.commitID !== target)
        throw Error("Change was rewritten. Refresh and review it again.");
      if (row.immutable && !["new", "bookmark", "push"].includes(action))
        throw Error("Immutable change.");
      switch (action) {
        case "commit":
          if (!row.current) throw Error("The working copy changed. Review it again.");
          await commit(root, text("message"), signal);
          break;
        case "new":
          await newChange(root, signal, target);
          break;
        case "edit":
          await editChange(root, target, signal);
          break;
        case "describe":
          await describe(root, target, text("message"), signal);
          break;
        case "bookmark":
          await setBookmark(root, target, text("message"), signal);
          break;
        case "squash":
          await squashBelow(root, target, id("destination"), text("message"), signal);
          break;
        case "rebase":
          await rebaseLogChange(root, target, id("destination"), signal);
          break;
        case "abandon":
          await abandon(root, target, signal);
          break;
        case "push":
          if (JSON.stringify(row.bookmarks) !== JSON.stringify(input.bookmarks))
            throw Error("Bookmarks changed. Review them again.");
          await pushChange(root, target, signal);
          break;
        default:
          throw Error("Unknown operation");
      }
      return true;
    } finally {
      writing = false;
    }
  };
}
