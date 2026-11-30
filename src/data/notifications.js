import { reactive } from 'vue'
import { INTEREST_STEP } from './features'

// What the Notifications panel lists, per side. Seeded, like the rest of the
// demo: each item is something that happened, and opens where it happened.
// Shape is the panel's (frappe-patterns NotificationsPanel):
// { id, from: { name, image? }, action, target, time, read, route }.
//
// Read state lives here for the session; no storage.
const minutesAgo = (m) => Date.now() - m * 60_000

const PARTNER = () => [
  { id: 'pn1', from: { name: 'Halcyon Retail' }, action: 'updated the requirements on', target: 'Payroll for three new stores', time: minutesAgo(20), read: false, route: '/connect/leads/pv-halcyon' },
  { id: 'pn2', from: { name: 'Anonymous company' }, action: 'sent you a new lead,', target: 'Stock and expiry for a pharma distributor', time: minutesAgo(95), read: false, route: '/connect/leads/pv-pharma' },
  { id: 'pn3', from: { name: 'Frappe' }, action: 'scheduled your', target: 'Online audit for November 24', time: minutesAgo(60 * 26), read: false, route: '/connect/audits' },
  { id: 'pn4', from: { name: 'Northwind' }, action: INTEREST_STEP ? 'is interested in your quote for' : 'shared their contact details for', target: 'ERPNext setup', time: minutesAgo(60 * 30), read: true, route: '/connect/leads/pv-northwind' },
  { id: 'pn5', from: { name: 'Frappe School' }, action: 'says a certificate expires soon:', target: 'Reeta Naryal, ERPNext', time: minutesAgo(60 * 72), read: true, route: '/connect/partnership' },
]

const BUSINESS = () => [
  { id: 'bn1', from: { name: 'Promantia' }, action: 'quoted on', target: 'ERPNext setup', time: minutesAgo(30), read: false, route: '/connect/messages?thread=promantia' },
  { id: 'bn2', from: { name: 'Tridots Tech' }, action: 'replied in', target: 'ERPNext setup', time: minutesAgo(120), read: false, route: '/connect/messages?thread=tridots-tech' },
  { id: 'bn3', from: { name: 'Frappe' }, action: 'moved', target: 'ERPNext implementation for Northwind to the next stage', time: minutesAgo(60 * 20), read: false, route: '/connect/projects' },
]

export const notifications = reactive({ partner: PARTNER(), business: BUSINESS(), readRequests: [] })

// A link request waiting on the firm, for the people who can approve it
// (owners and sales). Made from the request itself, so it goes once the
// request is handled. Opens Customers with that request's review open.
export const requestNotification = (r) => ({
  id: `nr-${r.id}`,
  from: { name: r.company },
  action: 'wants to link to',
  target: 'your partner code',
  time: new Date(`${r.at}T10:00:00`).getTime(),
  read: notifications.readRequests.includes(r.id),
  route: `/connect/customers?review=${r.id}`,
  requestId: r.id,
})
export const readRequestNotification = (id) => {
  if (!notifications.readRequests.includes(id)) notifications.readRequests.push(id)
}

// Something that just happened, at the top of one side's list.
export const notify = (side, { from, action, target, route }) => {
  notifications[side].unshift({ id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, from: { name: from?.name ?? '' }, action, target, time: Date.now(), read: false, route })
}

export const resetNotifications = () => {
  notifications.partner = PARTNER()
  notifications.business = BUSINESS()
  notifications.readRequests = []
}
