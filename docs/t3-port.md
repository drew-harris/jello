# Porting Jello to T3 Code

## Native tab update

The [native Jello tab](../README.md#native-jello-tab-for-the-t3-code-fork) is now the primary T3 integration. It uses the fork built from the stock Nightly tag and a checkout-scoped terminal worker. JJ Log now includes review dialogs for revision writes, an in-panel expanded diff, file navigation, and revset and action pickers. The original Preview plan below remains a fallback for unmodified T3 installations. Use the native tab for future review work.

## Implementation status

The [launch instructions](../README.md#stock-t3-code--standalone-preview-fallback) cover
the phase 0 launcher and phase 1 viewer. The supplied action prints a private
dynamic URL after bind. A static port is opt-in. Local tests cover isolation,
restarts, collisions and Chrome through a TCP forward. Actual T3 Preview
focus, automatic opening and remote-host performance remain field checks.
The web client uses Solid signals and the existing bounded AsyncCache
instead of a second query layer. The six-entry patch cache belongs to a
single listener or connected viewer, so checkout identity is implicit.

## Decision

Keep one Jello repository and two hosts. Preserve the OpenCode build. Add a browser client served by a small Bun process on the machine that owns the checkout. Launch it from a T3 project action and open it in the thread's Preview panel. Start with JJ Log and patch review. Keep the process usable in a regular browser for development and as a fallback.

The first release should let Drew review and change a real remote stack alongside an agent conversation without maintaining a T3 fork. It will use a preview tab and share space with other previews. A permanent toolbar button, chat cards and access to the composer require additional host integration.

## What to reuse

| Source | Porting decision |
| --- | --- |
| [JJ server registration](../src/features/jj/server.ts) and [schemas](../src/features/jj/rpc.ts) | Extract a typed, host-independent handler factory. Keep OpenCode registration, option parsing and session lookup in an adapter. Share input validation, command limits, error mapping, write ordering and cancellation. |
| [Log backend](../src/features/jj/log/server.ts), [graph layout](../src/features/jj/tree/layout.ts), [log model](../desktop/log/model.ts) | Reuse the real paged log, preview and layout. Move pure model functions into the shared JJ feature with tests. Check for Desktop ambient types before importing. |
| [Native window](../desktop/init.ts) and [host](../desktop/host.ts) | Use as the behavior reference. Rune widgets, tabs, keyboard dispatch and native diff handles need browser equivalents. |
| [Browser fixtures](../tests/gui/README.md), [queries](../src/features/jj/queries.ts), [Stack](../src/features/jj/stack/gui.tsx) and [diff](../src/features/jj/diff/gui.tsx) | Start with Solid, Vite and Solid Query. Extract reusable components behind narrow props for actions, notifications, settings and data. Test one real patch before committing to the legacy renderer. Do not ship the mock SDK or recreate OpenCode's entire context. |
| [Build](../scripts/build.ts) | Add separate web and server entry points and output directories. Keep existing exports, native bundle and installation unchanged. |

## 0. Prove the T3 launch path first

Build a tiny read-only page that displays the host, canonical checkout root, current change and refresh time. Launch from the thread's working directory. Resolve the JJ root there and fail visibly outside a repository. Never fall back to a previously opened repo.

1. Add a test project action running the proposed `jello serve` command on the checkout host. Configure a loopback Preview URL and enable automatic opening. Use a reserved port per checkout for the experiment.
2. Exercise cold start, repeat launch, two simultaneous checkouts, terminal close, reconnect, and a remote project. Verify the displayed root against `jj root` each time. Check whether a hidden preview keeps polling and which keys T3 intercepts.
3. T3's action runner (`apps/web/src/components/chat/useChatTerminalActions.ts`) submits the terminal command and opens the configured URL immediately. It does not wait for readiness or consume a URL printed by the process. Test startup and remote forwarding explicitly. If routing is unreliable, use the actual URL printed after bind through T3's forwarded port or an SSH tunnel. Disable automatic opening where a fixed URL might point to a different worktree.
4. Decide on the launcher from those results. Prefer a unique loopback port per active checkout with a printed session URL for dynamic worktrees. Reuse a running instance only after checking its identity. Never switch an existing server's root when another thread launches Jello.

**Exit test** — Two threads in different checkouts show their own current change, including over the remote connection. A port collision or unavailable preview produces an actionable error. If preview focus or routing is a dealbreaker, evaluate a dedicated T3 frontend panel now, before building the remaining UI.

## 1. Deliver a read-only vertical slice

- Add a server adapter under `src/hosts/web/` and a Solid entry under `web/`. Serve bundled assets and a small allowlist of JSON operations from the same origin. Start with status, log, revision files and log preview. Supply the fixed checkout and diff base on the server. Never accept a directory, executable or shell command from the browser.
- Bind loopback only. Validate Host and Origin, deny cross-origin access, and require a per-launch credential for repository data. For example, exchange a one-time URL fragment for a session, then clear it. For a static preview URL, pair with a code shown in the terminal. Verify remote forwarding preserves the intended checks. Keep credentials out of project configuration and logs.
- Render the graph and patch side by side, stacked in narrow panes. Match Sonokai, current-change focus, j/k, @, search, revsets, pinned comparisons and the existing 100-row paging up to 2,000. Show checkout identity in the header. Scope shortcuts to the focused view and leave text inputs alone.
- Keep the previous successful result visible during refresh. Key reads by host, checkout, revset, page limit and exact revision pair as appropriate. Coalesce requests, skip intermediate selections, bound patch memory and pause background polling when hidden. A late response can warm its own cache but must never replace the current selection. Refresh on focus and manual request.

**Exit test** — Browse a large remote log while the agent edits files. Rapid navigation ends on the correct patch. Compare against OpenCode for the same commit pair. Record first-load time, cached navigation time and command count. No full-history fetch per keystroke.

## 2. Complete review and enable writes incrementally

1. Add full Diff, file tree, range selection, split/unified mode, wrapping and virtualized large files. Verify text selection, copying, binary files, conflicts and empty revisions. Compare the browser renderer with current Desktop before filling gaps.
2. Start with Describe and New in disposable repositories. Share the existing mutation code, pending states and cache invalidation. Then add Edit, Commit, bookmarks, Stack grouping and range actions. Preserve configured diff base and stack prefix.
3. Add squash, rebase, abandon and push last. Show affected revisions and destination before confirmation. Recheck commit identity and working-copy state after queuing. Reject stale targets and refresh. Preserve immutable-change protections. Test push against a local bare remote.
4. Serialize writes across clients of the same server. Treat other processes, OpenCode and agents as concurrent writers. Prevent duplicate submits and never automatically retry an uncertain write after disconnect. Reconcile repository state first.

**Exit test** — Run two clients, change the selected revision externally during confirmation, and disconnect during a write. Verify no wrong-target or duplicate operation. Compare resulting graphs, bookmarks and working copies with the existing Jello commands.

## 3. Package and decide how much T3 integration is worth maintaining

Ship a versioned launcher plus built assets for macOS and the remote Linux host. Check JJ availability and version at startup. Document pairing, forwarding, shutdown, per-checkout settings and upgrade steps. Keep the server on the checkout host so large patches and repeated CLI calls stay close to the files.

| Remaining Jello feature | Proposed treatment |
| --- | --- |
| Source peek, definitions, references | Reuse the intelligence backend after adding server-side path checks, workspace lifecycle and language-server cleanup. Load on demand. |
| Worktrees and session links | Support opening an existing checkout first. Separate JJ workspace operations from OpenCode session lookup. Verify T3 thread-to-directory mapping before exposing creation or cleanup. |
| Review comments and inline cards | Start with copyable path, line range and revision references. Native rendering and draft insertion require a supported T3 hook or a custom frontend. |
| Side chats, Relay and artifact guidance | Separate milestone. Map create, fork, prompt, archive, inbox and draft attachment individually against T3. Test that only the child receives a question and the parent reviews Relay before sending. Keep existing OpenCode records untouched. |
| Native entry point | If Preview proves too limiting, add a small panel in Refined T3Code that hosts the same client and supplies explicit checkout context. Verify transport and authentication independently. Recheck upstream plugin support before maintaining a fork. |

## Verification and rollout

Keep `bun run typecheck`, `bun run test` and `bun run build` green. Add separate browser build, transport contract tests and browser smoke tests using temporary JJ repos. Include malformed requests, path traversal, wrong credentials and cross-repo isolation. Run the native OpenCode smoke test after shared changes. Check T3 composer Enter, preview keyboard focus and thread switching on the installed build. Roll back by removing the action and stopping the process. No T3 settings replacement or OpenCode migration is required.

**First implementation PR** — Phase 0 plus the smallest real graph and selected patch from phase 1. No mutation endpoints. Use the remote trial to decide whether to expand Preview or move the same client into a dedicated panel.
