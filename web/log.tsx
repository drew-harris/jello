import {
  For,
  Show,
  batch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  Columns2,
  Copy,
  Cuboid,
  Ellipsis,
  FileCode,
  GitBranch,
  GitFork,
  List,
  PanelBottom,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-solid";
import {
  cursorIndex,
  logView,
  presets,
  relatives,
  short,
  subject,
  geometry,
  rebaseProblem,
  isRoot,
} from "../src/features/jj/log/model";
import { graphRowID, type GraphRow } from "../src/features/jj/tree/layout";
import type { TreeCommit, TreeHistory } from "../src/features/jj/tree/model";
import { createChangeActions } from "../src/features/jj/tree/actions";
import { squashDescription, type SquashDetails } from "../src/features/jj/tree/squash-model";
import { parsePatch } from "../src/features/jj/diff/patch";
import type { PatchSource } from "../src/features/jj/diff/syntax";
import { revisionAge } from "../src/features/jj/diff/time";
import { AsyncCache } from "../src/shared/server/async-cache";
import { Revision, Totals, Patch } from "./log-rows";
import type { Read } from "./viewer";

type Doc = Awaited<ReturnType<typeof parsePatch>>;
type Action = {
  label: string;
  key: string;
  run: () => unknown;
  disabled?: string;
  danger?: boolean;
};
type Review = {
  action: string;
  label: string;
  row: TreeCommit;
  destination?: TreeCommit;
  squash?: SquashDetails;
  names?: string[];
};
const keys: Record<string, string> = {
  new: "n",
  edit: "e",
  describe: "Enter",
  bookmark: "B",
  squash: "S",
  push: "G",
  abandon: "a",
};

type State = {
  ratio: number;
  below: boolean;
  shown: boolean;
  recent: string[];
  selected: string;
  limit: number;
  revset: string;
};
const sessions = new Map<string, State>();
export function Log(props: { container: HTMLElement; read: Read; scope?: string }) {
  const saved = props.scope ? sessions.get(props.scope) : undefined;
  const { container, read } = props;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    if (!props.scope) return;
    sessions.delete(props.scope);
    sessions.set(props.scope, {
      ratio: ratio(),
      below: below(),
      shown: shown(),
      recent: recent(),
      selected: selected(),
      limit: limit(),
      revset: revset(),
    });
    if (sessions.size > 64) sessions.delete(sessions.keys().next().value!);
  });
  const focus = () => container.focus({ preventScroll: true });
  const [width, W] = createSignal(500),
    [body, H] = createSignal(600);
  const [ratio, resize] = createSignal(saved?.ratio ?? 0.47),
    [below, position] = createSignal(saved?.below ?? false);
  const [shown, show] = createSignal(saved?.shown ?? true),
    [split, columns] = createSignal(false);
  const [full, expand] = createSignal(false),
    [main, against] = createSignal(false);
  const [detail, browse] = createSignal(false),
    [fileIndex, pick] = createSignal(0);
  const [searching, find] = createSignal(false),
    [source, rebase] = createSignal<TreeCommit>();
  const [modal, open] = createSignal(""),
    [option, choose] = createSignal(-1);
  const [review, confirm] = createSignal<Review>(),
    [destination, dest] = createSignal("");
  const [working, work] = createSignal(""),
    [notice, tell] = createSignal("");
  const [doc, display] = createSignal<Doc>(),
    [loading, load] = createSignal(false);
  const [recent, remember] = createSignal<string[]>(saved?.recent ?? []);
  const [choices, offer] = createSignal<GraphRow[]>([]);
  const [anchor, locate] = createSignal<{ x: number; y: number }>();
  const layout = createMemo(() => geometry(width(), body(), below(), ratio()));
  const vertical = () => layout().vertical;
  const extent = () => layout().extent;
  const left = () => (shown() ? layout().logWidth : width());
  let area!: HTMLElement, field!: HTMLInputElement, popup!: HTMLDivElement;
  const [history, setHistory] = createSignal<TreeHistory>({ commits: [], hasMore: false });
  const [identity, setIdentity] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [search, setSearch] = createSignal("");
  const [revset, setRevset] = createSignal(saved?.revset ?? "");
  const [draft, setDraft] = createSignal("");
  const [limit, setLimit] = createSignal(saved?.limit ?? 100);
  const [selected, setSelected] = createSignal(saved?.selected ?? "");
  const [pin, setPin] = createSignal<TreeCommit>();
  const [failure, setFailure] = createSignal("");
  const [visible, setVisible] = createSignal(!document.hidden);
  const [offset, setOffset] = createSignal(0);
  const [height, setHeight] = createSignal(500);
  const [retry, setRetry] = createSignal(0);
  let list!: HTMLDivElement, query!: HTMLInputElement, preview!: HTMLDivElement;
  const graph = createMemo(() => logView(history().commits, search()));
  const rows = () => graph().rows;
  const index = createMemo(() => cursorIndex(rows(), selected()));
  const head = () => rows()[index()]?.commit;
  const base = createMemo(() =>
    pin()?.commitID === head()?.commitID ? undefined : pin()?.commitID,
  );
  const start = () => Math.max(0, Math.floor(offset() / 50) - 4);
  const windowRows = createMemo(() =>
    rows().slice(start(), start() + Math.ceil(height() / 50) + 9),
  );
  const patches = new AsyncCache<Doc>(600_000, 6);
  let active: AbortController | undefined, timer: number | undefined;
  let failures = 0;
  async function refresh() {
    window.clearTimeout(timer);
    if (disposed || !visible() || working()) return;
    active?.abort();
    const request = (active = new AbortController());
    setBusy(true);
    try {
      const response = await read<TreeHistory>(
        "log",
        { limit: limit(), revset: revset() },
        request.signal,
      );
      if (request.signal.aborted) return;
      const { root, host, data } = response;
      setIdentity(host + " · " + root);
      if (JSON.stringify(data) !== JSON.stringify(history())) setHistory(data);
      setError("");
      failures = 0;
    } catch (e) {
      if (!disposed && !request.signal.aborted) {
        setError(String(e));
        failures++;
      }
    } finally {
      if (!disposed && !request.signal.aborted) {
        setBusy(false);
        timer = window.setTimeout(refresh, Math.min(60000, 5000 * 2 ** failures));
      }
    }
  }
  const files = () => doc()?.files ?? [];
  const firstFile = () => Math.max(0, Math.floor(offset() / 43) - 4);
  const fileRows = createMemo(() =>
    files().slice(firstFile(), firstFile() + Math.ceil(height() / 43) + 9),
  );
  const file = () => (detail() ? files()[fileIndex()] : undefined);
  const shownFiles = createMemo(() => (file() ? [file()!] : files()));
  const id = createMemo(() => head()?.commitID);
  const enabled = createMemo(() => shown() || full());
  const target = () => source() ?? pin();
  const issue = () =>
    source() && head() ? rebaseProblem(source()!, head()!, history().commits) : undefined;
  const compact = () => !full() && vertical() && body() - extent() < 320;
  const at = () => (detail() ? fileIndex() : index());
  const count = () => (detail() ? files().length : rows().length);
  const [feedback, toast] = createSignal("");
  let toastTimer: number;
  function info(s: string) {
    toast(s);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast(""), 2500);
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      info("Copied");
    } catch {
      info("Clipboard unavailable");
    }
  }
  createEffect(() => {
    const top = at() * (detail() ? 43 : 50);
    if (top < list.scrollTop || top + 50 > list.scrollTop + height())
      list.scrollTop = Math.max(0, top - height() / 2);
  });
  createEffect(() => {
    const commitID = id(),
      from = main() ? undefined : base(),
      large = full(),
      branch = main();
    retry();
    if (!visible()) return;
    if (!commitID || (!enabled() && !detail())) {
      display(undefined);
      load(false);
      return;
    }
    let stale = false;
    const key = JSON.stringify([commitID, from, large, branch]);
    setFailure("");
    load(true);
    display(undefined);
    const slow = window.setTimeout(() => load(false), 250);
    const debounce = window.setTimeout(async () => {
      try {
        const next = await patches.get(key, async () => {
          const { data } = await read<PatchSource>(large ? "diff" : "preview", {
            commitID,
            base: from,
            ...(large ? { main: branch } : {}),
          });
          return parsePatch(data.patch, () => new Promise((r) => setTimeout(r, 0)), data.syntax);
        });
        if (!stale) {
          if (fileIndex() >= next.files.length) pick(0);
          display(next);
          preview.scrollTop = 0;
          preview.scrollLeft = 0;
        }
      } catch (e) {
        if (!stale) {
          display(undefined);
          setFailure(String(e));
        }
      } finally {
        clearTimeout(slow);
        if (!stale) load(false);
      }
    }, 65);
    onCleanup(() => {
      stale = true;
      clearTimeout(slow);
      clearTimeout(debounce);
    });
  });
  function close() {
    open("");
    confirm(undefined);
    locate(undefined);
    tell("");
    focus();
  }
  function dialog(name: string, value = "") {
    setDraft(value);
    choose(-1);
    tell("");
    open(name);
    queueMicrotask(() => {
      const input = popup?.querySelector("input,textarea") as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }
  function clear() {
    find(false);
    setSearch("");
  }
  function revisions() {
    browse(false);
    pick(0);
    focus();
  }
  function apply(value: string, selection = selected()) {
    const expr = value.trim();
    if (expr.length > 1024) return info("Use at most 1,024 characters.");
    if (expr && !presets.some((p) => p[1] === expr))
      remember([expr, ...recent().filter((r) => r !== expr)].slice(0, 4));
    batch(() => {
      close();
      clear();
      revisions();
      rebase(undefined);
      setLimit(100);
      setRevset(expr);
      setSelected(selection);
      setHistory({ commits: [], hasMore: false });
      setError("");
    });
    void refresh();
  }
  function back() {
    if (modal()) return close();
    if (full()) {
      expand(false);
      against(false);
    } else if (detail()) revisions();
    else if (searching()) clear();
    else if (source()) rebase(undefined);
    else if (pin()) setPin(undefined);
    else if (revset()) apply("");
    focus();
  }
  function searchLog() {
    revisions();
    find(true);
    queueMicrotask(() => {
      field.focus();
      field.select();
    });
  }
  function go(r: GraphRow) {
    revisions();
    setSelected(r.id);
  }
  function jump() {
    const wc = history().commits.find((c) => c.current);
    if (!wc) return apply("@ | @-", "");
    clear();
    revisions();
    setSelected(graphRowID(wc));
  }
  function more() {
    if (history().hasMore && limit() < 2000 && !busy()) {
      setLimit((n) => n + 100);
      void refresh();
    }
  }
  function move(to: number) {
    const n = Math.max(0, Math.min(to, count() - 1));
    if (detail()) {
      pick(n);
      preview.scrollTop = 0;
    } else {
      if (rows()[n]) go(rows()[n]);
      if (to >= count() && isFinite(to)) more();
    }
    focus();
  }
  function related(parent: boolean) {
    const row = rows()[index()];
    if (!row) return;
    const near = relatives(rows(), row, parent);
    if (!near.length) return info("No " + (parent ? "parent" : "child") + " in this view.");
    if (near.length === 1) return go(near[0]);
    offer(near);
    dialog(parent ? "Jump to parent" : "Jump to child");
  }
  function mark(c: TreeCommit) {
    if (source()) return;
    setPin(pin()?.commitID === c.commitID ? undefined : c);
    setSelected(graphRowID(c));
    revisions();
    show(true);
  }
  function filesMode() {
    if (detail()) return revisions();
    list.scrollTop = 0;
    setOffset(0);
    pick(0);
    browse(true);
    show(true);
    focus();
  }
  function diff(branch = false) {
    if (head() && (!isRoot(head()!) || base())) {
      against(branch);
      expand(true);
      focus();
    }
  }
  function setRatio(n: number) {
    resize(Math.max(0.2, Math.min(0.8, n)));
    show(true);
  }
  function scroll(direction: number) {
    preview.scrollBy({ top: (direction * preview.clientHeight) / 2, behavior: "smooth" });
  }
  function refreshAll() {
    setRetry((n) => n + 1);
    void refresh();
  }
  async function prepare(action: string, label: string, row: TreeCommit, to?: TreeCommit) {
    if (working() || error()) return info(error() || working());
    if (action === "diff-main") return diff(true);
    const item: Review = { action, label, row, destination: to };
    let value = action === "describe" || action === "commit" ? row.description.trimEnd() : "";
    work("Preparing…");
    try {
      if (action === "bookmark") item.names = (await read<string[]>("bookmarks", {})).data;
      if (action === "squash") {
        item.squash = (await read<SquashDetails>("squashDetails", { commitID: row.commitID })).data;
        const parent = item.squash.parents.find((p) => !p.immutable);
        if (!parent) throw Error("No mutable parent");
        dest(parent.commitID);
        value = squashDescription(parent.description, row.description);
      }
      if (!disposed) {
        confirm(item);
        dialog(label, value);
      }
    } catch (e) {
      info(String(e));
    } finally {
      work("");
    }
  }
  async function submit() {
    const item = review();
    if (!item || working()) return;
    const { row, action, label } = item;
    if (new TextEncoder().encode(JSON.stringify(draft())).length > 32000)
      return tell("Message too long.");
    work(label + "…");
    tell("");
    try {
      await read("write", {
        confirmed: true,
        action,
        commitID: row.commitID,
        message: draft(),
        bookmarks: action === "push" ? row.bookmarks : undefined,
        destination: item.squash ? destination() : item.destination?.commitID,
      });
      if (disposed) return;
      close();
      clear();
      rebase(undefined);
      setPin(undefined);
      revisions();
      setSelected(
        ["new", "commit", "edit", "abandon", "squash"].includes(action) ? "" : graphRowID(row),
      );
      info(label + " completed");
    } catch (e) {
      tell(String(e));
    } finally {
      work("");
      if (!disposed) refreshAll();
    }
  }
  const changes = createChangeActions({
    busy: () => !!working(),
    commits: () => history().commits,
    run: (name, c) => prepare(name, changes.find((a) => a.id === name)!.label, c),
  });
  function reviewRebase() {
    if (source() && head() && !issue()) void prepare("rebase", "Rebase change", source()!, head());
  }
  const commands = createMemo<Action[]>(() => {
    const c = head();
    if (!c) return [];
    if (detail())
      return [
        { label: "Open in JJ Diff", key: "d", run: () => diff() },
        { label: "Return to revisions", key: "h", run: back },
      ];
    const disabled = isRoot(c) && !base() ? "The root has no patch." : undefined;
    const items: Action[] = [
      { label: base() ? "Open comparison" : "Open diff", key: "d", run: () => diff(), disabled },
      { label: "Changed files", key: "l", run: filesMode, disabled },
      { label: "Copy change ID", key: "y", run: () => copy(c.changeID) },
      { label: "Copy commit ID", key: "Y", run: () => copy(c.commitID) },
    ];
    if (source())
      return [
        ...items,
        { label: "Review rebase", key: "Enter", run: reviewRebase, disabled: issue() },
      ];
    items.push(
      {
        label: pin()?.commitID === c.commitID ? "Clear comparison base" : "Pin as comparison base",
        key: " ",
        run: () => mark(c),
      },
      {
        label: "Rebase onto…",
        key: "r",
        disabled: c.immutable ? "Immutable change" : undefined,
        run: () => {
          setPin(undefined);
          rebase(c);
        },
      },
    );
    if (c.current)
      items.push({
        label: "Commit working copy",
        key: "c",
        run: () => prepare("commit", "Commit working copy", c),
      });
    return items.concat(
      changes.map((a) => ({
        label: a.label,
        key: keys[a.id] ?? "",
        danger: a.danger,
        disabled: a.disabledReason(c),
        run: () => a.run(c),
      })),
    );
  });
  const navigation: Action[] = [
    { label: "Next row", key: "j", run: () => move(at() + 1) },
    { label: "Previous row", key: "k", run: () => move(at() - 1) },
    { label: "Scroll diff down half a page", key: "Ctrl+d", run: () => scroll(1) },
    { label: "Scroll diff up half a page", key: "Ctrl+u", run: () => scroll(-1) },
    { label: "Jump to parent", key: "J", run: () => related(true) },
    { label: "Jump to child", key: "K", run: () => related(false) },
    { label: "Jump to working copy", key: "@", run: jump },
    { label: "Search loaded revisions", key: "/", run: searchLog },
    { label: "Edit revset", key: "L", run: () => dialog("Revset", revset()) },
    {
      label: "Toggle bookmarks",
      key: "b",
      run: () => apply(revset() === "bookmarks()" ? "" : "bookmarks()"),
    },
    { label: "Toggle preview", key: "p", run: () => show(!shown()) },
    {
      label: "Move preview",
      key: "P",
      run: () => {
        position(!below());
        show(true);
      },
    },
    { label: "Enlarge preview", key: "Ctrl+h", run: () => setRatio(ratio() - 0.05) },
    { label: "Shrink preview", key: "", run: () => setRatio(ratio() + 0.05) },
    { label: "Reset split", key: "", run: () => setRatio(0.47) },
    { label: "Refresh log", key: "Ctrl+r", run: refreshAll },
    { label: "Back / clear mode", key: "Escape", run: back },
  ];
  const help = () => dialog("JJ Log · Actions");
  const menu = (e?: MouseEvent) => {
    if (e) {
      const box = container.getBoundingClientRect();
      locate({ x: e.clientX - box.left, y: e.clientY - box.top });
    }
    dialog("Revision actions");
  };
  const caption = (k: string) =>
    k === " " ? "Space" : k.length === 1 && /[A-Z]/.test(k) ? "Shift+" + k : k;
  const options = createMemo<Action[]>(() => {
    if (modal() === "Revset")
      return [...presets, ...recent().map((x) => ["Recent", x])].map(([label, key]) => ({
        label,
        key,
        run: () => apply(key),
      }));
    if (modal().startsWith("Jump"))
      return choices().map((r) => ({
        label: subject(r.commit),
        key: short(r.commit),
        run: () => go(r),
      }));
    if (modal() === "Revision actions") return commands();
    return [...commands(), ...navigation].filter((a) =>
      (a.label + " " + caption(a.key)).toLowerCase().includes(draft().toLowerCase()),
    );
  });
  function run(a?: Action) {
    if (!a || working()) return;
    if (a.disabled) return info(a.disabled);
    close();
    a.run();
  }
  function execute(key: string) {
    run([...commands(), ...navigation].find((a) => a.key === key));
  }
  function key(e: KeyboardEvent) {
    const t = e.target;
    e.stopPropagation();
    const k = e.ctrlKey ? "Ctrl+" + e.key : e.key;
    if (t instanceof HTMLButtonElement && (k === "Enter" || k === " ")) return;
    if (k === "Escape") {
      e.preventDefault();
      if (!working()) back();
      return;
    }
    if (modal()) {
      if (review()) {
        if (
          k === "Enter" &&
          (e.metaKey || !(t instanceof HTMLTextAreaElement)) &&
          !(t instanceof HTMLButtonElement)
        ) {
          e.preventDefault();
          void submit();
        }
        return;
      }
      if (["ArrowUp", "ArrowDown", "Tab", "Enter"].includes(k)) {
        e.preventDefault();
        const selected = options()[option()];
        if (k === "Tab" && selected && modal() === "Revset") {
          setDraft(selected.key);
          choose(-1);
        } else if (k === "Enter") {
          if (!selected && modal() === "Revset") apply(draft());
          else run(selected ?? options()[0]);
        } else {
          choose((n) =>
            Math.max(0, Math.min(options().length - 1, n + (k === "ArrowUp" ? -1 : 1))),
          );
          popup.querySelector(".chosen")?.scrollIntoView({ block: "nearest" });
        }
      }
      return;
    }
    if (t instanceof HTMLInputElement) {
      if (k === "Enter" || k === "ArrowDown") {
        e.preventDefault();
        focus();
      }
      return;
    }
    if (e.metaKey || e.defaultPrevented) return;
    if (k === "?" || k === "F1") help();
    else if (k === "Ctrl+d" || k === "Ctrl+u") scroll(k === "Ctrl+d" ? 1 : -1);
    else if (full()) {
      if (k === "j" || k === "k") preview.scrollBy(0, k === "j" ? 72 : -72);
      else if (k === "h") back();
      else return;
    } else if (k === "Home" || k === "End") move(k === "Home" ? 0 : Infinity);
    else if (k === "PageDown" || k === "PageUp")
      move(
        at() +
          (k === "PageDown" ? 1 : -1) * Math.max(1, Math.floor(height() / (detail() ? 43 : 50))),
      );
    else if (k === "ArrowLeft" || k === "h") back();
    else if (detail() && ["Enter", "ArrowRight", "l"].includes(k)) diff();
    else if (e.altKey && e.code === "KeyD" && head()) {
      if (base()) diff();
      else mark(head()!);
    } else
      execute(
        ({ ArrowRight: "l", ArrowDown: "j", ArrowUp: "k", D: "Enter" } as Record<string, string>)[
          k
        ] ?? k,
      );
    if (!e.ctrlKey || ["Ctrl+r", "Ctrl+h", "Ctrl+d", "Ctrl+u"].includes(k)) e.preventDefault();
  }
  onMount(() => {
    const resize = new ResizeObserver(() => {
      W(container.clientWidth);
      H(area.clientHeight);
      setHeight(list.clientHeight);
    });
    for (const node of [container, area, list]) resize.observe(node);
    function visibility() {
      setVisible(!document.hidden);
      window.clearTimeout(timer);
      if (visible()) void refresh();
    }
    document.addEventListener("visibilitychange", visibility);
    container.addEventListener("keydown", key);
    void refresh();
    onCleanup(() => {
      resize.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(toastTimer);
      active?.abort();
      container.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", visibility);
    });
  });
  const cap = (k: string, label: string, click: () => unknown) => (
    <button class="cap" onClick={click}>
      <kbd>{k}</kbd>
      {label}
    </button>
  );
  const hash = (value: string, kind: string) => (
    <button class={kind} title={"Copy " + value} onClick={() => copy(value)}>
      <code>{value.slice(0, 8)}</code>
      <Copy size={11} />
    </button>
  );
  function drag(e: PointerEvent) {
    const bar = e.currentTarget as HTMLElement;
    bar.setPointerCapture(e.pointerId);
    const rect = area.getBoundingClientRect();
    bar.onpointermove = (evt) =>
      setRatio(
        vertical()
          ? (evt.clientY - rect.top) / rect.height
          : (evt.clientX - rect.left) / rect.width,
      );
    bar.onlostpointercapture = () => {
      bar.onpointermove = null;
    };
  }
  return (
    <main
      onClick={(e) => {
        if (
          !modal() &&
          !(e.target instanceof HTMLInputElement) &&
          !window.getSelection()?.toString()
        )
          focus();
      }}
    >
      <header>
        {width() > 520 && (
          <strong title={identity()}>
            <GitBranch class="accent" size={16} />
            <span>{identity().split("/").pop()}</span>
          </strong>
        )}
        <Show
          when={!full()}
          fallback={
            <>
              <button onClick={back}>
                <ArrowLeft />
                JJ Log
              </button>
              <b>JJ Diff</b>
              <div class="grow" />
              <button title="Split diff" aria-pressed={split()} onClick={() => columns(!split())}>
                <Columns2 />
              </button>
            </>
          }
        >
          <Show
            when={searching()}
            fallback={
              <button class="revset" title="Edit revset (Shift+L)" onClick={() => execute("L")}>
                {width() > 380 && <code class="accent">revset</code>}
                <span class="grow">{revset() || "Default log"}</span>
                <ChevronDown />
              </button>
            }
          >
            <input
              class="grow"
              ref={field}
              placeholder="Find in log · description, ID, author, bookmark"
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
            />
          </Show>
          <button
            title={searching() ? "Clear search" : "Search revisions (/)"}
            onClick={() => (searching() ? clear() : searchLog())}
          >
            {searching() ? <X /> : <Search />}
          </button>
          <button
            title="Refresh log (Ctrl+R)"
            disabled={busy() || !!working()}
            onClick={refreshAll}
          >
            <RefreshCw />
          </button>
          <button title="Toggle preview (p)" aria-pressed={shown()} onClick={() => execute("p")}>
            {vertical() ? <PanelBottom /> : <PanelRight />}
          </button>
          {width() >= 730 && (
            <button title="Move preview (Shift+P)" onClick={() => execute("P")}>
              {vertical() ? <PanelRight /> : <PanelBottom />}
            </button>
          )}
          {width() > 445 && (
            <button title="Actions and shortcuts (?)" onClick={help}>
              <CircleHelp />
            </button>
          )}
        </Show>
      </header>
      <Show when={target() && !full() && target()}>
        {(c) => (
          <div class="strip banner">
            <GitFork />
            <b>{source() ? "Rebase" : "Base"}</b>
            <code>{short(c())}</code>
            <span class="grow">
              {source()
                ? issue() || "onto " + (head() ? short(head()!) : "…")
                : base()
                  ? "→ " + short(head()!)
                  : "Select another revision"}
            </span>
            {width() > 600 && !issue() && <span>{subject(c())}</span>}
            {source() && (
              <button disabled={!!issue() || !!working() || !!error()} onClick={reviewRebase}>
                Rebase…
              </button>
            )}
            <button
              title="Cancel"
              onClick={() => {
                setPin(undefined);
                rebase(undefined);
                revisions();
              }}
            >
              <X />
            </button>
          </div>
        )}
      </Show>
      <section ref={area} classList={{ vertical: vertical() }}>
        <article hidden={full()} style={{ flex: shown() ? "0 0 " + extent() + "px" : "1" }}>
          <div class="strip">
            <Show
              when={detail()}
              fallback={
                <>
                  <b>Revisions</b>
                  <small>
                    {rows().length}
                    {history().hasMore ? "+" : ""}
                  </small>
                  <div class="grow" />
                  {busy() && !!rows().length && <small>Updating…</small>}
                  <button title="Jump to working copy (@)" onClick={jump}>
                    @
                  </button>
                  {head() && !source() && (
                    <button title="New change (n)" onClick={() => execute("n")}>
                      <Plus />
                    </button>
                  )}
                  {head() && (
                    <button title="Revision actions" onClick={() => menu()}>
                      <Ellipsis />
                    </button>
                  )}
                </>
              }
            >
              <button title="Back to log (h)" onClick={back}>
                <ArrowLeft />
              </button>
              <b>Changed files</b>
              <small>{files().length}</small>
              <div class="grow" />
              <code class="accent">{head() && short(head()!)}</code>
            </Show>
          </div>
          {error() && (
            <aside role="alert">
              {error()} {revset() && <button onClick={() => apply("")}>Reset revset</button>}
            </aside>
          )}
          <div class="list" ref={list} onScroll={(e) => setOffset(e.currentTarget.scrollTop)}>
            <Show
              when={!detail()}
              fallback={
                <div
                  style={{
                    height: files().length * 43 + "px",
                    "padding-top": firstFile() * 43 + "px",
                  }}
                >
                  <For
                    each={fileRows()}
                    fallback={
                      <p>{loading() ? "Loading files…" : failure() || "No file changes."}</p>
                    }
                  >
                    {(f, i) => (
                      <button
                        class="filerow"
                        title={f.path}
                        aria-pressed={fileIndex() === firstFile() + i()}
                        onClick={() => move(firstFile() + i())}
                        onDblClick={() => diff()}
                      >
                        <FileCode />
                        <div class="meta">
                          <span>{f.path.split("/").pop()}</span>
                          <small>{f.path.slice(0, f.path.lastIndexOf("/") + 1)}</small>
                        </div>
                        <Totals counts={f} meter={left() >= 360 ? 34 : 0} />
                        <small>{f.status[0].toUpperCase()}</small>
                      </button>
                    )}
                  </For>
                </div>
              }
            >
              <div
                style={{ height: rows().length * 50 + "px", "padding-top": start() * 50 + "px" }}
              >
                <For each={windowRows()}>
                  {(row, i) => {
                    const marker = () =>
                      source()?.commitID === row.commit.commitID
                        ? "Source"
                        : source() && row === rows()[index()]
                          ? "Onto"
                          : pin()?.commitID === row.commit.commitID
                            ? "Base"
                            : "";
                    return (
                      <button
                        class="row"
                        classList={{ marked: !!marker() }}
                        aria-pressed={row === rows()[index()]}
                        title={row.commit.description}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          go(row);
                          menu(e);
                        }}
                        onClick={(e) => (e.metaKey || e.ctrlKey ? mark(row.commit) : go(row))}
                        onDblClick={() => diff()}
                      >
                        <Revision
                          row={row}
                          prev={rows()[start() + i() - 1]}
                          lanes={graph().lanes}
                          lane={rows()[index()]?.lane ?? 0}
                          width={left()}
                          marker={marker()}
                        />
                      </button>
                    );
                  }}
                </For>
              </div>
              {!rows().length && !error() && (
                <p>
                  {busy()
                    ? "Reading JJ log…"
                    : search()
                      ? "No matches in loaded revisions."
                      : "No revisions in this log."}
                </p>
              )}
            </Show>
          </div>
          {!detail() && history().hasMore && (
            <button disabled={limit() >= 2000 || busy()} onClick={more}>
              {limit() >= 2000 ? "2,000 loaded · narrow the revset" : "Load 100 more"}
            </button>
          )}
        </article>
        {shown() && !full() && (
          <div
            class="divider"
            role="separator"
            aria-label="Resize preview"
            onPointerDown={drag}
            onDblClick={() => setRatio(0.47)}
          />
        )}
        <article class="pane" hidden={!enabled() || !head()}>
          <Show when={head()}>
            {(c) => (
              <div class="summary">
                <div class="line">
                  {main() && "Default branch → "}
                  <Show when={!main() && base()}>
                    {(from) => (
                      <>
                        Compare {hash(from(), "gold")}
                        <ArrowRight />
                      </>
                    )}
                  </Show>
                  {hash(base() && !main() ? c().commitID : c().changeID, "accent")}
                  {!base() && c().current && <i class="mint">@</i>}
                  <div class="grow" />
                  {!full() && (
                    <button
                      title="Open JJ Diff (d)"
                      disabled={isRoot(c()) && !base()}
                      onClick={() => diff()}
                    >
                      <ArrowUpRight />
                    </button>
                  )}
                </div>
                {!compact() && (
                  <>
                    <div class="description">{c().description.trimEnd() || subject(c())}</div>
                    {!isRoot(c()) && (
                      <div class="line weak">
                        <span>{c().author || "Unknown author"}</span> · {revisionAge(c().timestamp)}
                        <div class="grow" />
                        {hash(c().commitID, "weak")}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </Show>
          <Show when={doc()}>
            {(d) => (
              <div class="strip">
                <button
                  class="accent"
                  onClick={() => {
                    if (full()) expand(false);
                    filesMode();
                  }}
                >
                  {detail() ? (
                    <>
                      <ArrowLeft />
                      All files
                    </>
                  ) : (
                    <>
                      <List />
                      {files().length} {files().length === 1 ? "file" : "files"}
                    </>
                  )}
                </button>
                <div class="grow" />
                <Totals counts={file() ?? d()} meter={54} />
              </div>
            )}
          </Show>
          <div class="preview" ref={preview}>
            <Show
              when={doc()}
              fallback={
                failure() ? (
                  <aside role="alert">
                    {failure()} <button onClick={refreshAll}>Retry</button>
                    {!full() && <button onClick={() => diff()}>Open JJ Diff</button>}
                  </aside>
                ) : (
                  !loading() && <p>Loading patch…</p>
                )
              }
            >
              <Show
                when={files().length}
                fallback={
                  <div class="empty">
                    <Cuboid />
                    {base()
                      ? "Identical file contents"
                      : head() && isRoot(head()!)
                        ? "Root revision"
                        : "Empty change"}
                    {!base() && head()?.parents.length && (
                      <button onClick={() => related(true)}>Go to parent</button>
                    )}
                  </div>
                }
              >
                <Patch files={shownFiles()} split={full() && split()} container={preview} />
              </Show>
            </Show>
          </div>
        </article>
      </section>
      <footer>
        <Show when={!working()} fallback={<span class="gold">{working()}</span>}>
          <Show when={!full()} fallback={cap("Esc", "Back", back)}>
            {cap("j k", "Move", () => move(at() + 1))}
            {(detail() || target() || searching()) && cap("Esc", "Back", back)}
            {!detail() &&
              !target() &&
              head() &&
              width() > 405 &&
              cap("Space", "Compare", () => mark(head()!))}
            {!detail() && !source() && head() && width() > 510 && cap("l", "Files", filesMode)}
            {head() &&
              (base() || !isRoot(head()!)) &&
              width() > 320 &&
              cap("d", "Diff", () => diff())}
            {head() &&
              !head()?.immutable &&
              !detail() &&
              !source() &&
              width() > 640 &&
              cap("Enter", "Describe", () => execute("Enter"))}
            {head() &&
              !head()?.immutable &&
              !detail() &&
              !source() &&
              width() > 745 &&
              cap("r", "Rebase", () => execute("r"))}
            {source() && !issue() && width() > 470 && cap("Enter", "Review rebase", reviewRebase)}
          </Show>
          <div class="grow" />
          {width() > 575 && head() && (
            <small>
              {at() + 1} / {count()}
            </small>
          )}
          {cap("?", "Actions", help)}
        </Show>
      </footer>
      {modal() && (
        <div
          class="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !working()) close();
          }}
        >
          <div
            class="popup"
            ref={popup}
            role="dialog"
            aria-label={modal()}
            style={
              anchor()
                ? {
                    position: "absolute",
                    left: Math.max(4, Math.min(anchor()!.x, width() - 335)) + "px",
                    top: Math.max(4, Math.min(anchor()!.y, container.clientHeight - 480)) + "px",
                    width: "325px",
                  }
                : {}
            }
          >
            <div class="line">
              <b>{modal()}</b>
              <div class="grow" />
              <button title="Cancel" disabled={!!working()} onClick={close}>
                <X />
              </button>
            </div>
            <Show
              when={review()}
              fallback={
                <>
                  {modal() !== "Revision actions" && (
                    <input
                      aria-label={modal()}
                      placeholder={
                        modal() === "Revset"
                          ? "Default log · e.g. ::@ & mine()"
                          : "Find an action or shortcut"
                      }
                      value={draft()}
                      onInput={(e) => {
                        setDraft(e.currentTarget.value);
                        choose(-1);
                      }}
                    />
                  )}
                  {modal() === "Revset" && (
                    <small>↑ ↓ Choose　Tab Edit　Enter Apply　Empty Reset to default</small>
                  )}
                  <div class="choices">
                    <For each={options()}>
                      {(a, i) => (
                        <button
                          disabled={!!a.disabled}
                          title={a.disabled || a.label}
                          classList={{ chosen: option() === i(), minus: a.danger }}
                          onClick={() => run(a)}
                        >
                          <span>{a.label}</span>
                          <div class="grow" />
                          <code>{modal() === "Revset" ? a.key : caption(a.key)}</code>
                        </button>
                      )}
                    </For>
                  </div>
                  {modal() === "Revset" && (
                    <div class="line">
                      <code class="grow">jj log {draft() && "-r " + draft()}</code>
                      <button
                        class="primary"
                        disabled={draft().length > 1024}
                        onClick={() => apply(draft())}
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </>
              }
            >
              {(item) => (
                <>
                  <div class="weak">
                    {short(item().row)} · {subject(item().row)}
                  </div>
                  {item().action === "rebase" && (
                    <p>
                      Move only this change onto {short(item().destination!)} ·{" "}
                      {subject(item().destination!)}. Descendants stay behind and may be rewritten.
                      This can create conflicts.
                    </p>
                  )}
                  {item().action === "abandon" && (
                    <p>Abandon this revision and rebase its descendants?</p>
                  )}
                  {item().action === "push" && (
                    <p>
                      Push to the configured Git remote and track these bookmarks?{" "}
                      {item().row.bookmarks.join(", ")}
                    </p>
                  )}
                  {item().action === "edit" && <p>Switch the working copy to this change?</p>}
                  {item().action === "new" && <p>Create a new working copy on this revision?</p>}
                  {item().names && (
                    <>
                      <p>Create or move a bookmark to this revision, including backwards.</p>
                      <select onChange={(e) => setDraft(e.currentTarget.value)}>
                        <option value="">New bookmark</option>
                        <For each={item().names}>{(n) => <option>{n}</option>}</For>
                      </select>
                    </>
                  )}
                  {item().squash && (
                    <select
                      value={destination()}
                      onChange={(e) => {
                        dest(e.currentTarget.value);
                        setDraft(
                          squashDescription(
                            item().squash!.parents.find((p) => p.commitID === destination())!
                              .description,
                            item().row.description,
                          ),
                        );
                      }}
                    >
                      <For each={item().squash!.parents}>
                        {(p) => (
                          <option disabled={p.immutable} value={p.commitID}>
                            {p.changeID.slice(0, 8)} · {p.description}
                          </option>
                        )}
                      </For>
                    </select>
                  )}
                  {["describe", "bookmark"].includes(item().action) && (
                    <input
                      aria-label={item().label}
                      value={draft()}
                      onInput={(e) => setDraft(e.currentTarget.value)}
                    />
                  )}
                  {["squash", "commit"].includes(item().action) && (
                    <textarea
                      aria-label={item().label}
                      rows="5"
                      value={draft()}
                      onInput={(e) => setDraft(e.currentTarget.value)}
                    />
                  )}
                  {notice() && <aside role="alert">{notice()}</aside>}
                  <div class="line">
                    <div class="grow" />
                    <button disabled={!!working()} onClick={close}>
                      Cancel
                    </button>
                    <button class="primary" disabled={!!working()} onClick={submit}>
                      {working() || item().label}
                    </button>
                  </div>
                </>
              )}
            </Show>
          </div>
        </div>
      )}
      {feedback() && <div role="status">{feedback()}</div>}
    </main>
  );
}
