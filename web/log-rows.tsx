import { For, Show, createMemo, createSignal, onMount, onCleanup } from "solid-js";
import { ChevronDown, ChevronRight, FileCode, GitBranch, Lock } from "lucide-solid";
import type { GraphRow } from "../src/features/jj/tree/layout";
import { changeIDLabel } from "../src/features/jj/tree/model";
import { isRoot, subject } from "../src/features/jj/log/model";
import { revisionAge } from "../src/features/jj/diff/time";
import { Rows, single, text, type Line } from "../desktop/diff/rows";
import { words } from "../src/features/jj/diff/words";
import { unpack } from "../src/features/jj/diff/syntax";
import type { Counts, PatchFile, Side } from "../src/features/jj/diff/patch";

const rails = ["#9a89ef", "#4dc7be", "#dd9e55", "#66a8ee", "#d575aa", "#97c660"];

export function Revision(p: {
  row: GraphRow;
  prev?: GraphRow;
  lanes: number;
  lane: number;
  width: number;
  marker: string;
}) {
  const r = p.row,
    c = r.commit,
    id = changeIDLabel(c),
    labels = c.bookmarkLabels ?? c.bookmarks;
  const count = () => Math.min(p.lanes, Math.max(1, Math.floor((p.width * 0.31 - 38) / 15) + 1));
  const gutter = () => 38 + (count() - 1) * 15;
  const room = () => p.width - gutter();
  const lane = (n: number) =>
    19 + 15 * (n - Math.max(0, Math.min(p.lanes - count(), p.lane - Math.floor(count() / 2))));
  const x = () => lane(r.lane);
  const color = () => (p.marker ? "var(--gold)" : c.current ? "var(--mint)" : rails[r.color]);
  return (
    <>
      <svg width={gutter()} height="50" fill="none" aria-hidden="true">
        <For each={[-25, 25]}>
          {(y) => (
            <For each={y < 0 ? p.prev?.edges : r.edges}>
              {(edge) => {
                const end = edge.missing ? 45 : y + 50,
                  mid = (end + y) / 2;
                const a = () => lane(edge.from),
                  b = () => lane(edge.to);
                return (
                  !(edge.missing && y < 0) && (
                    <path
                      d={
                        a() === b()
                          ? "M" + a() + " " + y + "V" + end
                          : ["M", a(), y, "C", a(), mid + 7, b(), mid - 7, b(), end].join(" ")
                      }
                      stroke={rails[edge.color]}
                      stroke-width="1.6"
                      stroke-dasharray={edge.missing ? "2 3" : undefined}
                    />
                  )
                );
              }}
            </For>
          )}
        </For>
        <Show
          when={x() >= 10 && x() <= gutter() - 10}
          fallback={
            <path
              d={x() < 10 ? "M7 20L2 25L7 30" : "M" + (gutter() - 7) + " 20l5 5-5 5"}
              stroke={color()}
              stroke-width="1.6"
            />
          }
        >
          <g transform={"translate(" + x() + " 25)"}>
            {(c.current || p.marker) && (
              <circle r="9" stroke={color()} stroke-width="1.4" fill="var(--bg)" />
            )}
            {c.immutable ? (
              <path d="M0 -6L6 0L0 6L-6 0Z" fill={color()} />
            ) : (
              <circle
                r="4.5"
                stroke={color()}
                stroke-width="1.6"
                fill={c.current || p.marker ? color() : "var(--bg)"}
              />
            )}
          </g>
        </Show>
      </svg>
      <div class="meta">
        <div class="line">
          {c.current && <b class="mint">@</b>}
          <code>
            <b class={c.current ? "mint" : "accent"}>{id.prefix}</b>
            {id.rest}
          </code>
          {p.marker && <i class="gold">{p.marker}</i>}
          {c.immutable && <Lock size={11} />}
          {(c.conflict || c.divergent) && (
            <i class="gold">{c.conflict ? "Conflict" : "Divergent"}</i>
          )}
          {!!labels.length && (
            <i class={c.remoteBookmarkLabels?.includes(labels[0]) ? "mint" : "accent"}>
              <GitBranch size={11} />
              <span>
                {labels[0]}
                {labels.length > 1 ? " +" + (labels.length - 1) : ""}
              </span>
            </i>
          )}
          {!isRoot(c) && room() > 230 && <span>{c.author}</span>}
          <div class="grow" />
          {!isRoot(c) && (room() > 470 || c.divergent) && <code>{c.commitID.slice(0, 8)}</code>}
          {!isRoot(c) && <small>{revisionAge(c.timestamp)}</small>}
        </div>
        <div class="line title">
          {c.empty && !isRoot(c) && <small class="mint">(empty)</small>}
          <span class={!c.description && !isRoot(c) ? "weak" : ""}>{subject(c)}</span>
        </div>
      </div>
    </>
  );
}

export function Totals(p: { counts: Counts; meter?: number }) {
  const ratio = () => p.counts.added / Math.max(1, p.counts.added + p.counts.removed);
  return (
    <>
      <small class="plus">+{p.counts.added}</small>
      <small class="minus">−{p.counts.removed}</small>
      {!!p.meter && (
        <div
          class="meter"
          style={{ width: p.meter + "px", background: p.counts.removed ? "var(--red)" : "#303030" }}
        >
          <div style={{ width: ratio() * 100 + "%" }} />
        </div>
      )}
    </>
  );
}

function code(row: Line, side: Side) {
  if (row[side] === undefined) return null;
  const value = text(row, side);
  const marks = row.hunk.syntax?.[side][row[side]! - row.hunk.runs[0][side]];
  const { before, after } = row.run;
  const diff =
    before !== after && row.offset < Math.min(before.length, after.length)
      ? words(before[row.offset], after[row.offset])[side]
      : undefined;
  if (!marks && !diff) return value;
  let from = 0;
  const parts: import("solid-js").JSX.Element[] = [];
  function token(ink: string, end: number) {
    const emit = (until: number) => {
      if (until <= from) return;
      const changed = diff && from >= diff.start && from < diff.end;
      parts.push(<span class={ink + (changed ? " word" : "")}>{value.slice(from, until)}</span>);
      from = until;
    };
    if (diff && diff.start < end) emit(diff.start);
    if (diff && diff.end < end) emit(diff.end);
    emit(end);
  }
  if (marks) unpack(marks, token);
  token("plain", value.length);
  return parts;
}

export function Patch(p: { files: PatchFile[]; split: boolean; container: HTMLElement }) {
  const [folded, fold] = createSignal(new Set<PatchFile>());
  const model = createMemo(() => new Rows(p.files, p.split, folded()));
  const [offset, setOffset] = createSignal(0),
    [height, setHeight] = createSignal(500);
  const start = () => Math.max(0, Math.floor(offset() / 24) - 12);
  const slice = createMemo(() => {
    const rows = model(),
      first = start();
    return Array.from(
      { length: Math.max(0, Math.min(rows.count - first, Math.ceil(height() / 24) + 24)) },
      (_, i) => rows.at(first + i)!,
    );
  });
  onMount(() => {
    const el = p.container,
      scroll = () => setOffset(el.scrollTop);
    const resize = new ResizeObserver(() => setHeight(el.clientHeight));
    resize.observe(el);
    el.addEventListener("scroll", scroll);
    onCleanup(() => {
      resize.disconnect();
      el.removeEventListener("scroll", scroll);
    });
  });
  return (
    <div
      class="patch"
      style={{ height: model().count * 24 + "px", "padding-top": start() * 24 + "px" }}
    >
      <For each={slice()}>
        {(row) => {
          const f = row.file;
          if (row.type === "file")
            return (
              <button
                class="filehead"
                onClick={() => {
                  const next = new Set(folded());
                  if (!next.delete(f)) next.add(f);
                  fold(next);
                }}
              >
                {folded().has(f) ? <ChevronRight /> : <ChevronDown />}
                <FileCode />
                <span>{f.path}</span>
                <div class="grow" />
                <Totals counts={f} />
              </button>
            );
          if (row.type === "gap") return <div class="gap">⋯　{row.hidden} hidden lines</div>;
          if (row.type === "note") return <div class="gap">{row.text}</div>;
          const split = p.split && !single(f);
          const cell = (s: Side) => {
            const changed = row.run.before !== row.run.after;
            return (
              <div
                class={
                  "cell " +
                  (row[s] === undefined ? "blank" : changed ? (s === "old" ? "del" : "add") : "")
                }
              >
                {(!split || s === "old") && <label>{row.old}</label>}
                {(!split || s === "new") && <label>{row.new}</label>}
                <label class="sign">
                  {row[s] !== undefined && changed ? (s === "new" ? "+" : "−") : " "}
                </label>
                <code>{code(row, s)}</code>
              </div>
            );
          };
          return (
            <div class="code-row">
              {split ? (
                <>
                  {cell("old")}
                  {cell("new")}
                </>
              ) : (
                cell(row.new === undefined ? "old" : "new")
              )}
            </div>
          );
        }}
      </For>
    </div>
  );
}
