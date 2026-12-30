# JJ worktree adapter

The adapter is part of Jello's server plugin, with strategy ID `jello.jj`. It uses
OpenCode's native worktree lifecycle; there is no separate workspace database or
desktop-local filesystem implementation. Install Jello and JJ on the server that
owns the repository. The existing JJ Log, diff and status RPCs work in the new
workspace without special GUI routing.

## Defaults

- Registers only where the canonical project directory belongs to a JJ repo.
  Detection uses filesystem metadata, not a working-copy snapshot or Git scan.
- Creates a fresh child of the local `main` bookmark. If absent, uses `@`,
  including the source's current edits. A conflicted `main` resolving to multiple
  commits stops creation. Jello does not fetch or move bookmarks.
- Desktop can still display **from HEAD** on detached checkouts. When Desktop
  sends no explicit branch, Jello applies this default at creation time.
- Explicit starting refs must resolve to one commit. They are pinned before
  creation; native `branch` means starting ref, not a new bookmark name. Ref
  resolution is non-snapshotting; literal `@` resolves during workspace creation
  so it includes current edits. Other revsets containing `@` use the last snapshot.
- Generates a unique workspace name independent of destination basename, so two
  workspaces named `task` in different directories do not collide in JJ.
- Preserves the source's sparse patterns instead of expanding a large repo.
- Lists through a structured, non-snapshotting JJ template. No checkout-content
  scans, default-log traversal, fetches, full diffs, background timers or eager
  workspace discovery at plugin startup.
- Uses OpenCode's saved inventory for normal UI reads. Explicit refresh probes
  workspace metadata sequentially and skips missing/unavailable root records.
  Permission errors and malformed metadata fail discovery instead of pretending
  the repository is empty.

Creation/removal have a ten-minute command budget; metadata reads have thirty
seconds. All command output is bounded and operations honor cancellation. JJ
capabilities are checked lazily and cached after success. Creation/removal are
serialized per resolved JJ store within the server process, including across
Jello location instances. Other stores are independent.

## Configuration

Use Jello's existing plugin entry; do not add a second copy of the plugin. Example:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "worktree": { "directory": "../worktrees" },
  "plugins": [
    {
      "package": "opencode-jello",
      "options": {
        "jjWorktrees": {
          "command": "jj",
          "colocate": true,
          "sparsePatterns": "copy",
          "start": "main",
          "readTimeoutMs": 30000,
          "writeTimeoutMs": 600000,
          "maxOutputBytes": 8388608
        }
      }
    }
  ]
}
```

All fields are optional; the example shows defaults. Unknown fields and invalid
budgets are rejected. `command` is one executable/path, not shell text; it can
point to a site-specific JJ wrapper for unusual storage/configuration needs.
Only the adapter uses this override; other Jello JJ actions still use `jj` on PATH.

- `sparsePatterns`: `copy`, `full`, or `empty`. `empty` permits a cheap, initially
  unpopulated checkout; expand it deliberately with JJ later.
- `start`: `main` (default), `current` to always start from `@`, or `parents`
  for JJ's native sibling-change behavior. An
  explicit starting ref overrides this default. Multi-parent sources are left to
  JJ rather than flattened into a single Git-style branch.
- `colocate`: defaults to `true` for OpenCode project discovery. `false` is an
  advanced escape hatch: OpenCode 2.2.5 resolves these directories as separate
  projects **even when created through its worktree API**. The adapter can manage
  them, but does not repair native project grouping. Primary non-colocated repos
  also need host-discovery validation. Creation is refused while OpenCode still
  identifies the project as `global` (for example before its initial commit),
  rather than saving a workspace under a project identity that may change.
- `jjWorktrees: false`: leave the previous/bundled strategy selected. Recorded
  Jello-owned entries still require the adapter enabled to remove them.

OpenCode activates worktree strategies from the project's canonical checkout.
Changing `from` changes the source workspace, not the configuration root. Local
plugin option changes are hot-reloaded by OpenCode; use `/reload` when adopting
new server implementation code, rather than relying on a GUI-only rebuild.

## Switching between Git and JJ

Jello watches the canonical checkout for `.jj` appearing or disappearing. Once
the filesystem event arrives, new worktrees use JJ when the marker is present
and the previous adapter (normally Git) when it is absent. This only refreshes
OpenCode's worktree strategies. It does not convert existing worktrees, move
sessions, or change files. Finish removing any unwanted JJ workspaces through
JJ before switching away; keep the JJ store if you need its history.

The watcher is nonrecursive and runs on the server. On filesystems that don't
deliver change notifications, use `/reload` after switching. If `.jj` exists
but is incomplete, repair it before creating a workspace.

## Cleanup from JJ Log

On Home, New Session or in a session’s JJ Log, use `working_copies()` to see
all workspace revisions. Each revision carries its workspace names and paths
in the existing log response. **w** asks OpenCode to create a workspace and
verifies its parent against the full selected commit ID before opening a new
draft. The original draft stays open. Jello copies plain text when it can
verify the new, empty composer. Attachments and quotes stay in the original.

Right-click the revision and choose **Cleanup Workspace…** for the desired
workspace. In an idle top-level project session, choose **Cleanup Workspace…**
from the command palette. You can also right-click an idle session in the
session list and choose the same action without opening it. Jello checks the selected
session’s directory on demand. Only linked JJ workspace roots are eligible.
Check the directory, commit and list of sessions, including archived sessions.
**Ignored files in a colocated workspace are permanently deleted.** Move
anything valuable elsewhere first. A changed snapshot requires another review.

Empty submodules need no extra confirmation. For populated submodules, the
dialog lists the paths and asks you to delete their contents with the workspace.
JJ does not snapshot changes inside them. If another submodule gains files
after review, cleanup stops for a new confirmation.

When cleaning up the current workspace, Jello runs cleanup from the main
checkout. OpenCode moves the same session to main and records the directory
change in the conversation. JJ Log reopens main’s default log and selects the
same revision. If the revision falls outside the loaded rows, the log shows
it alongside `@`. If JJ discarded it, selection falls back to main’s working
copy. Selecting a revision leaves main’s working copy unchanged.

Cleanup checks the registered JJ name, checkout and store, verifies the
Git worktree and index when colocated, and refuses main, nested,
conflicted, sparse or otherwise unverifiable targets. Non-colocated cleanup
requires every file outside submodules to be in the JJ snapshot. Close drafts and terminals and
finish jobs, shells and queued work first. Desktop checks activity through the
selected server’s API; missing activity information stops cleanup.

The server rechecks the reviewed session list, moves each chat with OpenCode
`session.move` and verifies its destination. Desktop checks activity again,
then the server rechecks the checkout and sessions before `jj workspace remove`
and refreshes OpenCode’s inventory. These steps are separate operations. If a
move fails, inspect the session locations before retrying. Completed moves
stay in main and the checkout remains. Avoid concurrent writers: other clients
and processes can still start work between checks.

### Workspace teardown

To stop project services during **Cleanup Workspace…**, create `.jello.json`
in the main checkout on the OpenCode server:

```json
{
  "workspace": {
    "teardown": "docker compose down"
  }
}
```

Every cleanup entry point shows the command for confirmation. Jello
runs it once per cleanup attempt in the linked workspace, before moving any
sessions. Review any scripts it calls: relative paths resolve in that workspace.
Use a command that can safely run again if a later check stops cleanup.
Native worktree removal and direct JJ commands bypass this menu hook.

The shell (`/bin/sh` on Unix, `cmd.exe` on Windows) inherits the server
environment plus `JELLO_WORKSPACE_ROOT`, `JELLO_WORKSPACE_NAME`,
`JELLO_MAIN_ROOT` and `JELLO_WORKSPACE_COMMIT` (the reviewed commit ID).
For example, to call a script from main on Unix, use
`"teardown": "\"$JELLO_MAIN_ROOT/scripts/down\" \"$JELLO_WORKSPACE_NAME\""`.

If the file or setting is absent, cleanup proceeds as usual. Invalid config,
a changed command, nonzero exit, timeout or excessive output stops cleanup.
The command uses `jjWorktrees.writeTimeoutMs` (capped at two minutes) and
`jjWorktrees.maxOutputBytes`.
Jello rechecks activity and checkout state after teardown. It cannot undo
side effects of a command that ran before cleanup stopped.

## Removal and recovery

Jello removes through `jj workspace remove`, never recursive filesystem deletion,
`git worktree remove`, or a `workspace forget` fallback. The directory must be an
exact registered workspace root in the same JJ store. The main/canonical
workspace, root symlinks, unrelated repos and parents of other registered JJ
workspaces are refused even with force. Repository identity is rechecked before
the destructive command. Renamed JJ workspace names are resolved from inventory.

Without force:

1. Snapshot/check the target's working-copy change. Nonempty changes request
   OpenCode's force confirmation using `Worktree.OperationError`.
2. Sparse checkouts require confirmation because out-of-pattern files may not
   be snapshotted.
3. Require a matching Git checkout, with no untracked/ignored files or directories.
   The check includes ignored build outputs, but collapses untracked directories
   instead of recursively enumerating their contents. Populated submodules
   or an inconclusive safety check require force too.

**Force permanently deletes ignored/untracked files.** JJ snapshots tracked edits
as part of removal; this is not a backup of everything on disk. Stop editors,
builds and other writers before removing a workspace. Jello checks this server's
session busy/idle markers in paginated reads and refuses removal while a running
session uses the target, including force removal. This check is best-effort, not
a filesystem lock, and cannot detect another server, external process or every
background task.

During cleanup review and native non-force removal, Jello enables JJ’s
`snapshot.auto-update-stale` for the linked checkout’s snapshot only. This can
update files before you confirm deletion. JJ may preserve local edits on a
separate divergent revision. If the resulting commit differs from
the one selected in JJ Log or has conflicts, cleanup stops for review.

A cancelled, timed-out or failed creation can leave a partial workspace. Jello leaves it intact
and reports the destination and underlying failure; inspect JJ inventory and files
before retrying. Removal failures likewise propagate rather than claiming success.

Destinations must not overlap existing JJ workspaces; use a separate checkout
directory rather than nesting under tracked files. Symlinked parent directories
are normalized. JSON-escaped paths/names, long timeouts, configurable output
limits and resolved store identity accommodate spaces, Unicode, external store
links and remote filesystems without shell interpolation.

## Ownership and concurrency limits

OpenCode preserves a worktree's recorded owner. New native creates are tested to
remain `jello.jj`-owned after refresh, even though Git also discovers colocated
workspaces. Previously Git-owned checkouts are **not automatically migrated**;
do not assume their native Remove button invokes Jello's safety checks. Manage
legacy JJ workspaces with JJ directly until host-level ownership migration exists.

The queue is local to the server process and only covers adapter operations.
It is not a lock against Jello history mutations, JJ commands in terminals, or
other OpenCode servers. JJ handles concurrent operations, but users still need
to resolve stale checkouts, divergent operations and conflicts. This feature
does not synchronize independent clones or copy OpenCode sessions between servers.

## Tests

```sh
bun --conditions=browser test src/features/jj/worktrees/strategy.test.ts
JELLO_TEST_OPENCODE=1 bun --conditions=browser test src/features/jj/worktrees/native.test.ts
```

The opt-in native test uses isolated repositories/configuration/data directories,
the installed OpenCode CLI and no model calls. It verifies Jello loading, native
create/discovery/refresh/ownership/removal, a real Jello status RPC in the new
workspace, JJ Log creation at a non-default revision, cleanup with open, child
and archived sessions, the directory-change notice, preservation of a workspace
edit, JJ → Git → JJ on one running server, and the non-colocated
project-grouping limitation. Tested with JJ 0.47.1 and OpenCode 2.6.7;
desktop UI interactions and genuinely huge/remote repos
still need hands-on validation.
