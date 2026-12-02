<template>
  <div class="fixed bottom-4 right-4 z-50">
    <Dropdown :options="options" side="top" align="end">
      <Button
        variant="outline"
        size="sm"
        label="Demo"
        icon-left="lucide-flask-conical"
        class="bg-surface-elevation-1 shadow-md"
      />
    </Dropdown>
  </div>
</template>

<script setup>
// The prototype's own control, not part of the product — same bottom-right
// demo switch as frappe-cloud-v2, so reviewers already know where to look.
//
// ⚠️ It shares that corner with the toasts, which is deliberate. frappe-ui's
// `ToastProvider` hardcodes `position="bottom-right"` and exposes no prop to
// move it, so something has to give, and the answer is that a toast simply
// covers this button for the few seconds it's on screen. The alternatives were
// both worse: offsetting the toast stack upward spent dead space under every
// toast on every screen to accommodate a control that isn't part of the
// product, and moving this to bottom-left broke the convention reviewers
// arrive with.
//
// Covering works because vue-sonner's toaster is `position: fixed` at
// `z-index: 999999999` — orders of magnitude above this `z-50` — so the toast
// paints over the button and its action stays clickable. Nothing here enforces
// that; it's the toaster's own stylesheet. If a toast ever renders BEHIND this
// button, that ordering is what changed.
//
// It lives in App.vue rather than in ConnectShell because the marketing page
// (screen 1) has no app chrome at all, and the switch has to be reachable from
// every screen in the flow.
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Button, Dropdown, toast } from 'frappe-ui'
import { emptyBrief } from '../data/custom'
import { stagesFor } from '../data/project'
import { PARTNERS } from '../data/partners'
import { PARTNERSHIP_STATES } from '../data/partnership'
import { useConnectStore } from '../stores/connect'
import { usePartnerAccountStore } from '../stores/partnerAccount'
import { businessUpdatesRequirements, crmLabel, endHireRequest, hasThread, openHireRequest, receiveHireRequest, hiredElsewhere, isClosed, isCrm, reopenLead, threadFor, useLeads, winLead } from '../composables/useLeads'
import { awaitingRequote } from '../data/messages'

const store = useConnectStore()
const account = usePartnerAccountStore()
const leads = useLeads()
const router = useRouter()
const route = useRoute()

// Picking Business restarts the whole demo rather than just setting a flag:
// state is wiped and you land back on the Frappe website, where the flow
// actually begins. Picking the view you're already in is the natural "start
// over" gesture in a prototype, and there's nothing else for it to do.
//
// `reset()` clears answers, the inferred-region flag and the results filters.
// The quiz's own step counter is local to the landing page, so navigating away
// unmounts it and it comes back at question 1 on its own.
function switchTo(role) {
  store.setRole(role)
  store.reset()
  // The requirements draft too, so the region chips seed again from location.
  store.brief = emptyBrief()
  // The partner side has one screen, and the website is the business's front
  // door, not theirs. On this branch that door is frappe.io/contact.
  router.push(role === 'partner' ? store.partnerHome : '/contact')
}

// ── Where the visitor arrives ───────────────────────────────────────────────
// ⚠️ THIS BRANCH ONLY. Two front doors: from frappe.io a business starts on the
// contact page; straight to Connect it gets the landing. Both restart like
// Business does.
function startFrom(path) {
  store.setRole('business')
  store.reset()
  store.brief = emptyBrief()
  store.setPacks([])
  router.push(path)
}

// Switching account state does NOT reset or navigate, unlike switching role.
// It's a property of the viewer rather than a different demo, so flipping it
// should re-render the screen you're on rather than throw you back to the
// start of the flow — that's the comparison a reviewer wants to make.
// ⚠️ `demoAccount`, not `setAccount`: it also loads the inbox that belongs to
// the persona. `setAccount` alone is what the app calls when someone finishes
// signing up, and a new account must not be handed conversations it never
// started.
function setAccount(account) {
  store.demoAccount(account)
}

const HERO_VARIANTS = [
  { value: 'a', label: 'A · Left' },
  { value: 'b', label: 'B · Centered' },
  { value: 'c', label: 'C · Centered, with app' },
  { value: 'd', label: 'D · Left, three fields' },
  { value: 'e', label: 'E · One search field' },
  { value: 'f', label: 'F · Title and filters' },
]

// Frappe Cloud's convention for a radio-style menu group: check on the active
// option, minus on the rest.
const check = (role) => (store.role === role ? 'lucide-check' : 'lucide-minus')
const checkAccount = (account) => (store.account === account ? 'lucide-check' : 'lucide-minus')
const checkTier = (tier) => (store.partnerTier === tier ? 'lucide-check' : 'lucide-minus')
const checkPartnerRole = (r) => (store.partnerRole === r ? 'lucide-check' : 'lucide-minus')
const checkPartnership = (s) => (store.partnershipState === s ? 'lucide-check' : 'lucide-minus')

// Tier and role each change where a partner lands, so switching either goes
// there — the same arrival a real person of that tier and role would have.
function setPartnerTier(tier) {
  store.setPartnerTier(tier)
  router.push(store.partnerHome)
}
function setPartnerRole(r) {
  store.setPartnerRole(r)
  router.push(store.partnerHome)
}

// ── A Beginner's way to approval ───────────────────────────────────────────
// What other people do between a Beginner's steps: a certificate holder
// confirming by email, Frappe Cloud billing reaching the target, Frappe
// approving. Each shows only when it applies, so the menu walks the demo in
// order. Approval moves the firm to Bronze and up, the next thing a real
// approved partner would see.
const partnershipEvents = computed(() => {
  if (store.role !== 'partner' || store.partnerTier !== 'beginner' || route.name !== 'partnership') return []
  const e = account.edits
  const pending = e.linkedCerts.findIndex((c) => c.status === 'pending')
  const india = (e.firmProfile?.country ?? e.country ?? 'India') === 'India'
  return [
    pending >= 0 && {
      label: `${e.linkedCerts[pending].holder ?? e.linkedCerts[pending].ref} confirms by email`,
      icon: 'lucide-mail-check',
      onClick: () => {
        account.confirmBeginnerCert(pending)
        toast.success('Certificate linked')
      },
    },
    e.fresh && e.frappeCloudTeam && !e.mrrReached && {
      label: `Frappe Cloud MRR reaches ${india ? '₹10,000' : '$100'}`,
      icon: 'lucide-trending-up',
      onClick: () => account.reachBeginnerMrr(),
    },
    e.review?.status === 'rejected' &&
      e.review.flags?.['step-profile']?.fields?.incorporation_certificate && {
        label: 'Upload the corrected certificate',
        icon: 'lucide-file-up',
        onClick: () => {
          account.uploadCorrectedCertificate()
          toast.success('Certificate of incorporation replaced')
        },
      },
    e.submitted && {
      label: 'Frappe rejects the application',
      icon: 'lucide-circle-x',
      onClick: () =>
        account.rejectApplication({
          'step-profile': {
            comment: `The certificate of incorporation is for a different company name. Upload the one for ${account.firmName ?? 'your company'}, or update the legal company name to match it.`,
            // The certificate first: the dialog opens on the first one's page.
            fields: {
              incorporation_certificate: 'This certificate is for a different company name.',
              company_name: 'Doesn’t match your certificate of incorporation.',
            },
          },
        }),
    },
    e.submitted && {
      label: 'Frappe approves the partnership',
      icon: 'lucide-badge-check',
      // As press: the checklist says so and its button becomes "Become an
      // active partner"; the owner moves on to the Bronze view from there.
      onClick: () => account.approveApplication(),
    },
    {
      label: 'Start with no steps done',
      icon: 'lucide-rotate-ccw',
      onClick: () => account.resetBeginnerChecklist(),
    },
  ].filter(Boolean)
})

// ── The stage picker ───────────────────────────────────────────────────────
// ⚠️ Only on a project's own page, and that is the whole design of it. A stage
// belongs to ONE project, so a picker offered from anywhere else would have to
// guess which project it meant — and with four seeded, the guess would be wrong
// three times in four.
//
// It exists because a tracker's states are its content: four of a pack's five
// stages are unreachable in a demo without ticking through twenty tasks, and a
// reviewer has to be able to look at the last one. `store.setStage` deliberately
// leaves `done` alone, so stepping back and forward returns the same project.
//
// The OTHER way stages move is the project page's own "Everything on my side is
// done", which is the product's real gesture. The two write the same field.
const project = computed(() =>
  route.name === 'project' ? store.projectBy(route.params.id) : null,
)
const stages = computed(() => (project.value ? stagesFor(project.value.service) : []))

// ⚠️ TIME, AS A MENU ITEM. Quotes take days and a prototype has neither days
// nor a server, so the only honest way to show a brief being answered is to let
// the reviewer ask for it. The real send deliberately leaves the project with
// no replies — see `broadcastBrief` — because a project that opens reading
// "5 of 8 replied" one second after Send lies about the thing the whole flow is
// built around.
//
// Offered only where it means something: a custom project whose brief has gone
// out and whose replies have not come back.
// Any firm sent the requirements that hasn't had its turn to reply — sends go
// one at a time now, so this can come true again after the first replies.
const awaitingReplies = computed(() =>
  (project.value?.broadcast?.partnerIds ?? []).some((id) => !(project.value.replied ?? []).includes(id)),
)
// After the business edits sent requirements: the partners who quoted answer,
// one confirming and the next sending a new quote. See docs/edit-requirements.md.
const awaitingUpdateReplies = computed(
  () => Boolean(project.value) && store.requirementsRecipients(project.value.id).some((t) => awaitingRequote(t.messages)),
)
// ⚠️ LEAD TO CUSTOMER, as menu items. Both happen outside the partner's
// screens: the business hires in Connect, and a CRM lead moves in the CRM. So
// the product has no button for them, and the demo plays the other side. Only
// on the lead or customer they belong to. See "Lead to customer" in the plan.
const lead = computed(() => (route.name === 'lead' ? leads.value.find((l) => l.id === route.params.id) : null))
const leadEvents = computed(() => {
  const l = lead.value
  if (!l) return []
  if (isCrm(l))
    return l.stage === 'Won'
      ? [{ label: `Reopened in ${crmLabel(account)}`, icon: 'lucide-rotate-ccw', onClick: () => reopenLead(l, 'Negotiation', account) }]
      : [{ label: `Won in ${crmLabel(account)}`, icon: 'lucide-trophy', onClick: () => winLead(l, account) }]
  // Added here: the partner sets every stage, so the business plays no part.
  if (!hasThread(l)) return []
  // A business can only hire you once it's shortlisted you, which is when its
  // name reaches you. It can hire someone else at any point.
  if (isClosed(l)) return []
  // The business's hire is a request the partner answers on the lead.
  if (openHireRequest(l))
    return [
      { label: 'Business cancels the hire request', icon: 'lucide-x', onClick: () => endHireRequest(l, 'cancelled') },
      { label: 'Hire request expires', icon: 'lucide-clock', onClick: () => endHireRequest(l, 'expired') },
    ]
  return [
    l.company && { label: 'Business sends a hire request', icon: 'lucide-handshake', onClick: () => receiveHireRequest(l) },
    { label: 'Business hires another partner', icon: 'lucide-user-x', onClick: () => hiredElsewhere(l, account) },
    l.brief && { label: 'Business updates the requirements', icon: 'lucide-file-pen', onClick: () => businessUpdatesRequirements(l) },
  ].filter(Boolean)
})
const hireFirmName = computed(() => PARTNERS.find((p) => p.id === project.value?.hire?.partnerId)?.name ?? 'The partner')
// The partner's side of finishing: they move the customer to Live in their
// own Customers page, which reaches the business as a confirm notice. The two
// sides are separate demos, so the menu plays the partner here.
const liveMarkable = computed(
  () =>
    store.role === 'business' &&
    project.value?.service === 'custom' &&
    Boolean(project.value.partnerId) &&
    !project.value.completedAt &&
    !project.value.liveAt,
)
const customer = computed(() => (route.name === 'customer' ? account.customers.find((c) => c.id === route.params.id) : null))
function customerWrites() {
  const t = threadFor(customer.value, leads.value, account)
  const m = { id: `m-${Date.now()}`, from: 'them', kind: 'text', at: Date.now(), body: '<p>Quick one: can we move Monday’s session to 11?</p>' }
  if (t.lead) t.lead.messages.push(m)
  else account.postToCustomer(customer.value.id, m)
}

const checkStage = (key) => (project.value?.stage === key ? 'lucide-check' : 'lucide-minus')

const options = computed(() => [
  {
    group: 'View as',
    options: [
      {
        label: 'Business',
        icon: check('business'),
        onClick: () => switchTo('business'),
      },
      {
        label: 'Partner',
        icon: check('partner'),
        onClick: () => switchTo('partner'),
      },
    ],
  },
  ...(store.role === 'business'
    ? [
        {
          group: 'Start from',
          options: [
            {
              label: 'frappe.io',
              icon: 'lucide-globe',
              onClick: () => startFrom('/contact'),
            },
          ],
        },
      ]
    : []),
  // The second axis, and only meaningful on the business side — a partner
  // looking at their own PRM is never "signed out".
  //
  // The states exist so the switcher names them and so `store.signedIn` /
  // `store.hasProject` have somewhere to read from.
  ...(store.role === 'business'
    ? [
        {
          group: 'Business viewer',
          options: [
            {
              label: 'No account',
              icon: checkAccount('visitor'),
              onClick: () => setAccount('visitor'),
            },
            {
              // The messages screen's other viewer: signed in, no booking, and
              // four conversations open with two of them gone quiet. It is the
              // only way to see the active/inactive filter do anything, because
              // a booking gives you exactly one thread.
              label: 'Exploring partners',
              icon: checkAccount('exploring'),
              onClick: () => setAccount('exploring'),
            },
            {
              label: 'Ongoing project',
              // Seeded with four projects covering every state the tracker
              // renders. See `demoProjects`.
              icon: checkAccount('client'),
              onClick: () => setAccount('client'),
            },
          ],
        },
      ]
    : []),
  // ⚠️ TEMPORARY (2026-12-01): the header design review's six headers, on the
  // signed-out partners page only. Picking one opens the landing, where the
  // hero is.
  ...(store.role === 'business' && !store.signedIn && ['results', 'partner-search'].includes(route.name)
    ? [
        {
          group: 'Partners header',
          options: HERO_VARIANTS.map((v) => ({
            label: v.label,
            icon: store.heroVariant === v.value ? 'lucide-check' : 'lucide-minus',
            onClick: () => {
              store.heroVariant = v.value
              router.push('/connect/partners')
            },
          })),
        },
      ]
    : []),
  // The partner side's axes. Tier is the two versions of the product a partner
  // sees; Silver and Gold differ from Bronze only in numbers. See
  // `data/partnership.js`.
  ...(store.role === 'partner'
    ? [
        {
          group: 'Partner tier',
          options: [
            { label: 'Beginner', icon: checkTier('beginner'), onClick: () => setPartnerTier('beginner') },
            { label: 'Bronze and up', icon: checkTier('bronze-up'), onClick: () => setPartnerTier('bronze-up') },
          ],
        },
        {
          group: 'Partner role',
          options: [
            { label: 'Owner', icon: checkPartnerRole('owner'), onClick: () => setPartnerRole('owner') },
            { label: 'Sales', icon: checkPartnerRole('sales'), onClick: () => setPartnerRole('sales') },
            { label: 'Finance', icon: checkPartnerRole('finance'), onClick: () => setPartnerRole('finance') },
            { label: 'Member', icon: checkPartnerRole('member'), onClick: () => setPartnerRole('member') },
          ],
        },
      ]
    : []),
  // A tracker's states are its content, as with the project stage below: on
  // Partnership only, and only from Bronze up, where there is a tier to keep
  // and one to reach.
  ...(store.role === 'partner' && store.partnerTier !== 'beginner' && route.name === 'partnership'
    ? [
        {
          group: 'Partnership',
          options: PARTNERSHIP_STATES.map((s) => ({
            label: s.label,
            icon: checkPartnership(s.key),
            onClick: () => store.setPartnershipState(s.key),
          })),
        },
      ]
    : []),
  ...(partnershipEvents.value.length ? [{ group: 'This partnership', options: partnershipEvents.value }] : []),
  ...(leadEvents.value.length ? [{ group: 'This lead', options: leadEvents.value }] : []),
  // Project page designs, compared side by side, on any custom project.
  // Listed best first; the numbers stay as reviewers have used them.
  ...(project.value?.service === 'custom'
    ? [
        {
          group: 'Project page',
          options: [
            { label: 'Option 5: List in a box', icon: store.quoteLayout === 'box' ? 'lucide-check' : 'lucide-minus', onClick: () => store.setQuoteLayout('box') },
            { label: 'Option 2: List', icon: store.quoteLayout === 'row' ? 'lucide-check' : 'lucide-minus', onClick: () => store.setQuoteLayout('row') },
            { label: 'Option 4: Cards lite', icon: store.quoteLayout === 'lite' ? 'lucide-check' : 'lucide-minus', onClick: () => store.setQuoteLayout('lite') },
            { label: 'Option 1: Cards', icon: store.quoteLayout === 'soft' ? 'lucide-check' : 'lucide-minus', onClick: () => store.setQuoteLayout('soft') },
            { label: 'Option 3: Old design', icon: store.quoteLayout === 'old' ? 'lucide-check' : 'lucide-minus', onClick: () => store.setQuoteLayout('old') },
          ],
        },
      ]
    : []),
  // The partner's answer to a hire request, played from the business side.
  ...(project.value?.hire
    ? [
        {
          group: 'This hire request',
          options: [
            { label: `${hireFirmName.value} accepts`, icon: 'lucide-handshake', onClick: () => store.answerHireRequest(project.value.id, true) },
            { label: `${hireFirmName.value} declines`, icon: 'lucide-x', onClick: () => store.answerHireRequest(project.value.id, false, 'At capacity until January') },
            { label: 'Request expires', icon: 'lucide-clock', onClick: () => store.expireHireRequest(project.value.id) },
          ],
        },
      ]
    : []),
  ...(liveMarkable.value
    ? [
        {
          group: 'This project',
          options: [
            {
              label: 'Partner marks it live',
              icon: 'lucide-circle-check',
              onClick: () => store.markProjectLive(project.value.id),
            },
          ],
        },
      ]
    : []),
  ...(customer.value && threadFor(customer.value, leads.value, account)
    ? [{ group: 'This customer', options: [{ label: 'Customer sends a message', icon: 'lucide-message-square', onClick: customerWrites }] }]
    : []),
  ...(awaitingReplies.value || awaitingUpdateReplies.value
    ? [
        {
          group: 'Time',
          options: [
            awaitingReplies.value && {
              label: 'Partners reply',
              icon: 'lucide-clock',
              onClick: () => store.simulateReplies(project.value.id),
            },
            awaitingUpdateReplies.value && {
              label: 'Partners answer the update',
              icon: 'lucide-clock',
              onClick: () => store.simulateUpdateReplies(project.value.id),
            },
          ].filter(Boolean),
        },
      ]
    : []),
  // Absent on every other screen, and on a project with no service — there is
  // no spine to step through until one is chosen.
  ...(stages.value.length
    ? [
        {
          group: 'Project stage',
          options: stages.value.map((stage) => ({
            label: stage.label,
            icon: checkStage(stage.key),
            onClick: () => store.setStage(project.value.id, stage.key),
          })),
        },
      ]
    : []),
])
</script>
