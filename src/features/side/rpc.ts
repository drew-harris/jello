import { Rpc } from "@opencode/plugin/rpc"
import { inboxPageSize } from "./model.ts"

const text = { type: "string" } as const
const id = { type: "string", maxLength: 256 } as const
const version = { type: "string", maxLength: 64 } as const
const count = { type: "integer", minimum: 0 } as const
const bool = { type: "boolean" } as const
const link = {
  type: "object", additionalProperties: false,
  properties: { child: id, parent: id, boundary: id, count, fresh: bool },
  required: ["child", "parent", "boundary", "count", "fresh"],
} as const
const receipt = {
  type: "object", additionalProperties: false,
  properties: {
    id: text, source: id, parent: id, previous: text, from: id, to: id, count, created: count,
    mode: { type: "string", enum: ["direct", "truncated", "compacted"] },
    files: { type: "array", items: text }, summary: { type: "string", maxLength: 24000 },
  },
  required: ["id", "source", "parent", "previous", "from", "to", "count", "created", "mode", "files", "summary"],
} as const
const member = {
  type: "object", additionalProperties: false,
  properties: { id, parent: id, fork: bool, title: text, directory: text, updated: count, archived: bool, busy: bool, unread: bool,
    failed: bool, missing: bool, depth: count },
  required: ["id", "title", "directory", "updated", "archived", "busy", "unread", "failed", "missing", "depth"],
} as const
const session = { type: "object", properties: { sessionID: id }, required: ["sessionID"], additionalProperties: false } as const
export const Side = Rpc.define({
  id: "jello.side",
  methods: {
    link: { input: link, output: link },
    accept: { input: receipt, output: receipt },
    dismiss: {
      input: { type: "object", properties: { sessionID: id, source: id, to: id },
        required: ["sessionID", "source", "to"], additionalProperties: false },
      output: bool,
    },
    clearInbox: { input: session, output: bool },
    neighbors: {
      input: session,
      output: {
        type: "object", properties: { sessionID: id, projectID: id, sideIDs: { type: "array", items: id }, parent: member, link,
          children: { type: "array", items: member }, inbox: bool },
        required: ["sessionID", "projectID", "children", "inbox"], additionalProperties: false,
      },
    },
    sessions: {
      input: { type: "object", properties: { cursor: text }, additionalProperties: false },
      output: { type: "object", properties: { rows: { type: "array", items: member }, next: text },
        required: ["rows"], additionalProperties: false },
    },
    family: {
      input: session,
      output: {
        type: "object", properties: { members: { type: "array", items: member }, link, latest: receipt },
        required: ["members"], additionalProperties: false,
      },
    },
    inbox: {
      input: {
        type: "object", properties: { sessionID: id, after: text, known: version },
        required: ["sessionID"], additionalProperties: false,
      },
      output: {
        oneOf: [
          { type: "object", properties: { receipts: { type: "array", items: receipt, maxItems: inboxPageSize }, next: text, version },
            required: ["receipts"], additionalProperties: false },
          { type: "object", properties: { unchanged: { const: true } }, required: ["unchanged"], additionalProperties: false },
        ],
      },
    },
  },
  events: {
    changed: { schema: { type: "object", properties: { child: id, parent: id }, required: ["parent"], additionalProperties: false } },
  },
})
