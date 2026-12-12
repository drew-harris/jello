# File-view browser smoke test

These are the legacy Electron component fixtures. For current Desktop
verification see [Development](../../README.md#development) and
`tests/gui-bundle.test.ts`.

Run `bun run test:gui`, then open <http://127.0.0.1:5180>.

The page uses the production file-view components with mock language responses
and small host UI stubs. It makes no repository changes or actual LSP queries.
Real language-service behavior is tested in `src/features/intelligence/server.test.ts`.

Check:

0. Click **Open peek modal**: the native dialog fills the window with 32px margins
   on every side (16px on small screens). Background content is inert and Tab stays
   inside. Source right-click menus remain interactive in the modal. Escape closes
   an open menu, otherwise goes back one navigation step; at the root it dismisses
   hover/selection, then the modal. Backdrop/close-button dismissal
   restores focus to the opening button. Dragging from inside to the backdrop must
   not accidentally dismiss it.

1. The main file contains 2,002 lines. Scroll to `item1999`; only a viewport-sized
   set of `[data-line]` nodes should exist inside the renderer's shadow root.
2. Click `value`: occurrences are outlined and query actions become enabled.
   Clicking an occurrence again clears selection.
3. Definition opens the complete `definition.ts`; Back returns to the cached
   main file and its references. Forward restores the destination.
4. F12, Shift+F12, modifier-click, and right-click target the **viewed** file.
   The menu also offers type definition, implementations and hover information.
5. Hover's `<script>` text remains literal text, never a DOM script element.
   Hold Escape to repeat back through navigation history; repeats at the root must
   keep the modal open until Escape is released and pressed again.
   With navigation history, Escape goes back one step even when hover or selection
   is present. At the root it dismisses hover before clearing the symbol selection.
6. Wrap does not reload the document. Refresh reloads it without jumping back
   to the original destination line. Arrow/Page keys, j/k and Ctrl+D/U scroll
   source rather than the parent diff.
7. Menus focus the first enabled item, support arrows/Home/End, and restore focus
    on Escape. Confirm no uncaught errors in the browser console.
8. Open the peek modal and drag gutter line numbers 2–4. A comment editor should
   appear below the range and receive focus. Save a comment: the modal stays open,
   and `window.fileViewTest.attachments` contains `main.ts`, lines 2–4, and a
   two-line preview. Edit the saved comment and press Escape: editing cancels
   without closing the modal. Delete it: both the comment and attachment disappear.

`window.fileViewTest.model` and `window.fileViewTest.calls` are exposed for browser
automation. The production bundle neither imports this harness nor its SDK stub.

Run `await window.fileViewTest.modalEscapeRegression()` in the browser console to
check the complete modal path: navigation with header or source focus, followed by
both Escape keydown and native dialog `cancel`. Each must go back exactly once
without closing the modal. This catches behavior that model-only tests cannot.

The mock gutter provider supplies solid blue on line 1, outlined green on line 2,
a solid red deletion anchor on line 3, and outlined blue on line 1001. Scroll to
line 1001 and back to check that virtualized gutter signs survive recycling.

Cmd/Ctrl-click **Cmd-click main.ts** to test the real JJ filename-launch model.
It should open a modal titled **File: main.ts · working copy**, load the whole
file without a symbol lookup, hide Refresh query, and retain gutter signs and
Escape navigation. A plain click must not open it. In the app, check both tree
rows and section filenames in single-file and stacked diff modes; ordinary tree
selection and stacked-header path copying should remain unchanged.

## Stack and cards

Open <http://127.0.0.1:5180/cards.html?stack>. The mock directory and bookmark
writes exist only in this page. Check:

- Focus the topic heading, use Alt+↓, or drag to a Change. The preview should
  not shift the targets. Set `window.cardsTest.offline = true` and move again:
  the failed write should roll back. Reset it to `false` before continuing.
- In the range picker drag from the bottom toward the top, or use Shift+↓
  twice then Enter. `window.cardsTest.visits` records the inclusive endpoints.
- The source starts at 31 and highlights 32–33. Click `item32` for hover,
  choose **Peek definition** and dismiss the full source with Escape.
  **Open working file** records the line-range link.
- Toggle split/unified. Only the addition should be highlighted. **Open JJ
  Diff** records the file and Change. The session card records a session visit.
- `window.cardsTest.calls` has no `quote:45` before expanding `run`. Expand
  it and check the highlighted line 48, then collapse it.

## Side chats

Open <http://127.0.0.1:5180/side.html>. The page registers the production
Side GUI against an in-memory desktop adapter. No real session is accessed.

Open **Native sidebar fixture**. `q10` and `grand` should be hidden. The
ordinary fork, `q100`, horizontal tab and same ID on another server stay
visible. Toggle the filter off and on to restore and hide the two rows.
In the mock Inbox, `q10` and **Working** should follow the same toggle.
**Draft**, **Shared prefix**, `root`, `other` and `q100` stay visible.

- With the panel closed, there are eight child buttons and **+2 more**.
  `sideTest.change("q10", {status:"running"})` then
  `sideTest.change("q10", {status:"idle", outcome:"failed"})` changes the
  icon state without another read. `sideTest.log` initially has only a
  neighbors request, no history, project list or inbox reads.
- Open overflow. **Nested** is under **Question 10**; **Ordinary fork** is
  a root. Click Nested, then Back twice. Toggle the panel with `/sessions`.
- Click **Side chat** to open directly. Back in **Parent**, run
  `sideTest.flags.slow = true; void sideTest.run("side", "Why?\nDetails")`.
  Navigate elsewhere, then `sideTest.flags.finishFork(); sideTest.flags.slow = false`.
  Check the logged background open, child-only question, and `sideTest.draft.get("root")`.
- In **Why?**, Relay to parent. Return, open **Relay inbox** and attach twice.
  Check the draft's chips. Clear them to simulate discard and attach again.
  Add a subsequent message via `sideTest.history.get(sideTest.current().id).push({type:"user",id:"next",text:"New work"})`
  in the child. Set `sideTest.flags.failArchive = true` and Relay & archive.
  The receipt should contain only new work; the failure should leave the child open.
- `failLink` and `failPrompt` simulate registration failure and lost prompt
  acknowledgement. Reset the flag and retry in the original session's recovery
  view. Check the log for a single fork and a single send per question.
