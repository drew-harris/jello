import ui = require("@rune/ui")
import type { TreeCommit } from "../src/features/jj/tree/model"
import type { ChangedFile } from "../src/features/jj/changed-files"
import { feedback, hint, type Host } from "./host"
import type { OpenDiff } from "./diff"

export const fileCount = (n: number) => `${n} changed ${n === 1 ? "file" : "files"}`
export function fileStatus(status: string) {
  const kind = status === "removed" ? "D" : status.slice(0, 1).toUpperCase()
  return ui.text(kind, { w: 12, weight: "semibold", size: 10, help: status,
    color: kind === "D" ? "status-danger" : kind === "A" ? "status-success" : "status-warning" })
}

export function files(h: Host, s: Session, row: TreeCommit, open: OpenDiff) {
  const q = h.read<ChangedFile[]>(s, "files:" + row.commitID,
    () => h.jj(s, "revisionFiles", { commitID: row.commitID }), 0)
  const data = q.data
  const height = (data?.length ? Math.min(data.length * 24, 240) : 20) + (data ? 21 : 0) + 12
  const render = () => ui.frame({ w: "full", pl: 10, mb: 8, pb: 4, border: "border-weak", borderSides: [0, 0, 0, 1] }, [
    feedback(q, "Loading files…"),
    data && ui.text(fileCount(data.length), { size: 10, color: "text-weak", py: 4 }),
    data?.length === 0 && hint("No file changes"),
    data?.length ? ui.virtualList({ key: row.commitID, w: "full", h: Math.min(data.length * 24, 240), count: data.length,
      estimatedRowHeight: 24, version: q.version, renderRow: i => {
        const file = data[i]
        return ui.row({ h: 24, w: "full", align: "center", gap: 6, px: 4, radius: 4, help: `Open diff · ${file.path}`, hover: "surface-hover", onPress: () =>
          open(s, { ...row, directory: s.directory, file: file.path }) }, [
          fileStatus(file.status), ui.icon("file-document", { size: 14, color: "text-weak" }),
          ui.text(file.path, { size: 11, mono: true, truncate: true, grow: 1 }),
        ])
      } }) : null,
  ])
  return { render, height, version: [row.commitID, q.version, q.error, q.pending] }
}
