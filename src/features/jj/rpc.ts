import { Rpc } from "@opencode/plugin/rpc"

// RPC schema validation disables regex patterns. Validate commit-ID syntax in
// server helpers; use only length constraints in the transport schemas.

const treeCommit = {
  type: "object",
  properties: {
    commitID: { type: "string" }, changeID: { type: "string" },
    changeIDPrefix: { type: "string" },
    parents: { type: "array", items: { type: "string" } },
    description: { type: "string" }, author: { type: "string" }, timestamp: { type: "string" },
    bookmarks: { type: "array", items: { type: "string" } },
    bookmarkLabels: { type: "array", items: { type: "string" } },
    remoteBookmarkLabels: { type: "array", items: { type: "string" } },
    workspaceNames: { type: "array", items: { type: "string" } },
    workspaceRoots: { type: "array", items: { anyOf: [{ type: "string" }, { type: "null" }] } },
    current: { type: "boolean" }, immutable: { type: "boolean" }, empty: { type: "boolean" },
    conflict: { type: "boolean" }, divergent: { type: "boolean" },
  },
  required: ["commitID", "changeID", "changeIDPrefix", "parents", "description", "author", "timestamp", "bookmarks", "current", "immutable", "empty", "conflict", "divergent"],
  additionalProperties: false,
} as const

const treeHistory = {
  type: "object",
  properties: {
    hasMore: { type: "boolean" },
    canonical: { type: "string" },
    commits: { type: "array", items: treeCommit },
  },
  required: ["commits", "hasMore"],
  additionalProperties: false,
} as const

const revisionSchema = {
  type: "object",
  properties: {
    commitID: { type: "string" },
    changeID: { type: "string" },
    changeID8: { type: "string" },
    fullChangeID: { type: "string" },
    divergent: { type: "boolean" },
    timestamp: { type: "string" },
    bookmarks: { type: "array", items: { type: "string" } },
    description: { type: "string" },
    empty: { type: "boolean" },
    immutable: { type: "boolean" },
    current: { type: "boolean" },
    depth: { type: "integer", minimum: 0, maximum: 2 },
  },
  required: ["commitID", "changeID", "changeID8", "timestamp", "bookmarks", "description", "empty", "immutable", "current", "depth"],
  additionalProperties: false,
}

const directory = { type: "string", minLength: 1 } as const
const commitID = { type: "string", minLength: 40, maxLength: 64 } as const
const workspaceTarget = {
  type: "object", properties: { directory, root: directory, name: { type: "string", minLength: 1 }, commitID },
  required: ["directory", "root", "name", "commitID"], additionalProperties: false,
} as const
const token = { type: "string", minLength: 36, maxLength: 36 } as const
const cleanupStep = { type: "object", properties: { directory, token }, required: ["directory", "token"], additionalProperties: false } as const
const cleanupErrors = { "workspace.cleanup": { type: "null" } } as const

export const Status = Rpc.define({
  id: "jello.jj.status",
  methods: {
    workspaceResolve: {
      input: { type: "object", properties: { directory, projectID: { type: "string" } },
        required: ["directory", "projectID"], additionalProperties: false },
      output: { type: "object", properties: { main: directory, name: { type: "string" }, commitID },
        required: ["main", "name", "commitID"], additionalProperties: false },
    },
    workspaceCreate: {
      input: { type: "object", properties: { directory, commitID }, required: ["directory", "commitID"], additionalProperties: false },
      output: { type: "object", properties: { directory }, required: ["directory"], additionalProperties: false },
    },
    workspaceOpen: {
      input: workspaceTarget,
      output: { type: "object", properties: { directory }, required: ["directory"], additionalProperties: false },
      errors: { "workspace.changed": { type: "null" } },
    },
    workspaceInspect: {
      errors: cleanupErrors,
      input: workspaceTarget,
      output: { type: "object", properties: { token, main: directory, teardown: { type: "string" },
        submodules: { type: "array", items: { type: "string" } }, chats: { type: "array", items: {
        type: "object", properties: { id: { type: "string" }, title: { type: "string" }, archived: { type: "boolean" } },
        required: ["id", "title", "archived"], additionalProperties: false,
      } } }, required: ["token", "main", "chats"], additionalProperties: false },
    },
    workspaceTeardown: {
      errors: cleanupErrors,
      input: cleanupStep,
      output: { type: "object", properties: { token }, required: ["token"], additionalProperties: false },
    },
    workspaceMove: {
      errors: cleanupErrors,
      input: { ...cleanupStep, properties: { ...cleanupStep.properties, deleteSubmodules: { type: "boolean" } } },
      output: { type: "object", properties: { token }, required: ["token"], additionalProperties: false },
    },
    workspaceRemove: {
      errors: cleanupErrors,
      input: cleanupStep,
      output: { type: "object", properties: { removed: { type: "boolean" } }, required: ["removed"], additionalProperties: false },
    },
    stack: {
      input: { type: "object", properties: { directory: { type: "string" } }, required: ["directory"], additionalProperties: false },
      output: { type: "object", properties: {
        base: { type: "string" }, branch: { type: "string" }, warning: { type: "string" },
        protectedNames: { type: "array", items: { type: "string" } },
        changes: { type: "array", items: {
          ...treeCommit, properties: { ...treeCommit.properties, added: { type: "integer" }, removed: { type: "integer" },
            conflicting: { type: "array", items: { type: "string" } } },
          required: [...treeCommit.required, "added", "removed", "conflicting"],
        } },
      }, required: ["base", "branch", "protectedNames", "changes"], additionalProperties: false },
    },
    stackWrite: {
      input: { type: "object", properties: {
        directory: { type: "string" }, commitID: { type: "string" },
        action: { type: "string", enum: ["create", "rename", "move", "remove", "insert", "describe", "edit", "abandon"] },
        name: { type: "string", maxLength: 1024 }, value: { type: "string", maxLength: 65536 },
        expected: { type: "string", maxLength: 131072 },
      }, required: ["directory", "commitID", "action", "expected"], additionalProperties: false },
      output: { type: "object", properties: { saved: { type: "boolean" } }, required: ["saved"], additionalProperties: false },
    },
    fileChanges: {
      input: {
        type: "object", properties: { directory: { type: "string" }, path: { type: "string" } },
        required: ["directory", "path"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { current: { type: "string" }, branch: { type: "string" }, hash: { type: "string" }, note: { type: "string" } },
        required: ["current", "branch", "hash", "note"], additionalProperties: false,
      },
    },
    diffContext: {
      input: {
        type: "object", properties: {
          directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 }, path: { type: "string", minLength: 1 },
          baseCommitID: { type: "string", minLength: 40, maxLength: 64 },
        }, required: ["directory", "commitID", "path"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { patch: { type: "string" }, syntax: { type: "string" } }, required: ["patch"], additionalProperties: false,
      },
    },
    gitPush: {
      input: {
        type: "object", properties: { directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 } },
        required: ["directory", "commitID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { pushed: { type: "boolean" } }, required: ["pushed"], additionalProperties: false,
      },
    },
    squashDetails: {
      input: {
        type: "object", properties: { directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 } },
        required: ["directory", "commitID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: {
          sourceDescription: { type: "string" },
          parents: { type: "array", items: {
            type: "object", properties: {
              commitID: { type: "string" }, changeID: { type: "string" }, description: { type: "string" }, immutable: { type: "boolean" },
            }, required: ["commitID", "changeID", "description", "immutable"], additionalProperties: false,
          } },
        }, required: ["sourceDescription", "parents"], additionalProperties: false,
      },
    },
    squashBelow: {
      input: {
        type: "object", properties: {
          directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 },
          parentID: { type: "string", minLength: 40, maxLength: 64 }, message: { type: "string" },
        }, required: ["directory", "commitID", "parentID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { squashed: { type: "boolean" } }, required: ["squashed"], additionalProperties: false,
      },
    },
    edit: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 } },
        required: ["directory", "commitID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { edited: { type: "boolean" } }, required: ["edited"], additionalProperties: false,
      },
    },
    bookmarks: {
      input: {
        type: "object", properties: { directory: { type: "string" } }, required: ["directory"], additionalProperties: false,
      },
      output: { type: "array", items: { type: "string" } },
    },
    setBookmark: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 }, name: { type: "string", minLength: 1 },
        },
        required: ["directory", "commitID", "name"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { set: { type: "boolean" } }, required: ["set"], additionalProperties: false,
      },
    },
    revisionFiles: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 } },
        required: ["directory", "commitID"], additionalProperties: false,
      },
      output: {
        type: "array",
        items: {
          type: "object",
          properties: { path: { type: "string" }, status: { type: "string" } },
          required: ["path", "status"], additionalProperties: false,
        },
      },
    },
    newChange: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 } },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { created: { type: "boolean" } },
        required: ["created"],
        additionalProperties: false,
      },
    },
    describe: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          commitID: { type: "string", minLength: 40, maxLength: 64 },
          message: { type: "string" },
        },
        required: ["directory", "commitID", "message"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { described: { type: "boolean" } },
        required: ["described"],
        additionalProperties: false,
      },
    },
    abandon: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          commitID: { type: "string", minLength: 40, maxLength: 64 },
        },
        required: ["directory", "commitID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { abandoned: { type: "boolean" } },
        required: ["abandoned"],
        additionalProperties: false,
      },
    },
    tree: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, limit: { type: "integer", minimum: 20, maximum: 2000 } },
        required: ["directory", "limit"],
        additionalProperties: false,
      },
      output: treeHistory,
    },
    log: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 2000 },
          revset: { type: "string", maxLength: 1024 },
        },
        required: ["directory", "limit"],
        additionalProperties: false,
      },
      output: treeHistory,
    },
    logPreview: {
      input: {
        type: "object", properties: {
          directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 },
          baseCommitID: { type: "string", minLength: 40, maxLength: 64 },
        }, required: ["directory", "commitID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { patch: { type: "string" }, syntax: { type: "string" } }, required: ["patch"], additionalProperties: false,
      },
    },
    logRebase: {
      input: {
        type: "object", properties: {
          directory: { type: "string" }, commitID: { type: "string", minLength: 40, maxLength: 64 },
          destinationID: { type: "string", minLength: 40, maxLength: 64 },
        }, required: ["directory", "commitID", "destinationID"], additionalProperties: false,
      },
      output: {
        type: "object", properties: { rebased: { type: "boolean" } }, required: ["rebased"], additionalProperties: false,
      },
    },
    worktreeSessions: {
      input: {
        type: "object", properties: { directory: { type: "string" } }, required: ["directory"], additionalProperties: false,
      },
      output: {
        type: "object", properties: {
          worktreeSessions: {
            type: "array", items: {
              type: "object", properties: {
                sessionID: { type: "string" }, title: { type: "string" }, directory: { type: "string" },
                workspace: { type: "string" }, commitID: { type: "string" }, busy: { type: "boolean" },
              }, required: ["sessionID", "title", "directory", "workspace", "commitID", "busy"], additionalProperties: false,
            },
          },
          worktreeSessionsTruncated: { type: "boolean" },
        }, required: ["worktreeSessions", "worktreeSessionsTruncated"], additionalProperties: false,
      },
    },
    changedFiles: {
      input: {
        type: "object",
        properties: { directory: { type: "string" } },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "array",
        items: {
          type: "object",
          properties: { path: { type: "string" }, status: { type: "string" } },
          required: ["path", "status"],
          additionalProperties: false,
        },
      },
    },
    diff: {
      input: {
        type: "object",
        properties: {
          directory: { type: "string" },
          commitID: { type: "string", minLength: 40, maxLength: 64 },
          knownCommitID: { type: "string", minLength: 40, maxLength: 64 },
          knownBaseCommitID: { type: "string", minLength: 40, maxLength: 64 },
          againstMain: { type: "boolean" },
          startID: { type: "string", maxLength: 64 },
          baseID: { type: "string", maxLength: 64 },
          changeID: { type: "string", minLength: 32, maxLength: 64 },
        },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { patch: { type: "string" }, syntax: { type: "string" }, revision: revisionSchema, workingCopySource: { type: "boolean" },
          baseCommitID: { type: "string" }, baseBranch: { type: "string" }, unchanged: { type: "boolean" } },
        required: ["patch", "revision"],
        additionalProperties: false,
      },
    },
    commit: {
      input: {
        type: "object",
        properties: { directory: { type: "string" }, message: { type: "string", minLength: 1 } },
        required: ["directory", "message"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { committed: { type: "boolean" } },
        required: ["committed"],
        additionalProperties: false,
      },
    },
    overview: {
      input: {
        type: "object",
        properties: { directory: { type: "string" } },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          text: { type: "string" },
          lines: {
            type: "object",
            properties: {
              modified: { type: "integer", minimum: 0 },
              added: { type: "integer", minimum: 0 },
              deleted: { type: "integer", minimum: 0 },
            },
            required: ["modified", "added", "deleted"],
            additionalProperties: false,
          },
          revisions: {
            type: "array",
            items: revisionSchema,
          },
        },
        required: ["text", "revisions", "lines"],
        additionalProperties: false,
      },
    },
    status: {
      input: {
        type: "object",
        properties: { directory: { type: "string" } },
        required: ["directory"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
