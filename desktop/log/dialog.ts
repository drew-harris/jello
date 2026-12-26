import type { Host, Location } from "../host"

export function logActive(h: Host, s: Location) {
  return h.current(s) && (!!s.id || h.ctx.services.Dialog.IsOpen("jj-log-home"))
}

// Desktop replaces the plugin's open dialog. The log keeps its selection,
// filter and previews while a revision form temporarily occupies that slot.
export function finishLogDialog(h: Host, s?: Location, dismissed = false) {
  const { Dialog, Layout } = h.ctx.services
  if (s && !s.id && h.current(s)) {
    Dialog.Open("jj-log-home")
    task.defer(() => { if (logActive(h, s)) Layout.Focus("jello-log") })
  } else if (!dismissed) Dialog.Close()
}
