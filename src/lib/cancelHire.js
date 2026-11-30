import { dialog } from 'frappe-ui'

// ⚠️ CANCEL ASKS FIRST, AS A DESTRUCTIVE ACTION. It tells the partner and
// can't be taken back (a new request is a new request), so frappe-ui's
// `dialog.danger`: a red confirm, the outline Keep request beside it. Used by
// the requested quote's card and the request card in the thread.
export function askCancelHire(store, projectId, firmName) {
  dialog.danger({
    title: 'Cancel the hire request?',
    message: `${firmName} is told it’s canceled. You can hire anyone again, them included.`,
    confirmLabel: 'Cancel request',
    cancelLabel: 'Keep request',
    size: 'sm',
    onConfirm: () => store.cancelHireRequest(projectId),
  })
}
