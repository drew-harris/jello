# Working on Jello

Jello is Drew’s personal OpenCode plugin. JJ review, worktrees, side chats,
Relay and inline chat references ship together. The usual setup is a local
Desktop window talking to a server that owns a **large, remote checkout**.
Design for slow commands, rapid keyboard navigation and multiple open sessions.

## Find the right implementation first

Default to **native OpenCode Desktop (Rune)**. When Drew says “the tree” or
“JJ tree”, he usually means **JJ Log** (`desktop/log/`). The file tree inside
JJ Diff is a separate control. Identify the surface in the screenshot or
reproduction before editing.

| Task | Start here |
| --- | --- |
| Desktop registration, settings, permissions | `desktop/init.ts`, `desktop/plugin.toml` |
| Window state, routing, cached reads | `desktop/host.ts`, `desktop/transport.ts` |
| JJ Log, shortcuts, preview, workspace actions | `desktop/log/{panel,commands,preview,workspaces}.ts`, `desktop/jj.ts` |
| Full JJ Diff, rendering, source peeks, chat cards | `desktop/diff.ts`, `desktop/diff/`, `desktop/source.ts`, `desktop/cards.ts` |
| JJ commands, RPCs, patch parsing, worktree adapter | `src/features/jj/` (especially `server.ts`, `rpc.ts`, `diff/patch.ts`, `worktrees/`) |
| Side chats, Relay, references, language intelligence | `desktop/side.ts`, `src/features/{side,artifacts,intelligence}/` |

- **Desktop:** `scripts/build.ts` bundles `desktop/init.ts` into `dist/gui/`.
  Edit source, never generated output. The VM supplies `@opencode/plugin`
  and `@rune/ui`. Keep DOM, Solid, Node and Bun APIs out of the window bundle.
  Check `desktop/tsconfig.json` and `node_modules/@opencode/plugin/gui-experimental/types/`
  for the pinned API. Check the manifest contract before adopting newer examples.
- **Server:** `src/index.ts` registers features. Keep filesystem, JJ/Git and
  language-server work on the checkout machine. Trace RPC changes through
  the feature contract, handler and callers. Keep shared models host-independent.
- **Legacy Electron:** `src/gui.tsx`, `src/features/jj/tree/` and the Solid
  browser fixtures describe the earlier UI. The README’s collapsed Electron
  section and much of [architecture.md](docs/architecture.md) apply there.
  Only there, use `ctx.ui.Icon` / `IconButton` from the GUI SDK; never import
  `@opencode/ui` directly.
- **T3 Code:** `web/` and `src/hosts/web/` have separate builds. The T3 native
  tab uses a terminal worker; standalone HTTP Preview stays read-only. See
  [the T3 setup](README.md#native-jello-tab-for-the-t3-code-fork).

## Interaction details that matter

- Keep controls compact and aligned. Reuse `desktop/controls.ts` (`tool` for
  labeled icon buttons), valid SDK `IconName`s and theme colors. Avoid repeated
  headings, explanatory copy and duplicate menu items. Keep actions discoverable
  through `?` and keep shortcuts, help and the [README](README.md#native-controls) in sync.
- Switching files or moving between revisions and files should feel instant.
  Toggling the preview should leave the graph, toolbar and selection steady.
  Check for implicit Rune fades, sliding content and layout shifts. Scrolling
  should be smooth and stop promptly when a held key is released.
- Test **focus and dispatch**, including opening by shortcut, switching tabs,
  typing in a filter or composer, and backing out with Esc. Leave host shortcuts
  such as Ctrl+L alone. A registered binding can still fail in the focused view.
- Log and full Diff have different keys. In Log, `j/k` moves through revisions
  or files; in full Diff it navigates hunks and `h/l` changes files. Ctrl+D/U
  scrolls the patch without changing selection. Check both Log preview modes
  (revision and file) as well as full Diff when changing shared behavior.
- Rendering fixes can affect Log previews, full Diff, `jello-diff` cards,
  source peeks and `jello-quote` excerpts. Check the relevant paths, including
  Blood highlighting and the fallback when server spans are missing.

## Remote reads and safe writes

- Route by the **target** server and directory. A background session menu can
  point elsewhere than the active tab. Home and New Session can have a directory
  without a session ID. Reuse `routeServer`, `route` and `scope` in `desktop/host.ts`.
- Show loading immediately on a cold read. Keep usable data, selection, scroll
  and filters through refresh and refocus. Coalesce requests, discard stale
  responses and stop polling hidden panels. Skip intermediate previews during
  rapid navigation. Avoid startup scans and per-row subprocesses.
- Reuse `src/shared/server/command.ts` for bounded, cancellable commands.
  Prefer structured, non-snapshotting JJ reads for metadata. Distinguish a
  moving change ID from an exact commit ID: cache snapshots by commit, and
  capture the full target and checkout before awaiting a dialog or RPC.
- Guard duplicate submissions. Keep progress visible until the view reflects
  the result. If a write loses its connection, verify state before retrying.
  Test destructive operations in disposable repositories.

### Worktrees and sessions

Read [JJ worktrees](docs/jj-worktrees.md) and [workspace discovery](docs/jj-workspace-discovery.md)
before changing lifecycle code. OpenCode tracks worktrees; JJ tracks workspaces.
Check both when diagnosing stale entries, especially after switching Git ↔ JJ.

- Distinguish default creation (local `main`, falling back to `@`) from Log’s
  `w` action (selected commit). Verify the resulting parent and active draft
  directory. Preserve the original draft, attachments and quotes.
- Moving a session to main leaves its workspace intact. **Cleanup can permanently
  delete ignored files.** Preserve review, activity and identity checks, optional
  teardown from main’s `.jello.json`, verified session moves, revalidation and
  inventory refresh. Stop on unknown activity or a changed target. Moves can
  partially succeed. Check current and background sessions and selection after cleanup.
- For [side chats and Relay](docs/side-chats.md), verify which session receives
  the prompt. `/side` sends only to the child; attaching Relay edits the parent
  draft for review. The sessions share checkout files.

## Verify the change

Use Bun from the repo root. Fresh worktrees may need `bun install --frozen-lockfile`.

- Run focused tests first, e.g. `bun --conditions=browser test tests/jj-log.test.ts`.
  For plugin changes run `bun run typecheck`, `bun run test` and `bun run build`.
  `bun run test` sets the browser condition and includes `tests/gui-bundle.test.ts`,
  which loads the actual bundle with mocked host services.
- For native UI changes, use the [Desktop scene instructions](README.md#development)
  for visual checks. Verify focus, key repeat and live RPCs in a real session
  when possible. Say which interactions remain unverified. `bun run test:gui`
  starts the legacy fixture server. `bun run test:native` and `bun run test:web`
  exercise the T3 worker and web Preview respectively.
- Building in a JJ workspace only updates that workspace’s `dist/gui/`.
  For install or reload requests, verify the configured plugin path and which
  server owns the checkout. Desktop approval can change after a rebuild. See
  [local installation](README.md#install-locally). Keep concurrent work intact.

OpenCode V2 references: [plugins](https://opencode.ai/docs/build/plugins/) ·
[GUI](https://opencode.ai/docs/build/plugins/gui/) ·
[server](https://opencode.ai/docs/build/plugins/server/) ·
[RPC](https://opencode.ai/docs/build/plugins/rpc/).
