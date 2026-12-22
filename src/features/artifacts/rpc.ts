import { Rpc } from "@opencode/plugin/rpc"

const text = { type: "string" } as const
const line = { type: "integer", minimum: 1, maximum: 1000000 } as const
const path = { type: "string", minLength: 1, maxLength: 2048 } as const
const id = { type: "string", maxLength: 64 } as const
const file = { sessionID: text, path, start: line, end: line }
export const Artifacts = Rpc.define({
  id: "jello.artifacts",
  methods: {
    quote: {
      input: { type: "object", properties: file, required: ["sessionID", "path", "start", "end"], additionalProperties: false },
      output: { type: "object", properties: { text, start: line, end: line }, required: ["text", "start", "end"], additionalProperties: false },
    },
    diff: {
      input: { type: "object", properties: { ...file, scope: text, head: id, base: id }, required: ["sessionID", "path", "scope"], additionalProperties: false },
      output: { type: "object", properties: { patch: text, syntax: text, head: id, commitID: id, baseCommitID: id, note: text },
        required: ["patch", "head", "commitID"], additionalProperties: false },
    },
  },
  events: {},
})
