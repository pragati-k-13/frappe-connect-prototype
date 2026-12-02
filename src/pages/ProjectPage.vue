<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Alert, Avatar, Button, Dialog, Dropdown, MultiSelect, ScrollArea, Select, Tooltip, toast } from 'frappe-ui'
import ConnectShell from '../components/ConnectShell.vue'
// Demo option 3: main's page, kept whole for comparison. See the Demo menu.
import ProjectPageOld from './ProjectPageOld.vue'
import BriefDetailsDialog from '../components/BriefDetailsDialog.vue'
import HirePartnerDialog from '../components/HirePartnerDialog.vue'
import NewProjectDialog from '../components/NewProjectDialog.vue'
import PackScopeDialog from '../components/PackScopeDialog.vue'
import PackTermsDialog from '../components/PackTermsDialog.vue'
import ProjectBids from '../components/ProjectBids.vue'
import LogoStack from '../components/LogoStack.vue'
import PartnerRegionSelect from '../components/PartnerRegionSelect.vue'
import ProjectThreadPanel from '../components/ProjectThreadPanel.vue'
import HiredPath from '../components/HiredPath.vue'
import { logoFor } from '../data/logos'
import { APP_LOGOS } from '../data/apps'
import PackSetupTasks from '../components/PackSetupTasks.vue'
import PackWelcomeDialog from '../components/PackWelcomeDialog.vue'
import BookSlotDialog from '../components/BookSlotDialog.vue'
import WriteReviewDialog from '../components/WriteReviewDialog.vue'
import IconMore from '~icons/lucide/ellipsis'
import { APPS, PARTNERS, PROJECT_APPS, implementerFor, isFrappe } from '../data/partners'
import { DEFAULT_REGION, STARTER_PACKS, checkoutFor, marketFor } from '../data/packs'
import {
  FRAPPE_CLOUD_PARTNER_URL,
  FRAPPE_CLOUD_URL,
  isDraft,
  isStageDone,
  partnerCodeFor,
  stageOf,
} from '../data/project'
import { appsInUse, sharedAnswers } from '../data/company'
import { TIMELINES, budgetBandsFor, budgetLabel, partnerWhere, timelineLabel } from '../data/custom'
import { REGION_OF, countriesOfGeo, geoOfCountries } from '../data/quiz'
import { HIRE_REQUEST_DAYS, SEND_HOLD_MS, useConnectStore } from '../stores/connect'
import { useContactPartner } from '../utils/contact'

// SCREEN — one project. Where it stands, and what it wants from you next.
//
// ⚠️ ONE COLUMN. The title, the step you are at, its tasks and the button that
// moves on. The requirements are one click away in the header's Requirements row.
const store = useConnectStore()
const route = useRoute()
const router = useRouter()
// ⚠️ `messagePartner`, NOT `contactPartner`. This page's partner is the firm
// already building this project, so there are no requirements to collect —
// see the note in `utils/contact.js`.
const { messagePartner } = useContactPartner()

const project = computed(() => store.projectBy(route.params.id))
// The partner on custom work, `FRAPPE_TEAM` on a Starter Pack — Frappe
// implements packs itself.
const partner = computed(() => implementerFor(project.value?.partnerId))
// ⚠️ A REVIEW IS OF A PARTNER, and is published on their profile. Frappe has
// neither, so a pack project never asks for one.
const reviewable = computed(() => Boolean(partner.value) && !isFrappe(partner.value))
// ⚠️ A LIST. A project holds several packs — they are disjoint modules and
// the recommendation ticks more than one.
// Only on a project that BOUGHT them: an unshared project still carries the
// packs it was recommended (`createProject`), which are not a purchase and
// would hide its budget and requirements in the rail.
const packs = computed(() =>
  project.value?.service === 'pack'
    ? (project.value.packs ?? []).map((v) => STARTER_PACKS.find((p) => p.value === v)).filter(Boolean)
    : [],
)
const stage = computed(() => stageOf(project.value?.service, project.value?.stage))
const region = computed(() => marketFor(store.company.country) ?? DEFAULT_REGION)

// ── Arriving from payment ───────────────────────────────────────────────────
// Checkout lands here with `?paid=1`: the dialog opens once, and the flag is
// dropped so a reload or Back does not open it again.
const paidOpen = ref(false)
// The welcome dialog's first step on arrival from payment (`?paid=1`), or
// straight to the company questions from the task.
const welcomeStart = ref(1)
const kickoffOpen = ref(false)
onMounted(() => {
  if (!route.query.paid) return
  welcomeStart.value = 1
  paidOpen.value = true
  const { paid, ...query } = route.query
  router.replace({ query })
})
// The "Pay upfront" task's line: what was paid and when, priced by the same
// function as the basket and the processor's page.
const receipt = computed(() => {
  if (project.value?.service !== 'pack' || !packs.value.length) return null
  const total = checkoutFor(packs.value, region.value).total
  const on = project.value.at ? ` on ${fmtDate(project.value.at)}` : ''
  return `${total} paid to Frappe${on}. A receipt was sent to your email.`
})
// ⚠️ Inert, and saying so: a prototype has no invoice to render.
const downloadInvoice = () =>
  toast.info('Invoices are not built yet', {
    id: 'invoice',
    description: 'This is where the tax invoice would download.',
  })

const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

const reviewed = computed(() => Boolean(partner.value && store.myReviewOf(partner.value.id)))

// The requirements as they went out — the copy carried in the partners'
// threads, so the business reads exactly what the partners read.
// Before they have been sent, the project's own saved requirements, in the
// same shape.
const brief = computed(() => {
  const sent = store.threads
    .flatMap((t) => t.messages ?? [])
    .findLast((m) => m.brief?.projectId === project.value?.id)?.brief
  // ⚠️ A PACK'S ANSWERS COME AFTER ITS SNAPSHOT: the booking card is written
  // at checkout, and the company questions are asked once paid. So the live
  // answers go over it — the ones a pack asks, and nothing it no longer does.
  if (sent && project.value?.service === 'pack') {
    const company = project.value.answers ?? store.company
    return {
      ...sent,
      employees: company.employees,
      segments: company.segments,
      apps: appsInUse(company),
      focus: company.focus ?? '',
    }
  }
  // The project's current apps ride along, as `briefOf` does, so reading and
  // editing show the same apps.
  if (sent) return { ...sent, projectApps: [...(project.value?.apps ?? sent.projectApps ?? [])] }
  const own = project.value?.brief
  if (!own?.scope) return null
  const company = project.value.answers ?? store.company
  return {
    ...own,
    modules: project.value.modules ?? {},
    country: company.country,
    employees: company.employees,
    segments: company.segments,
    ...sharedAnswers(company),
    // This project's starting point, when it has its own — see `emptyBrief`.
    ...(own.operations ? { operations: own.operations } : {}),
    ...(own.problems?.length ? { problems: [...own.problems] } : {}),
  }
})
const briefOpen = ref(false)
// A sent requirements message opened from the panel: `{ brief, previous }`.
const sentBrief = ref(null)

// ── A partner's conversation, beside the quotes ─────────────────────────────
// Message and a quote's note open it in the shell's panel, so the list stays
// where it was. `reply` when it came from the note. `at` remounts the panel on
// every open, so a second click on the same note starts the reply again.
const thread = ref(null)
// `focus`: a message to open the panel at (a declined hire's line).
const openThread = ({ partnerId, reply = false, focus = null }) => (thread.value = { partnerId, reply, focus, at: Date.now() })
watch(() => route.params.id, () => (thread.value = null))
const canReview = computed(() => Boolean(reviewable.value && project.value?.completedAt && !reviewed.value))

// ── The header ──────────────────────────────────────────────────────────────
// Linear's project header, in frappe-ui: the app's mark above the title, then
// a Properties row of pills and a Requirements row. ⚠️ COLOUR IS A STATUS OR A
// BRAND, NEVER WHICH PROPERTY IT IS (Linear's rule). Budget, timeline and
// partner region are answers, not states, so their icons are lucide line icons
// in ink-gray-6: the same icons the requirements dialog shows for them
// (BriefSummary) and the quote cards' fact gray. The apps keep their logos. A property gets a colour
// only once it has a real state to show. Each pill edits its own value in
// place (below).
// No stage chip: the tabs below already say where things stand.
const appsOf = computed(() =>
  (project.value?.apps ?? []).map((v) => ({
    value: v,
    label: APPS.find((a) => a.value === v)?.label ?? v,
    logo: APP_LOGOS[v] ?? null,
  })),
)
// The pill's stack. Its label counts the apps, so no "+N".
const appLogos = computed(() => appsOf.value.map((a) => ({ image: a.logo, label: a.label })))
const appLabel = computed(() => (appsOf.value.length === 1 ? appsOf.value[0].label : `${appsOf.value.length} apps`))
// The answers the requirements were built on: the project's, else the account's.
const companyOf = computed(() => project.value?.answers ?? store.company)
const headerProps = computed(() => {
  const b = { ...(brief.value ?? project.value?.brief ?? {}), ...pending.value }
  return {
    budget: b.budget ? budgetLabel(b.budget) : '',
    timeline: b.timeline ? timelineLabel(b.timeline) : '',
    region: `Partners ${partnerWhere(companyOf.value, b, { tight: true })}`,
  }
})
// "sent to 13 partners" once the requirements have gone out.
// ⚠️ WHO AN EDIT REACHES, not who it first went to: partners marked Not
// interested don't get updates, so the toasts and the apps dialog count the
// same threads the requirements editor's "Send to N partners" does.
const sentTo = computed(() => (project.value ? store.requirementsRecipients(project.value.id).length : 0))

// ── Editing a property in place ─────────────────────────────────────────────
// Each pill edits its own value, the same gesture before and after sending.
// Once a partner is hired the requirements are locked, so the pills are facts.
// What a change does depends on what it touches (see `SCOPE_PARTS` in
// data/messages.js — partners are told about every change, and only a change
// to the work labels their quotes):
//   budget, timeline,  saved after SEND_HOLD_MS behind an Undo toast. Changes
//   partner region     inside the hold go out as one update. The region only
//                      changes what the requirements say: an edit goes to the
//                      partners who have them, never to new ones
//                      (docs/edit-requirements.md).
//   apps               a dialog first: it labels every quote so far.
// Before anything is sent there's no one to tell, so changes just save.
const canEdit = computed(() => Boolean(project.value && !project.value.partnerId && !project.value.service?.startsWith?.('pack')))
// ⚠️ LOCKED, NOT HIDDEN, while a hire request is out: the pickers still open so
// the picks can be read (Apps shows only a count), every option off, and the
// reason at the foot of the list, readable by touch and keyboard, not a hover.
const pickerLock = computed(() =>
  project.value?.hire ? `Locked while ${PARTNERS.find((p) => p.id === project.value.hire.partnerId)?.name} answers your hire request` : '',
)
const lockOptions = (options) => (pickerLock.value ? options.map((o) => ({ ...o, disabled: true })) : options)
const saveRequirements = (patch) => {
  if (!project.value.service) return store.updateDraftBrief(project.value.id, patch)
  return store.updateRequirements(project.value.id, patch)
}
const budgetOptions = computed(() => budgetBandsFor(project.value?.answers?.country ?? store.company.country))
const currentOf = (key) => (brief.value ?? project.value?.brief ?? {})[key]
const pending = ref({})
let holdTimer = null
const HOLD_TOAST = 'requirements-hold'
const commitPending = () => {
  clearTimeout(holdTimer)
  holdTimer = null
  const patch = { ...pending.value }
  pending.value = {}
  if (Object.keys(patch).length && project.value) saveRequirements(patch)
}
const undoPending = () => {
  clearTimeout(holdTimer)
  holdTimer = null
  pending.value = {}
}
// Which pill a stored key belongs to, for the toast: "the new budget".
const PART_OF = { budget: 'budget', timeline: 'timeline', regions: 'region', countries: 'region', geoAsked: 'region' }
const same = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b)
const holdChange = (patch) => {
  if (Object.entries(patch).every(([k, v]) => same(v, pending.value[k] ?? currentOf(k)))) return
  if (!sentTo.value) return saveRequirements(patch)
  const next = { ...pending.value, ...patch }
  for (const k of Object.keys(next)) if (same(next[k], currentOf(k))) delete next[k]
  pending.value = next
  clearTimeout(holdTimer)
  if (!Object.keys(next).length) return toast.dismiss(HOLD_TOAST)
  holdTimer = setTimeout(() => {
    commitPending()
    toast.dismiss(HOLD_TOAST)
  }, SEND_HOLD_MS)
  const parts = [...new Set(Object.keys(next).map((k) => PART_OF[k]))]
  const what = parts.length > 1 ? 'changes' : parts[0]
  toast(`${sentTo.value} ${sentTo.value === 1 ? 'partner' : 'partners'} will see the new ${what}`, {
    id: HOLD_TOAST,
    duration: SEND_HOLD_MS,
    action: { label: 'Undo', onClick: undoPending },
  })
}
const setTerm = (key, value) => holdChange({ [key]: value })
// Leaving the page mid-hold sends what was held, as the timer would have.
onBeforeUnmount(commitPending)
watch(() => route.params.id, (id, was) => was && commitPending())
// Budget and timeline: frappe-ui Select, the single-choice picker (its check
// sits on the right, as in every frappe-ui picker).
const termOptions = (key) =>
  (key === 'budget' ? budgetOptions.value : TIMELINES).map((o) => ({
    label: o.label,
    value: o.value,
  }))
const termValue = (key) => pending.value[key] ?? currentOf(key)

// Partner region: the partner directory's own picker (`PartnerRegionSelect`),
// so where a partner is gets picked the same way everywhere. It commits on
// close; none ticked means anywhere.
const geoOpen = ref(false)
const geoDraft = ref([])
watch(geoOpen, (open) => {
  const b = { ...(brief.value ?? project.value?.brief ?? {}), ...pending.value }
  const near = REGION_OF[companyOf.value?.country]
  if (open) {
    geoDraft.value = countriesOfGeo(b, b.geoAsked ? null : near)
    return
  }
  const next = geoOfCountries(geoDraft.value)
  // Unchanged from "near the business": leave it as it was.
  const wasNear = !b.geoAsked && !(b.regions ?? []).length && !(b.countries ?? []).length
  if (wasNear && !next.countries.length && next.regions.length === 1 && next.regions[0] === near) return
  holdChange({ ...next, geoAsked: true })
})

// Apps: a multi-select that commits when it closes, so several ticks are one
// change. A change after sending asks first.
const APP_OPTIONS = PROJECT_APPS.map((a) => ({ label: a.label, value: a.value }))
const appsOpen = ref(false)
const appsDraft = ref([])
const appsConfirm = ref(null)
// The dialog's words, kept after it closes so they don't empty mid-fade.
const appsCopy = ref({ title: '', alert: '', body: '' })
watch(appsOpen, (open) => {
  if (open) {
    appsDraft.value = [...(project.value?.apps ?? [])]
    return
  }
  const before = project.value?.apps ?? []
  const after = appsDraft.value
  const same = before.length === after.length && before.every((a) => after.includes(a))
  if (same) return
  if (!after.length) return toast('Pick at least one app')
  if (!sentTo.value) return saveRequirements({ projectApps: [...after] })
  const label = (v) => APPS.find((a) => a.value === v)?.label ?? v
  const added = after.filter((a) => !before.includes(a)).map(label)
  const removed = before.filter((a) => !after.includes(a)).map(label)
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0])
  const n = sentTo.value
  const q = quotesSoFar.value
  // The alert says what the quotes were priced on; the body says what that
  // means and what partners do. Partners are told, never asked.
  // One app named; past that, no list: the apps were picked a second ago, and
  // a list made the alert's one line truncate.
  const pricedOn =
    added.length + removed.length > 1 ? 'on your old apps' : added.length ? `without ${added[0]}` : `with ${removed[0]}`
  const change = [added.length && `You added ${list(added)}.`, removed.length && `You removed ${list(removed)}.`].filter(Boolean).join(' ')
  appsCopy.value = {
    title: `Send this change to ${n} ${n === 1 ? 'partner' : 'partners'}?`,
    alert: q ? `${q} ${q === 1 ? 'quote was' : 'quotes were'} priced ${pricedOn}` : '',
    body: q
      ? `${q === 1 ? 'That quote' : 'Those quotes'} may no longer match what you need. Each partner sees what changed, and those who quoted may revise.`
      : `${change} Each partner sees what changed.`,
  }
  appsConfirm.value = { apps: [...after] }
})
const quotesSoFar = computed(() => (project.value?.bids ?? []).filter((b) => b.state !== 'not-interested').length)
const confirmApps = () => {
  saveRequirements({ projectApps: appsConfirm.value.apps })
  toast.success(`Sent to ${sentTo.value} ${sentTo.value === 1 ? 'partner' : 'partners'}`)
  appsConfirm.value = null
}

// ── A draft ─────────────────────────────────────────────────────────────────
// Editable and deletable until it starts — see `isDraft`.
const draft = computed(() => isDraft(project.value))
const editing = ref(false)
const deleting = ref(false)

const saveDraft = (details) => {
  store.updateDraft(project.value.id, details)
  editing.value = false
  toast.success('Saved')
}

const deleteDraft = () => {
  const name = project.value.name
  if (!store.deleteDraft(project.value.id)) return
  deleting.value = false
  router.push(store.projectHome)
  toast.success(`${name} deleted`)
}

// The title is the rename: click it and type. An empty name puts the old one
// back. A textarea, so a long name wraps the way the heading did; Enter saves
// rather than breaking the line.
const titleDraft = ref('')
watch(() => project.value?.name, (name) => (titleDraft.value = name ?? ''), { immediate: true })
const saveTitle = () => {
  const name = titleDraft.value.trim()
  if (!name || name === project.value?.name) return (titleDraft.value = project.value?.name ?? '')
  store.renameProject(project.value.id, name)
}

// ⚠️ EVERY PROJECT ACTION IN ONE MENU, the bar's •••, on every stage. Edit
// first; New project in its own group, because the rail has no "Projects" row
// to hang a + on and people who open this menu to edit find it here (Search
// offers it too); Delete last, red, and only before the requirements have gone
// to partners — after that there are people relying on them.
// ⚠️ NO "DRAFT" IN THE COPY. It is the code's name for a project nobody has
// been sent yet, not a word the business uses for it.
const menu = computed(() => [
  {
    group: 'edit',
    hideLabel: true,
    options: [
      // Sent requirements are edited from the header's pills and View details,
      // the name from the title itself. A draft keeps its Edit, which reopens
      // the New project dialog it was made in.
      draft.value && { label: 'Edit', icon: 'lucide-pencil', onClick: () => (editing.value = true) },
    ].filter(Boolean),
  },
  { group: 'new', hideLabel: true, options: [{ label: 'New project', icon: 'lucide-plus', onClick: () => store.openNewProject() }] },
  {
    group: 'delete',
    hideLabel: true,
    options: draft.value
      ? [{ label: 'Delete project', icon: 'lucide-trash-2', theme: 'red', onClick: () => (deleting.value = true) }]
      : [],
  },
])

// ── Editing sent requirements ───────────────────────────────────────────────
// Custom work whose requirements went out and that has no partner yet. See
// docs/edit-requirements.md. Locked once hired.
const sent = computed(
  () =>
    project.value?.service === 'custom' &&
    !project.value.partnerId &&
    store.threads.some((t) => t.messages.some((m) => m.kind === 'brief' && m.brief?.projectId === project.value.id)),
)
const hiredName = computed(() => (project.value?.partnerId ? PARTNERS.find((p) => p.id === project.value.partnerId)?.name : ''))
// Saved before any firm has them: the dialog shows the new values, no toast.
const onRequirementsSaved = ({ sent: n }) => n && toast.success(`Sent to ${n} ${n === 1 ? 'partner' : 'partners'}`)

// ── Acting on a task ────────────────────────────────────────────────────────
const rating = ref(false)
const termsOpen = ref(false)
const scopeOpen = ref(false)
const openScope = () => (scopeOpen.value = true)

// ⚠️ ONE-WAY, AND RECORDED BY THE ACT. Completion is written by the thing that
// completed it — a box ticked in consent, a link followed, a code copied, a
// dialog confirmed — never by a hand on a status mark.
const tick = (key) => store.completeTask(project.value.id, key)
const tickByAction = (action) => {
  const task = (stage.value?.yours ?? []).find((t) => t.action === action)
  if (task) tick(task.key)
}

const copyCode = async (task) => {
  // ⚠️ Needs a partner: the code is what bills the site to THEM.
  if (!partner.value) return toast.info('Hire a partner first')
  const code = partnerCodeFor(project.value, partner.value)
  try {
    await navigator.clipboard.writeText(code)
    toast.success('Partner code copied', { description: code })
  } catch {
    toast.info(`Your partner code is ${code}`, {
      description: 'Your browser blocked the clipboard. Copy it from here.',
    })
  }
  tick(task.key)
}

// ⚠️ The task's `action` names a KIND, not a handler. Adding a kind to
// `data/project.js` without a case below leaves the button inert, so the
// default says so rather than swallowing the press.
const act = (task) => {
  if (!project.value) return
  switch (task.action) {
    case 'terms':
      // On a pack the terms are read before they are agreed: the dialog
      // records the agreement. The custom spine ticks in place.
      if (project.value.service === 'pack') return (termsOpen.value = true)
      return tick(task.key)
    case 'company':
      welcomeStart.value = 2
      return (paidOpen.value = true)
    case 'kickoff':
      return (kickoffOpen.value = true)
    case 'fc-login':
      window.open(FRAPPE_CLOUD_URL, '_blank', 'noopener')
      return tick(task.key)
    case 'copy-code':
      return copyCode(task)
    case 'invoice':
      return downloadInvoice()
    case 'fc-link':
      window.open(FRAPPE_CLOUD_PARTNER_URL, '_blank', 'noopener')
      return tick(task.key)
  }
  toast.info('Not built yet')
}

// The company task's line once answered: size, industry, what they use.
const companySummary = computed(() => {
  const c = store.company
  if (!c.employees) return null
  const apps = (c.apps ?? []).map((a) => (a === 'Something else' && c.appsOther ? c.appsOther : a))
  const parts = [`${c.employees} employees`, ...(c.segments ?? [])]
  return `${parts.join(', ')}${apps.length ? `. Uses ${apps.join(', ')}` : ''}.`
})

// The company task's answers, saved to the account and the task ticked — which
// unlocks the kickoff.
const saveCompanyAnswers = (answers) => {
  store.saveCompany({ ...store.company, ...answers })
  tick('company')
  paidOpen.value = false
  toast.success('Saved')
}

const termsAgreed = computed(() => (project.value?.done ?? []).includes('agree-terms'))

// ── Hiring, on custom work ──────────────────────────────────────────────────
// ⚠️ TWO REFS, NOT ONE. The record stays until another Hire replaces it, so the
// dialog's title does not empty out while it fades.
const chosen = ref(null)
const hiring = ref(false)
const chosenBid = computed(
  () => (project.value?.bids ?? []).find((b) => b.partnerId === chosen.value?.id) ?? null,
)

const choose = (partnerRecord) => {
  chosen.value = partnerRecord
  hiring.value = true
}

// ⚠️ THE TERMS AND THE HIRE ARE ONE ACT. `HirePartnerDialog` collects the
// agreement before the commitment, and `termsAt` records that it happened.
// ⚠️ HIRE SENDS A REQUEST (as on staging): the partner accepts or declines,
// and only then is anyone hired. The page shows the wait, so no toast.
const hire = () => {
  if (chosen.value) store.sendHireRequest(project.value.id, chosen.value.id)
}

// ── Waiting on a hire request ───────────────────────────────────────────────
const hireFirm = computed(() => PARTNERS.find((p) => p.id === project.value?.hire?.partnerId) ?? null)
const hireNotice = computed(() => {
  const n = project.value?.hireNotice
  const firm = n && PARTNERS.find((p) => p.id === n.partnerId)
  if (!firm) return null
  // The reason in quote marks: the partner's own words, like a quote's note.
  return n.kind === 'declined'
    ? { kind: 'declined', title: `${firm.name} declined the hire`, detail: `“${n.reason}”` }
    : { kind: 'expired', title: `${firm.name} didn’t answer in ${HIRE_REQUEST_DAYS} days`, detail: '' }
})
// While a request is out, the requirements are what the partner is answering.
const hireLock = computed(() =>
  hireFirm.value ? `These are locked while ${hireFirm.value.name} answers your hire request.` : '',
)

const recordWhy = (why) => store.setChooseReason(project.value.id, why)

// ── Moving on ───────────────────────────────────────────────────────────────
// Optional tasks do not hold the step up — see `isStageDone`. Packs only:
// custom work has no step to finish, see the hired state below.
const yoursDone = computed(() => isStageDone(stage.value, project.value))

// ── Custom work, once hired ─────────────────────────────────────────────────
// ⚠️ NO STEPPER. Custom work is two states, not two steps: choosing among
// quotes, then a partner doing the work. A bar that filled up the moment you
// hired read as "done" just as the work began.
// One optional hosting task now (see `HiredPath`): it opens Frappe Cloud's
// partner screen, where the code is entered.
const setUpHosting = () => {
  window.open(FRAPPE_CLOUD_PARTNER_URL, '_blank', 'noopener')
  tick('custom-fc-link')
}

// ⚠️ THE PARTNER SAYS WHEN IT IS DONE; THE BUSINESS CONFIRMS. Moving the
// customer to Live on the partner's side sets `liveAt`. There is no button for
// the business to end the project on its own: it used to sit under three
// optional tasks, enabled the moment you hired, and one press closed a
// seven-week engagement on day one and asked for a public review of work that
// had not started.
const confirmLive = () => {
  store.completeProject(project.value.id)
  toast.success('Project completed')
  if (reviewable.value) rating.value = true
}
const notLiveYet = () => {
  store.notLiveYet(project.value.id)
  toast.success(`Note sent to ${partner.value?.name ?? 'your partner'}`)
}

// The project ends when the business says the work is done, and that is the
// moment the public review is asked for.
const shareSiteUrl = (url) => {
  store.shareSiteUrl(project.value.id, url)
  toast.success(`Site URL shared with ${partner.value?.name ?? 'your partner'}`)
}

// A pack's own way to finish. Custom work finishes through `confirmLive`.
const complete = () => {
  store.completeProject(project.value.id)
  toast.success('Project completed')
  if (reviewable.value) rating.value = true
}
</script>

<template>
  <!-- `flush`, because the rail is part of the CHROME rather than a card in the
       page: it runs the full height beside the content with its own scroll. -->
  <ProjectPageOld v-if="store.quoteLayout === 'old'" />
  <ConnectShell
    v-else
    flush
    :root-label="store.projectListInRail ? 'All projects' : (project?.name ?? 'Project')"
    root-to="/connect/projects"
    :crumb="store.projectListInRail ? (project?.name ?? 'Project') : null"
  >
    <!-- The name alone: with one to three projects the rail lists them and
         has no list page to go back to. Past that, "All projects /" returns. -->
    <!-- The •••, on every project, whatever its stage. -->
    <template v-if="project" #action>
      <Dropdown :options="menu" align="end">
        <Button variant="subtle" aria-label="Project actions">
          <template #icon><IconMore class="size-4" /></template>
        </Button>
      </Dropdown>
    </template>
    <div class="flex min-h-0 min-w-0 flex-1">
      <ScrollArea class="min-h-0 min-w-0 flex-1">
        <!-- The started project's column brings its own padding
             (`fc-page-read`); the missing-project state and a draft keep the
             page's. -->
        <div class="w-full pb-10 pt-8" :class="!project ? 'px-5 lg:px-8' : ''">
          <!-- An id that names nothing: a forwarded or stale link should land
               somewhere it can be recovered from. -->
          <div v-if="!project" class="py-20 text-center">
            <p class="text-lg font-medium text-ink-gray-8">No such project</p>
            <p class="mx-auto mt-1 max-w-sm text-p-base text-ink-gray-6">
              This link doesn't match any of your projects.
            </p>
            <Button class="mt-4" variant="solid" label="Go to projects" :route="store.projectHome" />
          </div>

          <!-- ⚠️ `fc-page-read`, 720px and centred — the app's width for a page
               read top to bottom, which names a project — so body copy does
               not stretch across a wide pane beside the rail. Every stage has
               the rail, the unshared one included. -->
          <div v-else class="fc-page-list fc-page-project mx-auto w-full">
            <!-- ⚠️ THE PAGE'S ANCHOR: the project's name, large, with what was
                 asked for as an icon and a word or two each. Everything else
                 The header's Requirements row opens the requirements. -->
            <!-- Demo option 5: the boxed quotes sit closer to the header; the
                 box's border already separates them. -->
            <header :class="store.quoteLayout === 'box' && !project?.partnerId ? 'mb-10' : 'mb-14'">
              <!-- The project's mark: the briefcase the sidebar gives every
                   project, gray in a gray tile. (It was the apps' logos, which
                   the apps pill already shows.) -->
              <div class="flex size-9 items-center justify-center rounded-4 bg-surface-gray-2" aria-hidden="true">
                <span class="lucide-briefcase-business size-5 text-ink-gray-5" />
              </div>
              <!-- Click to rename, the way Gameplan's page title works: always an
                   input, no border, saved when you leave it. A gray fill on
                   hover and while typing says it's editable (with none, a
                   click looked like it did nothing). Enter saves, Esc
                   puts the old name back. The name is the business's own, so
                   it stays editable whatever the stage. -->
              <!-- Sized by an invisible copy of the name in the same grid cell,
                   so the field (and its hover fill) is only as wide as the
                   name, and a long name wraps with the fill. -->
              <h1 class="-mx-2 mt-4">
                <span class="inline-grid max-w-full align-top">
                  <span
                    aria-hidden="true"
                    class="invisible col-start-1 row-start-1 whitespace-pre-wrap break-words px-2 text-4xl font-semibold"
                  >{{ titleDraft }}&#8203;</span>
                  <textarea
                    v-model="titleDraft"
                    rows="1"
                    cols="1"
                    maxlength="80"
                    aria-label="Project name"
                    class="col-start-1 row-start-1 block h-full w-full resize-none overflow-hidden rounded-4 border-0 bg-surface-base px-2 py-0 text-4xl font-semibold text-ink-gray-8 transition-colors hover:bg-surface-gray-2 focus:bg-surface-gray-2 focus:outline-none focus:ring-0"
                    @keydown.enter.prevent="$event.target.blur()"
                    @keydown.esc="titleDraft = project.name; $event.target.blur()"
                    @blur="saveTitle"
                  />
                </span>
              </h1>

              <!-- One row, no labels: each pill says what it is by its value and
                   icon. The ••• at the end is the rest of the
                   requirements, the way Linear ends its properties row. -->
              <div class="-ml-2 mt-2 flex flex-wrap items-center gap-1">
                    <!-- The app stack, shared by the picker's trigger and the plain fact. -->
                    <template v-if="appsOf.length">
                      <MultiSelect
                        v-if="canEdit"
                        v-model="appsDraft"
                        v-model:open="appsOpen"
                        :options="lockOptions(APP_OPTIONS)"
                        hide-search
                      >
                        <template #item-prefix="{ item }">
                          <Avatar size="xs" shape="square" :image="APP_LOGOS[item.value] ?? undefined" :label="item.label" />
                        </template>
                        <template #footer>
                          <p v-if="pickerLock" class="px-2 py-1.5 text-p-sm text-ink-gray-6" role="status">{{ pickerLock }}</p>
                        </template>
                        <template #trigger="{ open, setOpen }">
                          <Button variant="ghost" :label="appLabel" :class="open ? '!bg-surface-gray-3' : ''" :style="open ? { '--fc-stack-ring': 'var(--surface-gray-3)' } : null" @click="setOpen(!open)">
                            <template #prefix>
                              <LogoStack :logos="appLogos" :count="false" />
                            </template>
                          </Button>
                        </template>
                      </MultiSelect>
                      <span v-else class="inline-flex h-7 items-center gap-1.5 px-2 text-base text-ink-gray-8">
                        <LogoStack :logos="appLogos" :count="false" />
                        {{ appLabel }}
                      </span>
                    </template>
                    <template v-for="t in [{ key: 'budget', icon: 'lucide-wallet text-ink-gray-6' }, { key: 'timeline', icon: 'lucide-calendar text-ink-gray-6' }]" :key="t.key">
                      <template v-if="headerProps[t.key]">
                        <Select
                          v-if="canEdit"
                          variant="ghost"
                          side="bottom"
                          align="start"
                          :model-value="termValue(t.key)"
                          :options="lockOptions(termOptions(t.key))"
                          @update:model-value="setTerm(t.key, $event)"
                        >
                          <template v-if="pickerLock" #footer>
                            <p class="px-2 py-1.5 text-p-sm text-ink-gray-6" role="status">{{ pickerLock }}</p>
                          </template>
                          <template #prefix><span :class="t.icon" class="size-4" aria-hidden="true" /></template>
                          <!-- No chevron, like the other pills. An empty slot falls back to it. -->
                          <template #suffix><span class="hidden" /></template>
                        </Select>
                        <span v-else class="inline-flex h-7 items-center gap-1.5 px-2 text-base text-ink-gray-8">
                          <span :class="t.icon" class="size-4" aria-hidden="true" />
                          {{ headerProps[t.key] }}
                        </span>
                      </template>
                    </template>
                    <!-- Where the partners should be. -->
                    <PartnerRegionSelect v-if="canEdit" v-model="geoDraft" v-model:open="geoOpen" :locked="pickerLock">
                      <template #trigger="{ open, setOpen }">
                        <Button variant="ghost" :label="headerProps.region" :class="open ? '!bg-surface-gray-3' : ''" @click="setOpen(!open)">
                          <template #prefix><span class="lucide-globe size-4 text-ink-gray-6" aria-hidden="true" /></template>
                        </Button>
                      </template>
                    </PartnerRegionSelect>
                    <span v-else class="inline-flex h-7 items-center gap-1.5 px-2 text-base text-ink-gray-8">
                      <span class="lucide-globe size-4 text-ink-gray-6" aria-hidden="true" />
                      {{ headerProps.region }}
                    </span>
                <Tooltip v-if="brief" text="All requirements">
                  <Button variant="ghost" icon="lucide-ellipsis" aria-label="All requirements" @click="briefOpen = true" />
                </Tooltip>
              </div>
            </header>
            <!-- Was a button in the rail: once the work is done, the review is
                 the one thing left to ask, so it sits under the name. -->
            <Alert
              v-if="canReview"
              class="mb-6"
              :title="`How was working with ${partner.name}?`"
              :primary-action="{ label: 'Write a review', onClick: () => (rating = true) }"
            />

            <!-- ⚠️ A STARTER PACK IS ONE LIST, not stages behind a progress bar
                 — see `PACK_STAGES`. Custom work keeps its stages. -->
            <template v-if="stage && project.service === 'pack'">
              <!-- No heading: the list opens the column on its own. The space
                   above it is the column's padding; the first row brings none
                   of its own (see `PackSetupTasks`). -->
              <div>
                <div>
                  <PackSetupTasks
                    :tasks="stage.yours"
                    :project="project"
                    :receipt="receipt"
                    :company-summary="companySummary"
                    :implementer="partner?.name ?? 'Frappe'"
                    @act="act"
                    @share-url="shareSiteUrl"
                  />
                </div>
              </div>
              <!-- Hidden until every task is done: before then it is a button
                   nobody can use. Frappe can close the project from its
                   side too; this is the customer's way to. -->
              <div v-if="yoursDone && !project.completedAt" class="mt-6">
                <Button variant="solid" label="Mark as complete" @click="complete" />
              </div>
            </template>

            <!-- ⚠️ ONE BRANCH FOR NOTHING-SENT AND CHOOSING, so the first send
                 doesn't swap in a second table: a separate branch remounted
                 it five seconds after Send and dropped its filter and sort. -->
            <template v-else-if="stage || draft">
              <div>
                <!-- How the last hire request ended, above the quotes: the
                     firm's card has left Quotes by then, so this is the one
                     place that says why. A request still out has no alert:
                     its card, first in Quotes, carries the days left and
                     Cancel request (see `ProjectBids`). -->
                <!-- One row (no description), the action on the right, the
                     detail quieter in the title. The theme's own solid
                     status icon, not a lucide one; the action in the slot
                     so it stays gray. -->
                <Alert
                  v-if="hireNotice && !project.partnerId && !hireFirm"
                  class="fc-alert-wrap mb-6"
                  :theme="hireNotice.kind === 'declined' ? 'red' : 'gray'"
                >
                  <template #actions>
                    <Button variant="ghost" size="sm" label="Dismiss" @click="store.dismissHireNotice(project.id)" />
                  </template>
                  <template #title>
                    {{ hireNotice.title }}<span v-if="hireNotice.detail" class="font-normal text-ink-gray-6">: {{ hireNotice.detail }}</span>
                  </template>
                </Alert>
                <!-- The quotes, while nobody is hired. Once somebody is, the
                     decision is made and the partner leads the page. -->
                <!-- Keyed by project: one instance across the first send, a fresh
                     sort and filter on the next project. -->
                <ProjectBids
                  v-if="!project.partnerId"
                  :key="project.id"
                  :project="project"
                  :active-id="thread?.partnerId ?? null"
                  @choose="choose"
                  @message="openThread"
                />

                <template v-else-if="partner">
                  <!-- ⚠️ THE PAGE'S ANCHOR: who is doing it, on a fill, the name
                     larger than anything below. "Working with X" says who, and
                     stays the same at every stage; the path below says where
                     things stand, so the two never repeat each other. -->
                  <div class="flex items-center gap-3 rounded-6 bg-surface-gray-1 p-4">
                    <Avatar
                      :image="logoFor(partner.id)"
                      :label="partner.name"
                      size="2xl"
                      shape="square"
                      class="fc-logo-avatar shrink-0"
                    />
                    <p class="min-w-0 flex-1 text-pretty text-xl font-semibold text-ink-gray-8">
                      Working with {{ partner.name }}
                    </p>
                    <!-- The partner profile's Message icon, so the action looks
                         the same wherever it appears. -->
                    <Button variant="ghost" label="Message" @click="messagePartner(partner)">
                      <template #prefix><span class="lucide-message-square size-4" aria-hidden="true" /></template>
                    </Button>
                  </div>

                  <!-- Hired, built, live — and the business's part in it. See
                       `HiredPath`. It replaces the "marked live" banner and the
                       three hosting tasks. -->
                  <HiredPath
                    class="mt-10"
                    :project="project"
                    :partner="partner"
                    :code="partnerCodeFor(project, partner) ?? ''"
                    @setup="setUpHosting"
                    @copy="copyCode({ key: 'custom-fc-code' })"
                    @confirm="confirmLive"
                    @not-yet="notLiveYet"
                  />
                </template>
              </div>
            </template>


          </div>
        </div>
      </ScrollArea>

    </div>

    <template v-if="thread && project && !project.partnerId" #panel>
      <ProjectThreadPanel
        :key="`${thread.partnerId}-${thread.at}`"
        :project="project"
        :partner-id="thread.partnerId"
        :reply="thread.reply"
        :focus="thread.focus"
        @close="thread = null"
        @hire="choose"
        @requirements="briefOpen = true"
        @read-brief="sentBrief = $event"
      />
    </template>

    <PackTermsDialog
      v-model:open="termsOpen"
      :region="region"
      :agreed="termsAgreed"
      @agree="tick('agree-terms')"
    />
    <PackScopeDialog v-model:open="scopeOpen" :packs="packs" />
    <BookSlotDialog
      v-if="partner"
      :open="kickoffOpen"
      :partner="partner"
      :booked="project?.kickoffAt ?? null"
      :title="project?.kickoffAt ? 'Reschedule your kickoff call' : 'Schedule your kickoff call'"
      :description="`${isFrappe(partner) ? 'Frappe’s team' : partner.name} walks through your requirements with you and plans the implementation.`"
      @close="kickoffOpen = false"
      @book="(slot) => store.requestKickoff(project.id, slot.at)"
    />
    <PackWelcomeDialog
      v-model:open="paidOpen"
      :start="welcomeStart"
      :asks-company="!(project?.done ?? []).includes('company')"
      :packs="packs"
      :implementer="partner?.name ?? 'Frappe'"
      @save="saveCompanyAnswers"
      @invoice="downloadInvoice"
    />
    <WriteReviewDialog v-model:open="rating" :project="project" :partner="partner" />
    <NewProjectDialog
      :open="editing"
      :draft="draft ? project : null"
      @close="editing = false"
      @create="saveDraft"
    />
    <!-- Changing the apps after sending: it changes the work, so it's said
         before it goes — every quote so far will read as made before it. -->
    <Dialog
      :model-value="Boolean(appsConfirm)"
      :title="appsCopy.title"
      size="md"
      @update:model-value="!$event && (appsConfirm = null)"
    >
      <template #default>
        <div class="space-y-4">
          <Alert v-if="appsCopy.alert" theme="amber" :title="appsCopy.alert" />
          <p class="text-pretty text-p-base text-ink-gray-7">{{ appsCopy.body }}</p>
        </div>
      </template>
      <template #actions>
        <div class="flex justify-end gap-2">
          <Button label="Cancel" @click="appsConfirm = null" />
          <Button variant="solid" label="Send" @click="confirmApps" />
        </div>
      </template>
    </Dialog>
    <!-- ⚠️ CONFIRMED, because it cannot be undone. -->
    <Dialog
      v-model="deleting"
      title="Delete this project?"
      :message="`${project?.name ?? 'This project'} and its requirements will be deleted. This can't be undone.`"
      size="sm"
      :actions="[
        { label: 'Cancel', onClick: ({ close }) => close() },
        { label: 'Delete', variant: 'solid', theme: 'red', onClick: deleteDraft },
      ]"
    />
    <BriefDetailsDialog
      v-model:open="briefOpen"
      :brief="brief"
      :editable="Boolean(project && !project.partnerId)"
      :lock-note="project?.service === 'custom' && hiredName ? `Hired. Changes go through ${hiredName} now` : hireLock"
      own
      :project-id="project?.id ?? null"
      @saved="onRequirementsSaved"
    />
    <!-- What one sent message carried, from the conversation panel. The
         description is the message itself, so it's left out. Edit edits the
         project's requirements, as from the same message on Messages, and
         closes so the update shows in the thread. -->
    <BriefDetailsDialog
      :open="Boolean(sentBrief)"
      :brief="sentBrief?.brief ?? null"
      :previous="sentBrief?.previous ?? null"
      :omit="['description']"
      :show-project="sentBrief?.brief?.projectId !== project?.id"
      :editable="sent && sentBrief?.brief?.projectId === project?.id"
      :lock-note="project?.service === 'custom' && hiredName ? `Hired. Changes go through ${hiredName} now` : hireLock"
      own
      :project-id="sentBrief?.brief?.projectId ?? project?.id ?? null"
      close-on-save
      @saved="onRequirementsSaved"
      @update:open="!$event && (sentBrief = null)"
    />
    <HirePartnerDialog
      v-model:open="hiring"
      :partner="chosen"
      :bid="chosenBid"
      @hire="hire"
      @why="recordWhy"
    />
    <!-- The partner accepted: the celebration, once. -->
    <HirePartnerDialog
      :open="Boolean(project?.celebrateHire && partner)"
      :partner="partner"
      celebrate
      @update:open="!$event && (project.celebrateHire = false)"
    />
  </ConnectShell>
</template>
