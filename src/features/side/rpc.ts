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
  properties: { id, title: text, directory: text, updated: count, archived: bool, busy: bool, unread: bool,
    failed: bool, missing: bool, depth: count },
  required: ["id", "title", "directory", "updated", "archived", "busy", "unread", "failed", "missing", "depth"],
} as const
export const Side = Rpc.define({
  id: "jello.side",
  methods: {
    link: { input: link, output: link },
    accept: { input: receipt, output: receipt },
    family: {
      input: { type: "object", properties: { sessionID: id }, required: ["sessionID"], additionalProperties: false },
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
  events: {},
})
