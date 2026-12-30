# Jello

A native [OpenCode Desktop plugin](https://opencode.ai/docs/build/plugins/gui/)
for JJ review, side chats, Relay and inline chat references. Targets Desktop
**2.6.6**, GUI contract **1.22**, and the matching OpenCode server.

## Native Jello tab for the T3 Code fork

Keep Jello at `~/programs/jello` and the matching T3 fork at
`~/programs/t3code-jello`. Build Jello before the frontend. The frontend
imports the generated Solid module and loads it only when Jello opens.

```sh
cd ~/programs/jello
bun install --frozen-lockfile
bun run build:native
cd ~/programs/t3code-jello
pnpm --filter '@t3tools/web...' install --frozen-lockfile
pnpm --filter @t3tools/web run build
```

In T3 Desktop choose **View → Use Custom Frontend…**, select the fork's
`apps/web/dist` directory, inspect the path and accept the trust prompt.
Open the right panel and choose **Jello** from the launcher or the **+**
menu. **J** selects it while the menu is open. To undo activation, choose
**View → Restore Bundled Frontend**. Rebuild both bundles after viewer edits.

The tab follows the active thread's project or worktree. It runs a dedicated
worker via T3's terminal connection on the checkout machine. It
requires terminal read and operate permissions, a POSIX-compatible shell,
Bun and JJ in PATH, and this repo with its dependencies installed at
`~/programs/jello` on each host. No listener or port forwarding is needed.
The worker closes when you leave the tab and exits after six idle minutes
if disconnected. Use **Reconnect** after suspension. The log remembers
the revset, recent queries, split and selection by checkout and thread
until you reload T3.

Press **?** for searchable actions or right-click a revision. Use **/**
to filter, **Shift+L** for revsets, **j/k** to move, **Shift+J/K** for
parents and children, **@** for the working copy and **b** for bookmarks.
**Space** pins a base. **l/h** enters and leaves the file list. **d**
expands the diff in the current panel. **p** toggles the preview,
**Shift+P** moves it and **Ctrl+H** enlarges it. Drag the divider to resize.
Use **Ctrl+D/U** to scroll the patch, **y/Shift+Y** to copy change/commit
IDs, and **Esc** to back out.

Review a change with **Enter** (describe), **n** (new), **e** (edit),
**c** (commit), **Shift+B** (bookmark), **Shift+S** (squash), **a**
(abandon), or **Shift+G** (push). With **r**, select the destination then
press **Enter** to review a single-change rebase. Confirm the dialog before
any write. A push goes to the configured Git remote. If a connection drops
during a write, verify the log before repeating the operation.

Run `bun run test:native` for a Chrome test against a disposable checkout.
The native worker is the only T3 entry point that supports writes. The
HTTP fallback below remains read-only.

## Stock T3 Code · standalone Preview fallback

Install dependencies with `bun install` on the checkout machine. Import **Jello · JJ Log**
from [t3.json](t3.json) in T3 Project Actions, or run the same command from this repo:

```sh
bun run build:web && bun run serve
```

Open the private URL printed by the terminal in T3 Preview. If Preview drops
the fragment, paste the full link into the connection screen. Verify the
checkout in the header before reviewing. The URL grants read access to the
repository while the server runs. Keep it out of chat and shared logs.
Stop with Ctrl+C. A restart creates a fresh link.

For another JJ project, build once here, then create a T3 project action
that runs this entry point **from the target checkout**. Substitute the
absolute path on the machine hosting that project.

```sh
bun /Users/drew/programs/jello/src/hosts/web/serve.ts
```

Each launch resolves the current directory with `jj root` and listens on a
fresh IPv4 loopback port. On remote hosts forward that port through T3 or
SSH and open the forwarded loopback address with the same fragment.
For example, if the terminal prints port 49321, use
`ssh -N -L 127.0.0.1:49321:127.0.0.1:49321 my-host`.
If the local port is busy, change the first port and the browser URL.

For a dedicated checkout you can instead set `JELLO_PORT=43127` before
the serve command and set the action's Preview URL to
`http://127.0.0.1:43127/`. Enable automatic Preview and paste the private
link when prompted. Reload if Preview opens before startup. Use a unique
port per checkout. A collision fails the launch, and a previously open
page can still belong to the other checkout. The supplied action uses
dynamic ports for this reason.

- **j/k** or arrows move through the graph. **Shift+J/K** follows a parent
  or child. **@** finds the working copy within the loaded revset.
- **/** filters loaded revisions. Apply a revset to query JJ. Load pages
  of 100 up to 2,000. **Space** pins a snapshot, then select another
  revision to compare. **Esc** clears the pin or filter.
- **Revision files** lists the selected revision's own files. **Status**
  reads the working copy. Normal JJ log and status reads can snapshot
  working-copy edits. The web host exposes no mutation commands.
- Preview patches are capped at 2 MiB. Full JJ Diff remains in OpenCode.

Run `bun run test:web` for a browser smoke test with Chrome, Node.js,
Bun and JJ. Set `CHROME_BIN` to use another Chromium executable. The test
uses a temporary repository and a local TCP forward.

## Install locally

```sh
bun install
bun run build
```

Add the absolute path to this package to `plugins` in the desktop machine's
`~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/Users/drew/programs/jello"]
}
```

Enable **Jello** under **Settings → Extensions → Plugins**. Desktop asks for
`server-write` because the plugin creates, prompts and archives sessions and
calls its server RPCs. It also asks for `windows` so the diff viewer can read
the display scale and align highlights with the text. Approval is tied to the
GUI files; approve the new version when upgrading from Electron or rebuilding.
Use **Reload** there if Desktop is still showing the previous GUI.

For remote projects also install the package on the server that owns the
checkout. The server needs `jj` (0.47.1+ for Stack and worktrees) and Node.js
22.22.2+ for TypeScript intelligence. See [JJ worktrees](docs/jj-worktrees.md)
for workspace configuration. The existing `jjDiffBase`, `jjStackPrefix`,
`jjWorktrees` and `artifactGuidance` server options apply.

## Native controls

| Action | How |
| --- | --- |
| JJ Log | `/jjui`, `/jj`, `/tree`, **⌘⇧J** or **JJ Log** in the panel menu. Browse revisions and preview patches side by side. Press **d** for the full diff or **?** for searchable actions. |
| Stack | `/stack` or **⌘⌥J**. Drag a bookmark heading onto a change, select a group, or Shift-click the second endpoint of a range. |
| Commit | `/commit` or **Commit** in the bottom bar. Review the working files, enter a message and press **⌘Enter**. |
| JJ Diff | Use the range picker above the revision. Press **?** to search [JJ Diff shortcuts](#jj-diff), or ⌘-click a working-copy file to peek at its source. |
| Peek source | Click a TypeScript or JavaScript symbol to enable the query toolbar. Use **F12** for definitions, **Shift+F12** for references and **Shift+K** for hover information. **Alt+Left/Right** navigates history. In a source card, click a symbol for hover information or ⌘-click for its definition. |
| Side chat | **+ Side chat**, **⌘⌥N**, `/side`, or `/side question`. Only the child receives the question. Both sessions share files. |
| Sessions | `/sessions` shows the project tree, recovery controls and Relay inbox. Relay saves completed work for the parent; **Attach Relay** adds it to the parent's draft for review. |
| Session Replay | `/replay` opens the first recorded edit. **j/k** or arrows step through edits, **h/l** jump between hunks and **Esc** closes. |
| Prompt suggestions | Press **Tab** or click **⇥ Tab** to insert a suggested follow-up for editing. **Esc** dismisses it. |
| Move session to local repository | In the command palette, run **Move session to local repository** to move the idle session to the project’s main checkout on the same server. The worktree and its files stay in place. |
| Preferences | **Settings → Jello** controls JJ status, review layout, wrapping and side-chat visibility. Choose **Sonokai** under Appearance. |

Use Ctrl in place of ⌘ on Windows and Linux. **Hide side chats** uses
`Sessions.SetOwner` for the host's session and tab lists once a project is
visited. The native API doesn't promise to filter Inbox or search results.

**Settings → Jello → Suggest the next prompt** is on by default. After a
successful turn in the active session with an empty composer, Jello asks the
session model for a short follow-up. This extra request counts toward session
usage and cost. It adds nothing to chat history and never sends the suggestion.

Replay shows each file edit in order in a full-screen dialog. Click a group
of consecutive commands to expand or collapse it. Failed commands are marked
even when collapsed. Navigation skips commands, prompts, replies and errors.
**[ / ]** jump between
edits to the same file, **g/G** select the first/last loaded edit, **t**
toggles split view and **Ctrl+D/U** scroll half a page. Stepping past the
last edit loads more history. **Combined diff** shows the net change for
the selected prompt. When only tool inputs survive, **Relative lines**
indicates excerpt numbering. Replay never executes commands or restores files.

**Explain changes** asks for confirmation before sending the prompt and
edit excerpts to the session model (or the default model). This can incur
model charges. The generated overview and step annotations stay in the
dialog. Available for fully loaded chapters with 1–32 recorded edits.

Complete `jello-quote`, `jello-diff`, `jello-stack` and `jello-session` JSON
fences render native cards. Use `jello_references` for actual IDs. For example:

```jello-quote
{"path":"desktop/init.ts","startLine":1,"endLine":6,"highlight":[2,"4-5"]}
```

JJ Diff, JJ Log previews and `jello-diff` cards use Jello's own virtualized
viewer. Drag over line numbers to select whole lines, or over code to select
text. **⌘C / Ctrl+C** copies the selected side without line numbers or wrap
markers. Shift-click a line number to extend a selection. Double-click a word
or triple-click a line to select it. Dragging doesn't create a comment yet.

Source previews use lightweight JavaScript and TypeScript highlighting. Blood
files use the shared Blood lexer in both web and native previews.
Desktop stores its own preferences. Existing server-side side-chat links and
Relay receipts use the same records.

### JJ Log

Inspired by [jjui](https://github.com/idursun/jjui). The graph starts at the
working copy when it’s in the log. Circles are mutable changes, diamonds are
immutable, and a dotted line means a parent is outside the current view.

Choose a directory and press **⌘⇧J** on Home or New Session. On New Session,
you can also click **JJ Log**. Select a revision and press **n** or click **+** to create a child
change in that checkout. The log selects the new working copy and leaves
the chat draft intact. Press **?** for actions, including Describe, Edit,
Set bookmark, Squash, Rebase, Commit, Abandon and Git push. The popup
supports patch previews and comparisons. Full JJ Diff uses the session panel.

On New Session, **Choose worktree** (⌘⌥O) selects an existing workspace for
the current draft. **from HEAD** selects a base branch for a new worktree.

Workspace labels end in `@`. Hover for full names and paths, or search by
either. Right-click a revision and choose **Open workspace draft** to open
an existing workspace in a separate tab. Choose **Cleanup Workspace…** from
a revision’s menu, an idle session’s context menu, or the command palette
in an idle top-level project session. You
can clean up a linked JJ workspace without opening the session. Linked chats move to main and get a
directory-change notice. JJ Log keeps the revision selected if it survives.
Set [`workspace.teardown` in main’s `.jello.json`](docs/jj-worktrees.md#workspace-teardown)
to run a shell command in the linked workspace before moving chats.
[Review the cleanup safeguards](docs/jj-worktrees.md#cleanup-from-jj-log)
before confirming: removing a workspace can permanently delete ignored files.

| Keys | Action |
| --- | --- |
| **w** | Create a workspace with the selected commit as its parent and automatically switch to a new draft there. The original draft keeps its text and attachments. |
| **Shift+X** | Review cleanup for the selected revision’s linked workspace. If several share the revision, choose one first. |
| **j / k**, **↓ / ↑** | Move through revisions or files. **Shift+J / K** follows a parent or child in the graph. **@** jumps to the working copy. |
| **Ctrl+D / Ctrl+U** | Scroll the diff preview down / up half a page while keeping the selected revision or file. |
| **/**, **Shift+L** | Search loaded revisions locally, or edit the JJ revset. In the revset picker, use **↑ / ↓** for presets and recent queries, **Tab** to edit, **Enter** to apply. An empty revset restores the default. |
| **p**, **Shift+P** | Toggle the preview or move it below the graph. Narrow panes stack automatically. **Ctrl+H** enlarges the preview. Use **? → Shrink preview** to shrink it. |
| **l / h**, **d** | Browse changed files, return to the graph, or show the selected diff (preview in the popup, full JJ Diff in a session). |
| **Space**, **Esc** | Pin a comparison base, then move to preview the difference from that snapshot. **Esc** backs out of the current mode. |
| **r** | Pick a new parent with **j / k**, then press **Enter** to review and confirm. Only the selected change moves; descendants stay behind and may be rewritten. |
| **Enter**, **n**, **e**, **c** | Describe, create a child, edit a change, or commit the working copy. |
| **b**, **Shift+B**, **Shift+S**, **a** | Toggle bookmarked revisions, set a bookmark, squash into a parent, or review an abandon request. |
| **Shift+G** | Review and confirm a Git push of the selected revision’s bookmarks. |

The log loads in groups of 100 up to 2,000 revisions. **Ctrl+R** refreshes it.
Moving quickly skips intermediate preview requests. The six most recent
patches are cached by exact commit IDs, and file navigation reuses the loaded
patch. Previews above 2 MiB offer a link to JJ Diff.

### JJ Diff

These shortcuts apply in the full JJ Diff panel. The JJ Log preview keeps its own bindings.

Click the filename in a single-file diff header to open the working file in a
side tab. In either mode, double-click a file in the tree to open it. Multi-file
headers collapse and expand their sections.

| Keys | Action |
| --- | --- |
| **h / l**, **← / →** | Previous / next file in tree order. **g / Shift+G** jumps to the first / last file. |
| **j / k** | Center the next / previous hunk in the full diff. **j** starts at the first hunk and **k** at the last. **Esc** dismisses the hunk counter and keeps the file filter. |
| **Ctrl+D / Ctrl+U** | Scroll the diff down / up half a page. |
| **/** | Filter files by path. Use **↓ / ↑** to browse matches and **Enter** to return to the diff. Navigation stays within the visible filter until **Esc** clears it. Narrow panels open a file picker. |
| **f**, **t**, **c** | Show or hide the file tree instantly, switch unified/split layout, or toggle single/multi-file mode. |
| **e**, **o** | Toggle unchanged lines in single-file mode, or peek at working-copy source. |
| **y / Shift+Y** | Copy the file path / short change ID. |
| **r**, **? / F1** | Refresh the diff, or search and run an action. |

## Development

- `desktop/init.ts` defines the native window. `desktop/host.ts` owns
  per-window reads, refresh scheduling, and server/directory routing.
  The server entry is `src/index.ts`. Both reuse the feature models in `src/`.
- `desktop/diff/` ports the [OpenCode 2.6.7](https://github.com/anomalyco/opencode/tree/v2.6.7/packages/desktop)
  and [Rune](https://github.com/anomalyco/rune/tree/591bc516d500b169855c176a50eab40f38c11dec/crates)
  viewer to the GUI SDK. The parser and MIT notice live in
  `src/features/jj/diff/patch.ts`. The server sends syntax spans with the
  patch; the viewer uses local highlighting when spans are unavailable.
  `bun scripts/diff-themes.ts` refreshes the built-in syntax palettes.
- `bun run build` bundles for the Desktop VM and copies the manifest into
  `dist/gui/`. `bun run dev` watches both sources and the manifest. Publish
  the package with both `src` and `dist/gui` included.
- `bun run typecheck` checks both TypeScript environments. `bun run test`
  includes a native bundle smoke test. `bun run test:gui` runs the legacy
  browser fixtures for comparison.
- To check the native plugin without opening another window, use the matching
  2.6.6 Desktop executable with `--plugin-dir "$PWD/dist/gui" --plugin-index
  --scene session --snap /tmp/jello-session.png`. The built-in session scene
  is offline; use a real session for live server actions.

<details>
<summary>Electron reference: previous UI, shortcuts and feature details</summary>

The following notes describe the earlier Solid UI. See the native controls
above for current gestures, settings and installation.

## Side Chats and Relay

Click **+ Side chat** above the composer, use **⌘⌥N** (Ctrl+Alt+N), choose
**New Side Chat**, or type `/side`. `/side investigate the test failure` names
the chat from the first line and sends the question **only to the child**.
Without an argument the child opens with a separate blank draft. The desktop
slash command passes plain text; images, path attachments and comment chips
stay in the parent. Inline mentions become text.

The parent can keep working. The child inherits settled history up to any
staged undo. With an empty source, Jello creates a linked empty session instead.
**Both chats share files and edits.** The header indicates inherited history;
OpenCode still displays those rows in the native timeline.

**Back · name** returns one level. Click a named child to reopen it, including
after closing its tab. Running, failed and ready icons update without an open
panel. **+N more** opens the project hierarchy after eight direct children.
Change pill visibility in **Settings → Jello → Side chats**.

Toggle **Sessions** with `/sessions` or open it from the panel menu. The tree
includes ordinary conversations and marks ordinary forks separately. Only
registered Jello links nest. **Family actions → Start fresh sibling** creates
an empty chat with the same parent. For an interrupted start, return to the
original session to copy the input or retry in the existing child.

**Hide side chats in the native sidebar and Inbox** is on by default in Jello settings.
This experimental CSS filter hides linked chats in Inbox (including Working) and supported vertical layouts
once you visit the project. Turn it off to restore rows immediately. Search,
counts and keyboard navigation can still include them. See [Desktop capabilities
and verification](docs/side-chats.md).

1. In an idle child choose **Relay to parent** or **Relay & archive**. Relay
   stages new completed work since the fork or last accepted relay. Review
   warnings for different directories or a missing relay marker after undo.
2. In the parent's **Relay inbox** pill or **Sessions → Relay inbox**, expand a receipt to review
   the quoted digest and file list. Choose **Attach Relay** to add it to the
   current draft, then send that draft when ready. Staging never prompts,
   interrupts or wakes the parent. The SDK has no atomic next-prompt delivery
   acknowledgement, so attachment is explicit. Receipts remain available
   even if you discard a draft.
3. Archive one session or confirm the family count to archive descendants too.
   Queued or running sessions block archiving. A failed archive leaves an
   accepted relay intact. Archive operations use native session updates and
   can partially complete if a later update fails.

Relays up to 24,000 characters are direct. Larger digests can make **one
stateless model request** (up to 120,000 input characters, 30-second timeout),
with a marked excerpt if unavailable. Digests omit reasoning, raw tool logs
and attachment bodies; secret filtering is best-effort. Session links and
receipts persist in server plugin storage. See [the architecture notes](docs/architecture.md)
for boundaries and failure recovery.

## Interactive chat references

On a session screen, complete Markdown fences with one of these languages can
render interactive cards. Each example is a single JSON object. Replace paths
and IDs with actual references; `jello_references` lists recent same-project
sessions and full JJ IDs from the last snapshot. Set the server plugin option
`"artifactGuidance": false` to disable the agent instructions and helper.
Existing cards still render. Incomplete fences, invalid JSON and other languages
keep OpenCode's normal code rendering.

```jello-quote
{"path":"src/features/jj/diff/server.ts","startLine":6,"endLine":9,"highlight":[6,"7-8"]}
```

Quotes read current working files. Click a TS/JS identifier or press Enter
for hover information; Cmd/Ctrl-click or **F12** for a definition peek. Use
←/→ between symbols. Refresh, wrap, copy the source, or open its file at the
selected lines. Ranges are inclusive and 1-based; `line` selects a single line.

```jello-diff
{"path":"src/features/jj/diff/tab.ts","scope":"pr","startLine":12,"endLine":48,"highlight":"20-24"}
```

`pr` defaults to the last JJ snapshot of `@` against the default-branch
common ancestor. To follow a particular revision, add `head`. For a single
Change use `"scope":"change"` **and a full `head` ID**. A full Change ID
follows rewrites; use an exact commit for a divergent version. To compare an
explicit exclusive base with a head, use `pr` with both `base` and `head`.
No revsets or short IDs. Preview ranges use new-side lines. Pure deletions
anchor to the preceding surviving line, or line 1 at the beginning of a file
or for a deleted file. Switch unified/split, copy the patch, or open the
comparison in JJ Diff. Historical previews never start working-copy LSP.

```jello-stack
{"title":"Opening a diff","frames":[{"symbol":"openRevisionDiff","path":"src/features/jj/diff/navigation.ts","line":10,"tag":"GUI"},{"symbol":"open","depth":1,"note":"Selects a review tab"}]}
```

This is a call chain. Expand a frame to fetch its source, click its path to
jump, or copy the chain. Frames without a location are text only.

```jello-session
{"sessionId":"ses_replace_with_real_id","title":"Investigate intermittent failure"}
```

Session links show the server's title and state, with an optional caption.
They only resolve inside the routed server and project. Missing or inaccessible
sessions show as unavailable.

Keep references under 16,384 characters. Paths must be workspace-relative;
absolute paths, traversal and escaping symlinks are rejected. Excerpts support
up to 400 lines (line numbers through 1,000,000), 100 highlight ranges, 64 KiB
of UTF-8 text and 4 MiB source files. Call chains allow 24 frames, depth 0–6.
Use ordinary language fences for proposed code, never inline source or patches
in a reference.

## Sonokai theme

Choose **Sonokai** under **Settings > Appearance > Theme** (requires OpenCode
2.2.6 or newer). Jello registers it without changing your current theme.
The dark variant adapts [Zed Sonokai](https://github.com/ciathefed/zed-sonokai)
with custom charcoal surfaces and orange properties from Drew's dotfiles,
plus softer cyan class/object colors. The light variant follows the configured One Light
counterpart. Zed-only features (cursor, selection, search highlights, terminal
ANSI overrides, and syntax font styles) aren't mapped to unsupported theme tokens.

## JJ feature

### Stack and range picker

Use `/stack`, **⌘⌥J** (Ctrl+Alt+J), or **Stack** in the panel menu. Stack
follows actual parents down from the unique tip above `@` to the common
ancestor with the default branch. Each local bookmark ends a group; Changes
above the highest bookmark are **Local WIP**. Group totals sum per-Change
additions and deletions. The working copy shows its changed files. Collapse
groups and select Changes independently per session and checkout.

- **↑/↓** or **j/k** select; **d**, Enter on a subject, or double-click opens
  the Change diff. **n** inserts a Change after the selection, rebasing its
  descendants. **m** describes, **e** edits, and **a** confirms abandonment.
- **b** or **Start group** creates a boundary. Set `"jjStackPrefix":"drew/"`
  for prefixed suggestions. Drag a bookmark heading to a Change to preview
  the resulting counts, release to move, or hit Escape to cancel. Use
  **Alt+↑/↓** on the heading for single steps. Moves cannot cross or replace
  another boundary. **Remove bookmark** uses `jj bookmark forget`: it keeps
  the Changes and untracks corresponding remotes locally. **Rename** uses
  `jj bookmark rename`. Stack runs no fetch, push or PR operations.
- **Diff group** opens the combined patch. In JJ Diff's range dropdown,
  select a Change, a group, or **Full Stack**. Drag across contiguous Changes
  in either direction, Shift-click, or use **Shift+↑/↓** then Enter. Escape
  dismisses the dropdown. Endpoints are inclusive; the lower endpoint's
  parent is the exclusive base. Full Stack uses the true common ancestor.

Stack supports up to 250 Changes. Ambiguous tips, merges, other branches,
divergent versions, protected names, or conflicting/multiple boundaries lead
to a read-only view or a prompt to inspect JJ Tree. The same `jjDiffBase`
setting as JJ Diff applies. JJ **0.47.1+** is required on the server.

### JJ workspaces / OpenCode worktrees

Jello registers a JJ worktree adapter automatically in JJ projects. OpenCode's
normal worktree create/list/refresh/remove flow then manages real **JJ workspaces**
instead of Git-only checkouts. Requires JJ **0.47.1+** on the server. Ordinary Git
projects keep their existing adapter. When you add or remove `.jj` in the main
checkout, Jello switches the adapter for new worktrees while OpenCode stays open.

New workspaces start from the local `main` bookmark by default. Without `main`,
they inherit the source's current change, including snapshotted edits. Explicit
branch choices take precedence. Jello leaves bookmarks in place. Sparse patterns are
copied, and colocation is enabled for native project discovery. The host still
owns destination naming and `worktree.directory`.

Configuration, safety rules, and large/unusual-repo options are documented in
[JJ worktrees](docs/jj-worktrees.md). Set Jello's plugin option
`"jjWorktrees": false` to opt out. Existing worktrees retain their recorded owner;
enabling Jello does not automatically take ownership from Git.

### JJ Tree

Press **⌘⇧J** to open JJ Tree and focus it for keyboard navigation (even if it is
already open). This app-wide shortcut also works from text fields and is
customizable under **Settings > Shortcuts**.
Run `/tree` (or `/jj`), or choose **Open JJ Tree** in the command palette (⌘⇧P),
to open the **JJ Tree** panel for the current session's directory. It renders a
native commit list with colored SVG ancestry lanes, working-copy rings, immutable
diamonds, bookmarks, and conflict/divergence badges. Requires `jj` on the OpenCode
server's PATH.

Local bookmark badges are blue; remote bookmark badges are green.
Bookmark badges preserve JJ's notation: `main*` differs from a tracked remote,
and `main@origin` shows the remote's position when it differs from the local
bookmark. Synced tracked bookmarks appear once, without a suffix. These reflect
the last fetched remote state; refreshing the tree does not fetch from Git.

The view respects the repository's default `jj log` revset. Dashed, capped edges
indicate parents outside the displayed history; they do not infer connections
through hidden revisions. Load more adds 100 revisions at a time (up to 2,000).
Other non-archived conversations in the same server/project's JJ workspaces appear
as clickable session badges on their exact working-copy commits. A green dot
indicates a running session; hover shows its workspace/path. More than three
sessions on a row open a picker. Sessions outside the configured log view are
listed below the graph instead of changing your revset. Positions reflect JJ's
last snapshot, not unsaved file edits, and load independently of history without
scanning other checkouts. The lookup covers the latest 2,000 root conversations;
archived sessions and subagent conversations are omitted.
Each commit row shows its subject, author and age; there is no separate selection
details pane. Use ↑/↓ to navigate, Enter or double-click to open a diff, and **@**
to jump to the working copy. Refresh runs every 10 seconds while the window is
visible, when returning to the app, reopening the panel, and after committing;
the toolbar also has a manual refresh action. Requests never overlap.

Right-click a change and choose **Abandon** to run `jj abandon` on that exact
commit. Immutable changes have the action disabled. JJ rebases descendants onto
the abandoned commit's parents; abandoning the working copy starts a new empty
change. The tree and status bar refresh after success, and errors appear as toasts.

**Edit** runs `jj edit` on the clicked mutable change, switching the working copy
to it. A progress toast stays visible during the operation, then the tree and
status bar refresh. Immutable changes cannot be edited.

**Squash below** (or **Shift+S** while the tree is focused) squashes the selected
change into a direct parent, not the next visible row. The dialog loads parent
details, including parents outside the current log, and asks you to choose when
there are multiple parents. Immutable sources and destinations are protected.
When both descriptions are nonempty, review a multiline editor prefilled with
the parent's description, a blank line, and the source's description. Otherwise
the one nonempty description is kept (or the result stays empty). Confirming
runs `jj squash --from … --into … --message …` without a terminal editor, removes
the source change, and refreshes the tree and status bar. Errors stay in the dialog.

**Set bookmark** opens a searchable bookmark picker. Choose an existing name to
move it to the clicked commit (including backwards or sideways), or type a new
name to create it. Use ↑/↓ for suggestions and Enter to save. Bookmark lists are
cached for 30 seconds and invalidated after setting a bookmark; failures stay in
the modal, and success refreshes the tree and status bar.

⌘⇧-click a change, or choose **Describe** from the same menu, to replace a mutable commit's description
with a single line. The input starts with its current subject; press Enter to save
or cancel to leave it unchanged. Failures remain visible in the modal.

⌘-click a change to expand or collapse its changed-file list inline, with file
paths and added/modified/deleted markers. The list reads that exact commit, not
the current working copy. Use →/← to expand/collapse with the keyboard. Graph
connections adjust to the expanded rows; long file lists scroll independently.
Expanded changes are remembered per session and directory when leaving and
returning to the panel.

While keyboard focus is inside the tree, a keyboard icon appears to the left of
the repository header. Use **j/k** to select down/up, **n** to create a new change
on the selection, **Shift+B** to set a bookmark, **Shift+P** to push its bookmarks to Git, **l** to expand its files, and
**a** to abandon it after confirmation, **d** to open its diff, **e** to edit it
(switch the working copy with `jj edit`), and **Enter** to
open Describe. Selecting another change collapses other
expanded lists. These shortcuts do not run in text fields, dialogs, or menus;
immutable changes cannot be abandoned.

Click a file to select it inside the change's **JJ Diff** tab with the file tree
hidden. Its toolbar can show the file tree again. Opening the whole change or
another file reuses the same tab rather than creating duplicates. Normal tabs
are keyed by repository directory and full JJ change ID, so snapshots and rewrites
do not change their identity. Divergent versions use separate exact-commit tabs.
Older saved commit/file tab IDs remain readable and are reused when identifiable.

Right-click a change and choose **Diff against default branch** to review the combined
changes across the branch up to that revision. This opens a separate **JJ PR**
tab comparing the common ancestor with the default branch to the selected
revision (PR/three-dot semantics). Changes only on the default branch are excluded. The tab
refreshes while visible and follows rewrites of non-divergent changes, with the
same file navigation, context expansion, and working-copy LSP support as regular
diffs. Detection uses JJ's `trunk()` (including its repo-level override), then local
`main` or `master` if no non-root trunk is available. JJ's built-in trunk detection
recognizes remote `main`, `master`, and `trunk` bookmarks on `origin`/`upstream`.
The base must resolve unambiguously; this action does not fetch from Git.

To override the base in a repo, set `jjDiffBase` in that repo's Jello plugin options:

```jsonc
{
  "plugins": [
    {
      "package": "/path/to/jello", // Use your existing Jello package/path.
      "options": { "jjDiffBase": "master" },
    },
  ],
}
```

The override accepts a literal local bookmark (`develop`) or remote bookmark
(`master@origin`), not a revset. The PR tab title shows the resolved base branch.

A compact, read-only bottom toolbar shows cards for the current revision, parents,
and grandparents:
purple change IDs, blue bookmarks and lock icons for immutable revisions, lime empty markers
(○), and truncated descriptions. Line counts sit next to Commit: yellow `~` for
replacements, green `+` for added lines, and red `−` for deleted lines. Removed and
added lines are paired within each contiguous edit block to count replacements
without double-counting; binary changes do not contribute text lines. Conflicts are
highlighted. Parent details hide on narrow windows. It refreshes
every 10 seconds while the window is visible, and on focus. Open the
tree panel with `/tree`; hover over the status to see the raw output or error.

Click **Parent** or **Earlier** to open a **JJ Diff** tab for that change.
The viewer uses [Pierre Diffs](https://diffs.com/) with syntax highlighting,
unified/split layouts, line wrapping, and a searchable changed-file list. Tabs
remain pinned to their original directory and stable change ID (or exact commit
for divergent versions). Historical tabs resolve the latest version when reopened
or refreshed. A diff of the current working copy shows **@ working copy** and
refreshes about every 3 seconds while visible, when its tab is selected, and on window
focus. It snapshots file edits and follows the same change across rewritten
commit hashes; switching to another working-copy change stops live updates rather
than changing this tab's target. Refreshes retain the existing diff, selected file,
filter, and sidebar, with a small progress indicator and inline retry on failure.
Polling waits for each request to finish, slows down for slow repositories and
errors, and coalesces focus events. Unchanged revisions skip diff generation,
patch transfer, parsing, and rerendering. Background refreshes never replace the
view with a loading screen; the renderer updates in place.
With focus inside JJ Diff, **Ctrl+D / Ctrl+U** smoothly scroll down/up by half
the diff viewport; **j / k** scroll down/up by two lines.
Holding either pair scrolls continuously using a single frame-driven animation,
without waiting for OS key repeat or restarting smooth scrolling on every tick.
Click the diff or Tab into the panel to focus it. Search fields and dialogs retain their normal keys,
and reduced-motion preferences disable the scrolling animation.

The toolbar's **Multi-file mode** toggle stacks all changed files in one scroll
view using Pierre Diffs' native virtualized `CodeView`, with sticky file headers.
Only visible hunks are rendered, so large changes don't mount every diff at once.
The file tree and previous/next actions jump to a file in the stack; scrolling
updates the selected file. Split/unified layouts, wrapping, Vim scrolling, and
live working-copy refresh work in both modes. Switching modes uses the already
loaded patch and does not issue extra JJ commands.
Tabs can be reopened after closing. Binary and metadata-only changes show a summary
rather than text hunks.

### Definition and reference peeks

If the language service gets stuck, run **Restart TypeScript language server**
from the command palette, the symbol right-click menu, or an LSP error message.
It replaces the language-server process for the current workspace and clears its
open-document state, pending lookups, peek previews, and occurrence highlights.
Other workspaces are unaffected. Progress and failures appear as toasts; after a
successful restart, the next lookup reloads the TypeScript project.

Plain-click a TypeScript/JavaScript variable to highlight its occurrences in the
same file using thin rounded outlines and a subtle background tint, keeping
syntax colors intact. Highlights use LSP symbol identity, not word matching, so
shadowed variables are excluded. They remain visible while scrolling in either
diff mode; click an already-highlighted occurrence again or press **Escape** to
clear them. This does not open a peek or search the whole repository. A small
status indicator shows progress during the first language-server lookup.

Right-click a TypeScript/JavaScript symbol on the working-copy side, then choose
**Peek definition** or **Peek references** from its context menu. With a symbol
selected, **F12** peeks its definition and **Shift+F12** peeks references;
**Shift+F10** or the context-menu key opens its menu.
**Cmd/Ctrl-click** opens a definition peek directly; add **Shift** for references.
**Cmd/Ctrl-right-click** opens references directly, skipping the context menu.
Both actions open a read-only modal above the diff, with 32px margins around the
window (16px on small screens), without navigating away or resetting the diff's
scroll position. Select a result to preview syntax-highlighted source
using the diff's light/dark palette, with the target symbol emphasized. The pane
contains a reusable, read-only **full-file view**, not a cropped source snippet.
The entire file is scrollable using the native virtualized renderer; only visible
rows mount. When there is only one result, the result sidebar is hidden.
Works in single-file and multi-file modes.

Within the file view, select a symbol to highlight its occurrences, then use the
toolbar or right-click menu for **Definition**, **References**, **Type definition**,
**Implementations**, or **Hover**. **F12 / Shift+F12** and **Cmd/Ctrl-click** (add
Shift for references) work inside source files too; **Shift+K** shows hover information.
Queries target the file being viewed, so navigation can continue through
definitions and authorized dependencies. **Back/Forward** (**Alt+Left/Right**)
restore visited locations and their result lists, using a bounded document cache.
Wrap and Refresh source actions are local to this view. **j/k** and **Ctrl+D/U**
scroll the source viewport, not the enclosing diff. File gutters use solid signs
for the current JJ change and dim outlines for changes since the main/master
fork (green added, blue modified, red deleted). Solid signs win overlaps.
**Cmd/Ctrl-click a filename** in the diff file tree or a diff section header to
open its working-copy source directly in this viewer, without an LSP lookup.
This also works in multi-file mode; ordinary header clicks still copy the path.
Files missing from the working copy show a source-loading error with retry.
Signs load separately without blocking source navigation; refresh source to
reload them. Missing or ambiguous main/master baselines show current signs only.
Content checks suppress signs if the source differs from the pinned JJ snapshot.
**Escape** goes back one file
navigation step when history is available. At the initial location it dismisses
hover or symbol selection, then closes the modal. Clicking the backdrop or the close
button also dismisses it; focus returns to the diff. Source context menus stay
interactive inside the modal's focus boundary.

An unambiguous definition in the same file scrolls directly to its line in the
diff and emphasizes the definition's symbol instead of opening a peek. Definitions
outside the loaded diff hunks still use the source preview, as do other-file and
multiple-definition results. References continue to use the peek pane.

The bundled TypeScript language server runs on the session's OpenCode server,
beside the checkout; no global language-server installation or Electron IPC is
needed. **Node.js 22.22.2+ must be on that server's PATH.** It starts on the first
lookup, is reused for subsequent requests, and
stops after ten idle minutes or plugin unload. Initial project loading may take
a moment on large repositories. Results are capped at 500 and full source files
load on demand (text files up to 4 MiB). References exclude the declaration itself.

Historical revisions and the deleted/left side are intentionally unsupported;
they never silently query the current checkout. If a displayed source line has
changed since the diff loaded, refresh it before trying again. Language support
is currently TypeScript/JavaScript, including TSX/JSX. The language server prefers
the workspace's TypeScript installation, with bundled TypeScript as a fallback; project configuration and
installed dependencies determine resolution accuracy.

The **Commit** button or `/commit` opens a message dialog. Confirming runs `jj commit -m`,
committing all working-copy changes and starting a new empty change. Canceling
makes no changes; failures remain visible in the dialog.

</details>
