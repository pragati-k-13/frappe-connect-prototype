import { computed, ref } from 'vue'
import { useConnectStore } from '../stores/connect'
import { usePartnerAccountStore } from '../stores/partnerAccount'
import { beginnerThreads, crmLeads, partnerThreads } from '../data/partnerView'
import { CRMS } from '../data/partnerAccount'
import { updateMessage } from '../data/messages'
import { PROJECT_APPS } from '../data/partners'
import { HIRE_REQUEST_DAYS } from '../stores/connect'
import { notify } from '../data/notifications'

// The partner's leads, shared by the list and the lead page, so a reply sent
// on the page shows on the list when you go back. One copy per demo tier,
// since each tier is a different firm; it resets on reload like the rest of
// the demo.
//
// Three kinds of lead (PARTNER-VIEW-PLAN.md, "Lead to customer"):
//   Connect brief  its thread, stage, owner and probability
//   CRM            only while CRM sync is on; no thread, stage set in the CRM
//   Added here     Add lead, only while no CRM is connected (a CRM firm adds
//                  leads in the CRM); no thread, stage set here
//
// ⚠️ KIND IS NOT SOURCE. `source` says where the record lives (Connect or the
// CRM). Source, as partners see it, is who found the business: `origin`.
// A Connect lead or a referral can sit in the CRM too, so the CRM is never a
// source; the lead page links to it instead.

const byTier = {
  beginner: { threads: ref(beginnerThreads()), crm: ref(crmLeads('beginner')), added: ref([]) },
  'bronze-up': { threads: ref(partnerThreads()), crm: ref(crmLeads('bronze-up')), added: ref([]) },
}

// Who found the business. One value per lead, and a customer carries its
// lead's. A customer with no lead behind it (it linked to the partner code on
// its own) has none, and shows "—".
export const ORIGINS = { connect: 'Connect', referral: 'Frappe referral', team: 'Your team' }
export const originOf = (x) => {
  if (!x) return null
  if (x.origin !== undefined) return x.origin
  if (x.source === 'crm' || x.source === 'added') return 'team'
  return x.source === 'connect' || x.messages ? 'connect' : null
}
export const originLabel = (x) => ORIGINS[originOf(x)] ?? '—'
// Only a Connect brief has a conversation with the business.
export const hasThread = (t) => Boolean(t.messages)

export const CLOSED = ['Won', 'Lost', 'Junk', 'Closed']
export const isClosed = (t) => CLOSED.includes(t.stage)
export const isCrm = (t) => t.source === 'crm'
export const needsReply = (t) => !isClosed(t) && t.messages?.at(-1)?.from === 'them'
export const lastAt = (t) => t.messages?.at(-1)?.at ?? t.at ?? 0
// Who the other side is, as far as this partner knows. Until shortlisting the
// honest answer is nobody in particular.
export const companyName = (t) => t.company?.name ?? 'Anonymous company'
// The stage, with colour only where it says the lead is finished.
export const stageTheme = (stage) => ({ Won: 'green', Lost: 'red', Junk: 'gray', Closed: 'gray' })[stage] ?? 'blue'

export const useLeads = () => {
  const store = useConnectStore()
  const account = usePartnerAccountStore()
  return computed(() => {
    const tier = byTier[store.partnerTier] ?? byTier['bronze-up']
    return [...tier.threads.value, ...(account.edits.crm ? tier.crm.value : []), ...tier.added.value]
  })
}

// Add lead: the business isn't on Connect, so the lead is the facts the
// partner typed. Titled from the apps until the partner renames it.
const listOf = (labels) => (labels.length < 2 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`)
export const leadTitle = (apps, company) => `${listOf(apps)} for ${company}`
export function addLead(store, form, by) {
  const tier = byTier[store.partnerTier] ?? byTier['bronze-up']
  const id = `added-${Date.now()}`
  tier.added.value.push({
    id,
    source: 'added',
    origin: 'team',
    stage: 'Open',
    owner: form.owner === 'none' ? null : form.owner,
    project: leadTitle(form.apps, form.company),
    need: form.requirements,
    apps: form.apps,
    company: { name: form.company, contact: form.contact, email: form.email },
    at: Date.now(),
    addedBy: by,
  })
  return id
}

// Who the demo's signed-in person is, as a Team id: the firm's owner, or its
// salesperson when the demo role is Sales.
export const meFor = (store) =>
  store.partnerTier === 'beginner'
    ? store.partnerRole === 'sales' ? 'yusuf-karim' : 'sana-malik'
    : store.partnerRole === 'sales' ? 'rahul-verma' : 'farhan-qureshi'

// ── Lead to customer ────────────────────────────────────────────────────────
const domain = (email) => email?.split('@')[1]?.toLowerCase() ?? ''

// The customer this lead's company already is, once the company is known.
//   auto     same Connect account, or the CRM's organization: no question
//   suggest  one the firm linked itself, guessed from the email domain
export function matchFor(lead, customers) {
  if (!lead.company) return null
  if (lead.customerId) {
    const c = customers.find((x) => x.id === lead.customerId)
    return c ? { customer: c, auto: true } : null
  }
  if (isCrm(lead) && lead.organization) {
    const c = customers.find((x) => x.name === lead.organization)
    if (c) return { customer: c, auto: true }
  }
  const sameAccount = customers.find((x) => x.source === 'connect' && x.name === lead.company.name)
  if (sameAccount) return { customer: sameAccount, auto: true }
  const d = domain(lead.company.email)
  const byDomain = d && customers.find((x) => x.source === 'own' && domain(x.email) === d)
  return byDomain ? { customer: byDomain, auto: false } : null
}

// Won: by the business hiring in Connect, or by the CRM. Adds the project to
// the matched customer, or makes a new one as Onboarding, not linked yet.
// ── The hire ────────────────────────────────────────────────────────────────
// ⚠️ ONLY THE BUSINESS HIRES. A Connect lead turns Won when the business hires
// in Connect; the partner can't ask to be hired or set Won by hand (as on
// staging: "A lead is won when the customer hires you"). Dropped 2026-11-30:
// the partner's own hire request, which staging never had.
//
// ⚠️ THE BUSINESS'S HIRE IS A REQUEST: a card in the thread the partner
// accepts or declines (with a reason the business sees) within
// HIRE_REQUEST_DAYS. The business can cancel it, and it expires unanswered.
// Accepting wins the lead. The business's side is `sendHireRequest`.
export const openHireRequest = (lead) =>
  lead?.messages?.findLast((m) => m.kind === 'hire-request' && m.status === 'waiting') ?? null

const hireLine = (lead, kind, from, extra = {}) =>
  lead.messages.push({ id: `${kind}-${Date.now()}`, from, kind, at: Date.now(), project: lead.project, ...extra })

// Demo: the business plays its side from the Demo menu.
export function receiveHireRequest(lead) {
  if (openHireRequest(lead)) return
  const bid = lead.messages.findLast((m) => m.kind === 'bid')?.bid
  lead.messages.push({
    id: `hire-request-${Date.now()}`,
    from: 'them',
    kind: 'hire-request',
    at: Date.now(),
    status: 'waiting',
    request: { project: lead.project, price: bid?.price ?? '', weeks: bid?.weeks ?? '' },
  })
  notify('partner', { from: { name: lead.company?.name }, action: 'wants to hire you for', target: lead.project, route: `/connect/leads/${lead.id}` })
}
export function acceptHireRequest(lead, account, by) {
  const card = openHireRequest(lead)
  if (!card) return
  card.status = 'accepted'
  hireLine(lead, 'hire-accepted', 'you')
  winLead(lead, account, by, { line: false })
}
export function declineHireRequest(lead, account, by, reason) {
  const card = openHireRequest(lead)
  if (!card) return
  Object.assign(card, { status: 'declined', reason })
  hireLine(lead, 'hire-declined', 'you', { reason })
  account.log(lead.id, { by, kind: 'note', text: `declined the hire: ${reason}` })
}
// The business cancelled it, or nobody answered in time.
export function endHireRequest(lead, status) {
  const card = openHireRequest(lead)
  if (!card) return
  card.status = status
  hireLine(lead, `hire-${status}`, 'them')
  notify('partner', {
    from: { name: lead.company?.name },
    action: status === 'cancelled' ? 'cancelled the hire request for' : `didn’t get your answer in ${HIRE_REQUEST_DAYS} days, so the hire request lapsed for`,
    target: lead.project,
    route: `/connect/leads/${lead.id}`,
  })
}

// The business hired another partner: the lead is Lost to a competitor, and
// the thread ends there.
export function hiredElsewhere(lead, account) {
  const by = lead.company?.contact ?? 'The business'
  account.log(lead.id, { by, kind: 'change', field: 'Stage', from: lead.stage, to: 'Lost' })
  lead.messages.push({ id: `hired-other-${Date.now()}`, from: 'them', kind: 'hired-other', at: Date.now() })
  lead.stage = 'Lost'
  lead.closed = { stage: 'Lost', reason: 'Lost to competitor' }
}

// A lead added here has no hire in Connect: the partner marks it Won (`by`).
export function winLead(lead, account, by = isCrm(lead) ? crmLabel(account) : lead.company.contact, { line = true } = {}) {
  const match = matchFor(lead, account.customers)
  const target = match && (match.auto || lead.customerMatch === 'yes') ? match.customer : null
  account.log(lead.id, { by, kind: 'change', field: 'Stage', from: lead.stage, to: 'Won' })
  lead.stage = 'Won'
  lead.closed = { stage: 'Won' }
  if (line && hasThread(lead)) lead.messages.push({ id: `hired-${Date.now()}`, from: 'them', kind: 'hired', at: Date.now() })
  if (target) {
    account.attachLead(target.id, lead.id)
    lead.customerId = target.id
    lead.createdCustomer = false
    account.log(target.id, { by, kind: 'note', text: `${isCrm(lead) ? 'won' : 'hired you for'} ${lead.project}` })
  } else {
    lead.customerId = account.addWonCustomer(lead)
    lead.createdCustomer = true
  }
}

// Moved back out of Won in the CRM: a live lead again. The customer the win
// made goes too, unless it has sites or other projects by now.
export function reopenLead(lead, stage, account) {
  const by = crmLabel(account)
  account.log(lead.id, { by, kind: 'change', field: 'Stage', from: 'Won', to: stage })
  const c = account.customers.find((x) => x.id === lead.customerId)
  lead.stage = stage
  lead.closed = null
  if (!c) return
  const others = c.leadIds.filter((id) => id !== lead.id)
  const hasSites = c.sites.length || c.linkedSites?.length || c.linked
  if (lead.createdCustomer && !others.length && !hasSites) {
    account.dropWonCustomer(c.id)
    account.log(lead.id, { by, kind: 'note', text: `${c.name} removed from Customers` })
  } else {
    account.detachLead(c.id, lead.id)
    account.log(c.id, { by, kind: 'note', text: `${lead.project} reopened as a lead` })
  }
  lead.customerId = null
  lead.createdCustomer = false
}

export const crmLabel = (account) => CRMS[account.edits.crm?.crm]?.label ?? 'Your CRM'

// A Connect customer's thread: the won lead's, which carries on after the
// hire, or for a customer whose bid isn't in this demo, what was said since.
export function threadFor(c, leads, account) {
  const lead = [...c.leadIds].reverse().map((id) => leads.find((l) => l.id === id)).find((l) => l && hasThread(l))
  if (lead) return { lead, messages: lead.messages, project: lead.project, company: lead.company, brief: lead.brief }
  if (c.source !== 'connect') return null
  return {
    lead: null,
    messages: account.edits.threads[c.id] ?? [],
    project: c.project,
    company: { name: c.name, contact: c.contact },
    brief: null,
  }
}
export const customerNeedsReply = (c, leads, account) => threadFor(c, leads, account)?.messages.at(-1)?.from === 'them' &&
  threadFor(c, leads, account).messages.at(-1).kind === 'text'

// ── Requirements updates (docs/edit-requirements.md) ────────────────────────
// The business edits in Connect, so the partner product has no button for it;
// the demo plays that side. The new version arrives as an update message with
// the old one beside it, and the lead is marked until the partner answers.
//
// ⚠️ THE EARLIER MESSAGES KEEP THEIR VERSION. A seeded requirements message
// reads `lead.brief`, which now changes, so it is pinned to the old copy first.
const NEXT_BAND = { 'inr-1': 'inr-2', 'inr-2': 'inr-3', 'inr-3': 'inr-4', 'usd-1': 'usd-2', 'usd-2': 'usd-3', 'usd-3': 'usd-4' }
const LATER = { now: 'quarter', quarter: 'half', half: 'none', none: 'half' }
export function businessUpdatesRequirements(lead) {
  const prev = JSON.parse(JSON.stringify(lead.brief))
  for (const m of lead.messages) if (m.kind === 'brief' && !m.brief) m.brief = prev
  const extra = ' We have also added two depots in Goa, which need the same tracking from day one.'
  const next = {
    ...prev,
    // A second run changes the wording rather than adding the same sentence.
    scope: prev.scope.includes(extra.trim())
      ? prev.scope.replace('two depots in Goa', 'three depots in Goa and Belgaum')
      : `${prev.scope.trim()}${extra}`,
    budget: NEXT_BAND[prev.budget] ?? prev.budget,
    timeline: LATER[prev.timeline] ?? 'half',
  }
  lead.brief = next
  lead.messages.push(updateMessage('them', prev, next))
  lead.requirementsUpdated = true
}

// "Quote still stands": confirms the figure against the newest version.
export function confirmQuote(lead) {
  lead.messages.push({ id: `confirmed-${Date.now()}`, from: 'you', kind: 'confirmed', at: Date.now() })
  lead.requirementsUpdated = false
}

// A new quote. The old card reads "Replaced" from here on.
export function sendQuote(lead, bid) {
  lead.messages.push({ id: `bid-${Date.now()}`, from: 'you', kind: 'bid', at: Date.now(), bid })
  lead.requirementsUpdated = false
}

// Which apps a lead's work is in: a lead the partner added carries its own;
// a Connect lead has the business's answer (older requirements only carry
// modules, so their apps are read from those).
// Always PROJECT_APPS values. A lead the partner added stores app labels
// ("ERPNext", as its title is built from them); module keys name Frappe HR
// `hrms`, its repo name.
const MODULE_APP = { hrms: 'frappe-hr' }
const valueOfLabel = (label) => PROJECT_APPS.find((a) => a.label === label)?.value ?? label
export const appsOfLead = (l) =>
  !l
    ? []
    : l.source === 'added'
      ? (l.apps ?? []).map(valueOfLabel)
      : (l.brief?.projectApps ?? Object.keys(l.brief?.modules ?? {}).map((k) => MODULE_APP[k] ?? k))
