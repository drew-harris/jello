# Side chats on OpenCode Desktop

## Native Desktop 2.6.6

The native window uses `Sessions.SetOwner` with `hideFromList` instead of
injecting CSS. The host applies this to the sidebar session/tab lists.
Settings → Jello can clear ownership and restore the rows. Inbox filtering
is not guaranteed. The same neighbors RPC and server-side link journal feed
the pills and Sessions panel. See [native controls](../README.md).

## Electron navigation reference (2.5.1)

**Jello visually hides matching vertical sidebar and native Inbox rows.** The public `Style`
registry supplies CSS; the underlying session lists, shortcuts, counts and
search still include those sessions. Disable **Hide side chats in the native
sidebar and Inbox** under Settings → Jello to restore the rows.

`side/sidebar.ts` matches the [vertical slot](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/titlebar/tab-strip.tsx#L119-L140)
containing an exact [server and session link](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/routes/session.ts#L5-L7).
The existing neighbors read returns the registered child IDs from its project
link scan. Each window learns projects as you visit them and keeps the IDs
until reload. Before the first visit, in unsupported navigation layouts, or if the host
changes this markup, rows may remain visible. Horizontal tabs and Jello's
own tree remain available. No session is archived, closed or renamed by the filter.

Native [Inbox session cards](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/titlebar/inbox.tsx#L360-L375)
use a focus key instead of a link, including in Working. CSS cannot match its
NUL separator directly, so Jello matches the server prefix and session ID suffix,
excluding longer connected server keys that share the prefix. Draft cards and
Jello's Relay inbox are separate. Hidden cards can still contribute to attention
counts, including when a chat is waiting for input.

The checkout started at `bad` (`0ccce90410c3b1bef2742944589e9ac13a481c2a`).
Its only composer pill opened the Side Chats panel; starting a fork required
a second action there. It inherited the native fork title and paged the entire
child transcript before opening. The panel tab ID and `side/v1/` records stay
compatible.

The installed stable **Desktop and bundled server are 2.5.1**, while the
standalone `opencode` on PATH is **2.4.3**. Jello resolves `@opencode/plugin`
and `@opencode/client` **2.2.6**. Checked the [GUI](https://opencode.ai/docs/build/plugins/gui/)
and [server](https://opencode.ai/docs/build/plugins/server/) docs, installed
types and published **2.5.1** types. The newer SDK has additional composer
operations but still no navigation filter. The existing client worked with
the bundled server. No SDK upgrade is required for the APIs used here.

Source findings below refer to [v2.5.1, `d98c6c1`](https://github.com/anomalyco/opencode/tree/d98c6c183c72d0f9aa66108721b2a27c04936df2).
The [reported `f690ff3` checkout](https://github.com/anomalyco/opencode/tree/f690ff30c68bbabd616fa80795016a47474e24de)
differs in navigation grouping and selection but retains the two internal
hide mechanisms. This is source evidence, not an observation of a user's
selected layout. The [settings gates](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/settings/model.tsx#L414-L431)
normally restrict Recent/Consolidated to local/dev Desktop and New navigation
to local/dev or development/test builds. Do not assume either is present in
stable Desktop.

| Surface | Behavior in the matching sources |
| --- | --- |
| [GUI registries](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/plugin/src/gui/registries.ts#L880-L917) and [host APIs](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/plugin/src/gui/host-apis.ts#L1627-L1676) | Plugins contribute panels, header content, commands and composer pills. `layout.hide` hides a panel pane. `tabs.open` focuses or reopens a conversation. No session-row predicate, native hide preference setter or timeline-row filter. |
| [Recent](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/titlebar/recent-sessions-model.ts#L400-L448) | Manual Hide uses a persistent [server/session preference](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/state/session-preferences.ts#L15-L44). Removes the row and pin before grouping, counts and Recent keyboard traversal. Replies, selection and requests do not clear it. The [dedicated search](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/commands/session-search.tsx#L17-L51) offers Unhide. Opening a result is separate. |
| [New navigation → Sessions](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/navigation/view.ts#L30-L55) | [Hide until reply](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/navigation/hide.ts#L5-L28) tracks activity. Newer requests or later finished activity can clear it. Selection and permission/question requests can surface hidden or archived rows. Archived can show temporarily hidden rows. Keyboard order follows the computed view. |
| [Home](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/home/sessions/controller.tsx#L239-L275) and search | Fetch roots independently of either hide preference. Dedicated typed search includes archived roots. Home search uses the Archived setting where applicable. Some experimental layouts route search to Home instead of the dedicated dialog. |
| [Tabs](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/navigation/tabs.tsx#L60-L85), counts and [Inbox](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/titlebar/inbox.tsx#L150-L205) | Open tabs and their counts have independent membership. Close removes a tab, not the session. [Desktop notifications](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/shell/notifications/notification.tsx#L406-L436) can depend on an open root tab. Even archived sessions needing attention can reach Inbox. |

[Native fork projection](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/session/projector.ts#L183-L257)
sets `parent_id` to null, stores fork provenance, copies metadata and settings,
and rewrites settled message IDs. Copied metadata alone cannot prove ownership.
Using [`parentID`](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/protocol/src/groups/session.ts#L195-L216)
instead creates a subagent with automatic parent reporting/wake and a
[different composer region](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/session/composer/session-composer-region.tsx#L41-L105).
Archiving changes lifecycle and leaves discovery paths. Closing tabs can
affect alerts. Neither is a transparent visibility preference. Jello only
archives on explicit user action. Automatic native exclusion while retaining
interactive sessions would require a public host capability.

## Composer and Relay limits

- The [host pill button](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/session/composer/plugin-pills.tsx#L82-L95)
  uses `title` for its accessible name, not a hover tooltip. Jello supplies
  the complete name and status, with full hover text on its own Sessions rows.
  The header describes inherited context; the host owns transcript rendering.
- The [slash handler](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/composer/submit.ts#L611-L627)
  receives text only. Neither SDK can enumerate a whole draft with structured
  attachments or target a background session's composer. Jello never treats
  unrelated draft text as an implicit question.
- [Prompt hooks](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/session/prompt.ts#L34-L90)
  precede resolution and [durable admission](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/session/inbox.ts#L178-L225).
  A rejected submission, competing prompts, retries, queue edits and cancellation
  prevent using hook execution as a receipt acknowledgement. A steer can
  overtake a queued prompt. `synthetic({resume:false})` still admits an
  independent inbox item and can enter an existing run. Context hooks run
  repeatedly and their edits are transient. The 2.5.1 `composer.send` sends
  an attachment as a separate prompt.
- **Dismiss** hides one receipt. **Clear inbox** dismisses every page of the
  current session’s Relay inbox after confirmation. Both preserve attached
  quotes and the saved cursor, so future relays include only new work.
- **Saved** means a durable parent receipt and an advanced child cursor.
  **Attached** means a quote was requested for this draft. Neither means the
  model received it. A stable `commentID` deduplicates repeated attaches in
  the same live draft; [sent quotes](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/app/src/composer/request.ts#L111-L120)
  omit that ID. A discard, restored draft or failed send does not erase the
  receipt. Reattach deliberately. Relay never merges files.

## Verification and remaining Desktop checks

Isolated bundled 2.5.1 server, separate Git repositories and HOME/XDG, no
model prompts: full and exclusive-before forks, remapped IDs, staged and
committed undo, empty refusal, session listing/renaming and all six Side RPCs.
Two restarts preserved nested links, journal tips, inbox pages and versions.
108 eligible sessions paged 100/8/0; 11 fixture receipts paged 8/3.
Subagents and other projects were excluded; unregistered forks stayed roots.
A separate 12-message archived fork remained readable by ID and appeared
in unfiltered and archived-only root lists, but not `archived=false`. Forking
it produced an unarchived root; restoring it returned it to the open list.
This verifies server membership, not Desktop tab behavior or model execution.
A local 9,999-message fixture took a median 251 ms to fork (three runs);
the newest-row lookup took about 0.4–0.8 ms. The first successful fork on
a cold server took about 280–314 ms even for short histories. These numbers
exclude remote latency and real provider activity.

The [browser fixture](../tests/gui/README.md#side-chats) exercises the real
Jello GUI with a test adapter. Actual Desktop routing, persisted GUI settings,
native discovery and provider-driven status/requests still need a manual pass:

1. Install the matching server and GUI in a disposable project. Reload both.
   Record Desktop channel, server version and the navigation layout actually
   offered. Start from a mounted conversation, not an unsent Home draft.
2. With draft text and an image attached, click **+ Side chat**. Check the
   separate blank draft, title and inherited history; Back should restore both.
   Repeat with the palette and shortcut. With a mock provider try `/side Why?`;
   check that only the child receives `Why?` and attachments stay behind.
3. Start while the parent runs and while an undo is staged. Switch away during
   one slow start. Check focus, settled history, continued parent work and
   independent multi-turn child tool use. Close and reopen a child from its
   pill. Try a grandchild, nine children, a native fork and a subagent.
4. Close Sessions; verify status icons on start, failure and completion.
   Toggle `/sessions`, use overflow, change pill preferences, reload Desktop
   and verify persisted choices. Compare native sidebar, tabs, Home, search,
   keyboard traversal, counts and Archived. Where Hide exists, test selection,
   reply, question and permission, then user-controlled unhide/restore.
5. Relay twice to the immediate parent, including once while the parent is
   busy. Check no unsolicited prompt, incremental contents, and a single
   quote on repeated attachment. Discard and reattach. Check archive refusal
   with queued work and a saved receipt after an archive failure.
