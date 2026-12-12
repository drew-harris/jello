import { preview, signature, type Stack, type StackWrite } from "./model"

// Keep a single trailing destination while a bookmark move is in flight.
// Rebase that intent on the acknowledged move, never on a polling response.
export function stackWriter(save: (op: StackWrite) => Promise<unknown>, show: (value?: Stack) => void,
  reconcile: (error?: unknown) => void) {
  let active: StackWrite | undefined
  let trailing: StackWrite | undefined
  let disposed = false
  return {
    busy: () => active,
    dispose() { disposed = true; trailing = undefined },
    async submit(stack: Stack, op: StackWrite) {
      const projected = preview(stack, op)
      if (active) {
        if (active.action !== "move" || op.action !== "move" || op.name !== active.name) throw new Error("Saving another change…")
        trailing = op
        show(projected)
        return
      }
      active = op
      show(projected)
      let committed = stack
      let failure: unknown
      try {
        while (active && !disposed) {
          const pending: StackWrite = active
          const next = preview(committed, pending)
          await save(pending)
          committed = next
          const last = take()
          active = last && last.commitID !== pending.commitID ? { ...last, expected: signature(committed) } : undefined
        }
      } catch (error) {
        failure = error
        throw error
      } finally {
        active = trailing = undefined
        if (!disposed) {
          reconcile(failure)
          show(undefined)
        }
      }
    },
  }
  function take() {
    const result = trailing
    trailing = undefined
    return result
  }
}
