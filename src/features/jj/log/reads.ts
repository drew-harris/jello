import { readChangedFiles } from "../changed-files.ts"
import { readStatus } from "../status.ts"
import { readLog, readLogPreview } from "./server.ts"

// The host selects the checkout. No request can change it.
export function logReads(directory: string, signal?: AbortSignal) {
  return {
    status: () => readStatus(directory, signal),
    log: (limit: number, revset?: string) => readLog(directory, limit, signal, revset),
    files: (commitID: string) => readChangedFiles(directory, signal, commitID),
    preview: (commitID: string, base?: string) => readLogPreview(directory, commitID, signal, base),
  }
}
