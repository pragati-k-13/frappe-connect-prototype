<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Badge, Button, Dropdown, ScrollArea, TabList, TabTrigger, Tabs, Tooltip, toast } from 'frappe-ui'
import StageDot from './StageDot.vue'
import PartnerCard from './PartnerCard.vue'
import { List } from 'frappe-ui/list'
import EmptyState from './EmptyState.vue'
import SendRequirementsDialog from './SendRequirementsDialog.vue'
import NotInterestedDialog from './NotInterestedDialog.vue'
import { PARTNERS } from '../data/partners'
import { quoteStanding } from '../data/messages'
import { MISS_LABEL, briefErrors, fitRank, recommendedPartners } from '../data/custom'
import { HIRE_REQUEST_DAYS, useConnectStore } from '../stores/connect'
import { askCancelHire } from '../lib/cancelHire'
import { INTEREST_STEP } from '../data/features'

// The replies to a broadcast, and the whole of choosing a partner.
//
// ⚠️ ONE LIST FROM THE START. Before anything is sent it lists the recommended
// partners, each with its own Send; sending changes a card's status, not the
// list. It used to be a separate list ("N matching partners") with one Share
// button to all of them, which changed shape on sharing and, when nobody
// matched, left the project on an empty state with nothing to do.
//
// ⚠️ THIS IS WHERE BIDS ARE COMPARED, AND MESSAGES IS WHERE THEY ARRIVE. A
// quote lands in the partner's own thread; the numbers are pulled together
// here, against the project they were quoted for.
//
// ⚠️ TABS BY STATUS, NOT BY PREFERENCE. An earlier version had two tabs,
// Interested and Others, which split the quotes themselves: most sat behind
// the second, and Hire existed only on the first. Now every quote is in one
// tab, Quotes, and every quote can be hired; the other tabs hold firms you
// can't decide on yet (waiting, declined, suggested) or have set aside.
//
// ⚠️ "SHARE DETAILS", NOT "INTERESTED". The gesture posts the company's name
// and contact details into the partner's thread (`setBidState`). A word for a
// preference hid that; the label now says what it does, and the row says
// "Details shared" once done. The stored state is still `'shortlisted'`.
//
// ⚠️ CARDS, NOT A TABLE — see `PartnerCard`. Each quote is the partner, its
// note, the price right-aligned with when it was quoted, and Hire, Message and
// Not interested stacked behind a rule. Hide and Share details left the quote
// cards with the More menu; Not interested is the way to set a quote aside.
//
// ⚠️ NOT INTERESTED HAS A VIEW OF ITS OWN, so a firm you passed on is still
// findable. There's no Restore there: the firm was told, and the way back is a
// message.
const props = defineProps({
  project: { type: Object, required: true },
  // The partner whose conversation is open in the page's panel.
  activeId: { type: String, default: null },
})

// `message`: open a partner's conversation in the page's panel, `{ partnerId,
// reply }` — `reply` when it came from the quote's note, to answer it.
const emit = defineEmits(['choose', 'message'])

const store = useConnectStore()

// Demo option 2 renders the partners as a frappe-ui List (Gameplan's People
// list) instead of a stack of cards. Columns: logo, partner, quote, actions;
// on a phone the quote moves under the name and the actions get their own
// line under the firm.
const asList = computed(() => ['row', 'box'].includes(store.quoteLayout))
// Demo option 5: option 2's list in a box, built from two parts so the tabs
// can stay sticky: the tab bar is the box's lid (top border and corners), the
// rows its body (sides, bottom and corners, clipped with overflow-clip).
const boxed = computed(() => store.quoteLayout === 'box')
const LIST_COLUMNS = {
  base: ['2.5rem', 'minmax(0,1fr)'],
  // The partner column stops at 16rem, so the quote sits near the name and
  // the free space goes before the actions.
  sm: ['2.5rem', 'minmax(8rem,16rem)', '9rem', 'minmax(10rem,1fr)'],
}
const wrapIs = computed(() => (asList.value ? List : 'div'))
const wrap = computed(() =>
  asList.value
    ? {
        columns: LIST_COLUMNS,
        // In the box, List's own row style: rows 8px inside it, rules from
        // the name in, a rounded fill. Unboxed, rules run the column's width.
        divider: boxed.value ? 'inset' : 'full',
        class: boxed.value ? 'list-gap-3' : 'fc-quote-list list-gap-3',
        style: { '--list-row-padding-x': boxed.value ? '0.5rem' : '0.75rem' },
      }
    : { class: 'space-y-4' },
)

const partnerOf = (id) => PARTNERS.find((p) => p.id === id) ?? null

// When this firm's first quote landed in its thread.
const arrivedAt = (partnerId) =>
  store.threads.find((t) => t.partnerId === partnerId)?.messages.find((m) => m.kind === 'bid')?.at ?? Infinity

// Whether a quote came before the requirements changed and its partner hasn't
// confirmed or replaced it yet. See docs/edit-requirements.md.
const isStale = (partnerId) => {
  const msgs = store.threads.find((t) => t.partnerId === partnerId)?.messages ?? []
  const i = msgs.findLastIndex((m) => m.kind === 'bid')
  return i >= 0 && quoteStanding(msgs, i) === 'stale'
}

// ⚠️ SORTED FROM ONE MENU: partner, quote, timeline or arrival. Whatever the
// sort, the quote you sent a hire request to stays first: with no alert above
// the list, its card is where the request shows.
//
// ⚠️ WITH NO SORT CHOSEN, THE ORDER QUOTES ARRIVED — NOT TIER. People pick
// from the top rows, so a tier-first order handed most broadcasts to the same
// few Gold firms on position alone, and their wins kept them on top. Arrival
// order is neutral, rewards replying promptly, and stays put between visits.
// The tier badge on the card still lets a business choose for tier. A re-quote
// keeps the card where its first quote put it.
//
// ⚠️ FIRMS YOU SHARED DETAILS WITH COME FIRST in that default order — they are
// the ones you are taking forward. A chosen sort is a request for that order
// and only that, so it doesn't group them.
const sort = ref({ key: null, dir: 'asc' })

// ⚠️ BEST FIT BY DEFAULT, and the controls are there from the start. The
// list now opens before anything is sent, when "Arrived first" orders
// nothing. Best fit is the recommendation's own order; among quotes that fit
// equally it falls back to arrival, so the neutral order the comment above
// argues for still decides between them.
const SORTS = [
  { key: null, label: 'Best fit' },
  { key: 'arrived', label: 'Arrived first' },
  { key: 'quote', label: 'Lowest quote', desc: 'Highest quote' },
  { key: 'timeline', label: 'Shortest timeline', desc: 'Longest timeline' },
  { key: 'partner', label: 'Partner A–Z', desc: 'Partner Z–A' },
]
const sortLabel = computed(() => {
  const s = SORTS.find((o) => o.key === sort.value.key)
  return sort.value.dir === 'desc' && s.desc ? s.desc : s.label
})
const sortOptions = computed(() =>
  SORTS.map((o) => ({
    label: o.label,
    selected: sort.value.key === o.key,
    onClick: () => (sort.value = { key: o.key, dir: 'asc' }),
  })),
)
const COMPARE = {
  arrived: (a, b) => a.arrivedAt - b.arrivedAt,
  partner: (a, b) => a.partner.name.localeCompare(b.partner.name),
  quote: (a, b) => a.amount - b.amount,
  timeline: (a, b) => a.weeks - b.weeks || a.amount - b.amount,
}
const rank = computed(() => fitRank(answers.value, brief.value))
const byFit = (a, b) => (rank.value.get(a.partnerId) ?? 999) - (rank.value.get(b.partnerId) ?? 999)
// Rows without a quote follow Partner A–Z when it's chosen, and fit otherwise:
// a price or timeline order has nothing to order them by.
const orderUnquoted = (a, b) =>
  sort.value.key === 'partner' ? (sort.value.dir === 'asc' ? 1 : -1) * COMPARE.partner(a, b) : byFit(a, b)
const pinned = (r) => (props.project.hire?.partnerId === r.partnerId ? 0 : 1)
const rows = computed(() => {
  const { key, dir } = sort.value
  const sign = dir === 'asc' ? 1 : -1
  const shared = (r) => (r.state === 'shortlisted' ? 0 : 1)
  const byDefault = (a, b) => shared(a) - shared(b) || byFit(a, b) || a.arrivedAt - b.arrivedAt
  return (props.project.bids ?? [])
    .map((bid) => ({
      ...bid,
      partner: partnerOf(bid.partnerId),
      stale: isStale(bid.partnerId),
      arrivedAt: arrivedAt(bid.partnerId),
    }))
    .filter((r) => r.partner)
    .sort((a, b) => pinned(a) - pinned(b) || (key ? sign * COMPARE[key](a, b) : byDefault(a, b)))
})

// ⚠️ EVERYONE IT WENT TO STAYS IN THE LIST. The firms that haven't quoted
// are rows too — "Waiting", or "Declined" once their thread says so — after
// the quotes, which are what need a decision. Before, a broadcast with no
// quotes yet was an empty state, and the six firms it went to vanished the
// moment Share was pressed.
const declined = (partnerId) => {
  const msgs = store.threads.find((t) => t.partnerId === partnerId)?.messages ?? []
  const i = msgs.findLastIndex((m) => m.kind === 'decline')
  return i >= 0 && !msgs.slice(i).some((m) => m.kind === 'bid')
}
const sending = computed(() => props.project.sending ?? [])
const written = computed(() => [...(props.project.broadcast?.partnerIds ?? []), ...sending.value])
const others = computed(() => {
  const quoted = new Set((props.project.bids ?? []).map((b) => b.partnerId))
  return written.value
    .filter((id) => !quoted.has(id))
    .map((id) => ({
      partnerId: id,
      partner: partnerOf(id),
      status: sending.value.includes(id)
        ? 'sending'
        : (props.project.passed ?? []).includes(id)
          ? 'passed'
          : declined(id)
            ? 'declined'
            : 'waiting',
    }))
    .filter((r) => r.partner)
    .sort((a, b) => (a.status === 'declined') - (b.status === 'declined') || orderUnquoted(a, b))
})

// ── Not sent yet ────────────────────────────────────────────────────────────
// The project's recommended partners nobody has written to, last in the table:
// the firms you're waiting on stay on top. Ranked, never empty — a partner that
// misses one of your answers says which on its row. See `recommendedPartners`.
const brief = computed(() => store.briefOf(props.project.id))
const answers = computed(() => props.project.answers ?? store.company)
const hiddenIds = computed(() => props.project.hidden ?? [])
// Every suggestion, hidden ones included; the views split them. A hidden firm
// makes room for the next-closest one when the exact matches run short.
const suggestions = computed(() => {
  if (props.project.partnerId) return []
  const taken = new Set([...written.value, ...(props.project.bids ?? []).map((b) => b.partnerId)])
  const hidden = new Set(hiddenIds.value)
  const shown = recommendedPartners(answers.value, brief.value, 6 + hidden.size)
  const ids = new Set(shown.map((s) => s.partner.id))
  // A hidden firm that would no longer be suggested still has to be findable.
  const extra = hiddenIds.value.filter((id) => !ids.has(id)).map((id) => ({ partner: partnerOf(id), misses: [] }))
  return [...shown, ...extra]
    .filter(({ partner }) => partner && !taken.has(partner.id))
    .map(({ partner, misses }) => ({
      partnerId: partner.id,
      partner,
      note: misses.map((m) => MISS_LABEL[m]).join(' · '),
      hidden: hidden.has(partner.id),
    }))
    .sort(orderUnquoted)
})
const recommended = computed(() => suggestions.value.filter((r) => !r.hidden))
const hiddenRows = computed(() => suggestions.value.filter((r) => r.hidden))

const unhide = (row) => {
  store.setHidden(props.project.id, row.partnerId, false)
  toast.success(`${row.partner.name} restored`)
}
const hide = (row) => {
  store.setHidden(props.project.id, row.partnerId, true)
  toast(`${row.partner.name} hidden`, {
    id: `hide-${row.partnerId}`,
    action: { label: 'Undo', onClick: () => store.setHidden(props.project.id, row.partnerId, false) },
  })
}
// ⚠️ A MISS EVERY ROW SHARES IS NOT SAID AT ALL: on six rows it stopped
// telling them apart, and the line above the table that replaced it was cut
// (2026-11-30). A note shows only where it sets one firm apart. Decided once,
// when the page opens with nothing sent, so notes don't appear on the cards
// still left as firms are contacted.
const sharedNote = (() => {
  if (written.value.length || rows.value.length) return ''
  const notes = new Set(recommended.value.map((r) => r.note))
  const [only] = notes
  return notes.size === 1 && only ? only : ''
})()

// The dialog that asks for a missing budget or description before the draft.
const asking = ref(null)
// Kept after `asking` clears, so the title doesn't empty while the dialog fades.
const askingName = ref('')
// Opens the draft in the conversation panel, where the requirements go out.
// A missing budget or description is asked for first, then the draft opens.
const compose = (row) => {
  if (Object.keys(briefErrors(brief.value)).length) {
    asking.value = row
    askingName.value = row.partner.name
    return
  }
  emit('message', { partnerId: row.partnerId })
}


// Which of these rows each view shows: a firm marked Not interested before it
// quoted sits in that view with the quotes marked the same way.
const OTHERS_IN = {
  quoted: () => false,
  waiting: (r) => r.status === 'waiting' || r.status === 'sending',
  notSent: () => false,
}

// The lead list's status style: a dot and a word. Waiting is still open, so it
// takes the open-lead blue; a decline takes Lost's red.
const STATUS = {
  sending: { label: 'Sending…', dot: 'bg-surface-gray-5' },
  waiting: { label: 'Awaiting quote', dot: 'bg-surface-blue-7' },
  declined: { label: 'Declined', dot: 'bg-surface-red-6' },
  passed: { label: 'Not interested', dot: 'bg-surface-gray-5' },
}

// ⚠️ TWO WAYS TO SET A FIRM ASIDE. Hide is private and instant, with Undo,
// for "no" or "later". Not interested… tells the firm, so it opens a dialog
// with the words first — see `NotInterestedDialog`. There's no Restore after
// it: the firm has been told, and the way back is a message.
const declining = ref(null)
const decliningName = ref('')
const passOn = (row) => {
  declining.value = row
  decliningName.value = row.partner.name
}
const sendNotInterested = (payload) => {
  const row = declining.value
  if (!row) return
  store.sendNotInterested(props.project.id, row.partnerId, payload)
  toast.success(`Sent to ${row.partner.name}`)
  declining.value = null
}

// ⚠️ VIEWS BY STATUS, the words the Quote column already uses. "Details
// shared" was a view when sharing was a separate step; every Send shares them
// now, so it no longer splits the list.
const VIEWS = {
  quoted: { match: (r) => r.state !== 'not-interested' && !r.hireDeclined },
  waiting: { match: () => false },
  notSent: { match: () => false },
}
const RECOMMENDED_IN = { notSent: true }
const view = ref('quoted')

// ⚠️ AN EMPTY STATE FILLS THE SCREEN, short of the bottom edge: it grows by
// whatever room the page leaves below it, so the page's own bottom padding
// stays as the gap. Measured from the scroll area, on open, on a tab or
// window change; a page taller than the screen leaves it at its own height.
const emptyEl = ref(null)
const emptyH = ref(null)
const fitEmpty = async () => {
  emptyH.value = null
  await nextTick()
  const el = emptyEl.value?.$el
  const vp = el?.closest('[data-slot="scroll-area-viewport"]')
  if (!el || !vp) return
  // The viewport's own scrollHeight never drops below its height, so the
  // room left is read off the content inside it.
  const content = Math.max(...[...vp.children].map((c) => c.offsetHeight))
  const slack = vp.clientHeight - content
  if (slack > 0) emptyH.value = `${el.offsetHeight + slack}px`
}
onMounted(() => {
  fitEmpty()
  window.addEventListener('resize', fitEmpty)
})
onBeforeUnmount(() => window.removeEventListener('resize', fitEmpty))
// Hidden rows leave every view but Hidden, whatever their status. Hidden
// shows them all, quotes and firms you're waiting on as well as suggestions.
const isHidden = (id) => hiddenIds.value.includes(id)
// ⚠️ CLOSED IS THREE NOES IN ONE TAB: the firm declined, you said not
// interested, or you hid it. Each card still says which. Three tabs for them
// pushed the bar past the column as soon as a suggestion appeared.
const isClosedQuote = (r) => isHidden(r.partnerId) || r.state === 'not-interested' || Boolean(r.hireDeclined)
const isClosedOther = (r) => isHidden(r.partnerId) || r.status === 'declined' || r.status === 'passed'
const rowsIn = (key) =>
  key === 'closed'
    ? rows.value.filter(isClosedQuote)
    : rows.value.filter((r) => !isHidden(r.partnerId) && VIEWS[key].match(r))
const othersIn = (key) =>
  key === 'closed'
    ? others.value.filter(isClosedOther)
    : others.value.filter((r) => !isHidden(r.partnerId) && OTHERS_IN[key](r))
const count = (key) =>
  rowsIn(key).length +
  othersIn(key).length +
  (RECOMMENDED_IN[key] ? recommended.value.length : 0) +
  (key === 'closed' ? hiddenRows.value.length : 0)
const visible = computed(() => rowsIn(view.value))
const visibleOthers = computed(() => othersIn(view.value))
// The rows after the quotes, in three runs — see the template.
const tail = computed(() => [
  { key: 'open', rows: visibleOthers.value.filter((r) => r.status !== 'declined') },
  { key: 'suggested', rows: visibleRecommended.value },
  { key: 'declined', rows: visibleOthers.value.filter((r) => r.status === 'declined') },
])
const visibleRecommended = computed(() =>
  RECOMMENDED_IN[view.value]
    ? recommended.value
    : view.value === 'closed'
      ? hiddenRows.value
      : [],
)
// Re-fit when what shows changes: a tab, or the last row leaving.
watch(
  () => [view.value, visible.value.length, visibleOthers.value.length, visibleRecommended.value.length],
  fitEmpty,
  { flush: 'post' },
)

// "Details shared" under a name only when it tells rows apart: a broadcast
// sends the requirements alone, so some quotes there have the company and
// some don't. Sent from the table, every row has it.
const shareVaries = computed(() => INTEREST_STEP && rows.value.some((r) => r.state === 'pending'))

// The tabs, in order. Quotes and Waiting always; the rest when they hold
// someone, so the bar doesn't carry empty tabs.
const TAB_LABEL = {
  quoted: 'Quotes',
  waiting: 'Waiting',
  notSent: 'Suggested',
  closed: 'Closed',
}
const ALWAYS = ['quoted', 'waiting']
// Each tab's dot: the colour its cards' status already uses, so tab and card
// say the same thing. Suggested takes the hollow ring (not started); Closed
// the gray of a no.
const TAB_DOT = {
  quoted: 'bg-surface-green-7',
  waiting: STATUS.waiting.dot,
  closed: STATUS.passed.dot,
}
const tabs = computed(() =>
  Object.keys(TAB_LABEL)
    .filter((k) => ALWAYS.includes(k) || count(k) > 0)
    .map((k) => ({ key: k, label: TAB_LABEL[k], count: count(k) })),
)
// ⚠️ OPEN ON THE FIRST VIEW WITH SOMEONE IN IT — Quotes once a quote lands,
// Waiting right after sending, Suggested before anything is sent — never on
// an empty Quotes tab. If the open tab empties and goes (the last hidden firm
// restored), fall back the same way.
const firstFull = () => ['quoted', 'waiting', 'notSent'].find((k) => count(k) > 0) ?? 'quoted'
// ⚠️ THE OPEN TAB IS IN THE URL (`?tab=waiting`), so going to Messages and
// back lands on the tab you left, not on Quotes.
const route = useRoute()
const router = useRouter()
// Links from before Closed existed name its three parts; they open Closed.
const OLD_TAB = { declined: 'closed', passed: 'closed', hidden: 'closed' }
const fromUrl = OLD_TAB[route.query.tab] ?? route.query.tab
view.value = fromUrl && tabs.value.some((t) => t.key === fromUrl) ? fromUrl : firstFull()
if (route.query.tab && route.query.tab !== view.value) router.replace({ query: { ...route.query, tab: view.value } })
watch(view, (tab) => {
  if (route.query.tab !== tab) router.replace({ query: { ...route.query, tab } })
})
watch(tabs, (t) => {
  if (!t.some((x) => x.key === view.value)) view.value = firstFull()
})

// How many firms were written to — the empty state's one line.
const sent = computed(() => props.project.broadcast?.partnerIds?.length ?? 0)



// Each card's actions as data — see `PartnerCard`.
// Opens the conversation beside the list, not on Messages, so the quotes stay
// where they were. `onReply` is the note's: the same panel, at the quote.
const messageAction = (row) => ({
  kind: 'secondary',
  label: 'Message',
  icon: 'lucide-message-square',
  onClick: () => emit('message', { partnerId: row.partnerId }),
  onReply: () => emit('message', { partnerId: row.partnerId, reply: true }),
})
// ⚠️ ONE HIRE REQUEST AT A TIME (as on staging): while one is out, no quote
// shows Hire, and the requested one has Cancel request in place of Not
// interested.
const requested = (row) => props.project.hire?.partnerId === row.partnerId
const hireDaysLeft = computed(() => {
  const at = props.project.hire?.at
  return at ? Math.max(1, Math.ceil(HIRE_REQUEST_DAYS - (Date.now() - at) / 864e5)) : 0
})
// ⚠️ CANCEL REQUEST WHERE NOT INTERESTED GOES: it's this card's "no", so it
// takes the left of the foot, the ghost button with an icon, and asks first.
const cancelAction = (row) => ({
  kind: 'dismiss',
  label: 'Cancel request',
  icon: 'lucide-x',
  onClick: () => askCancelHire(store, props.project.id, row.partner.name),
})
const quoteActions = (row) =>
  [
    isHidden(row.partnerId)
      ? { kind: 'primary', label: 'Restore', onClick: () => unhide(row) }
      : row.state !== 'not-interested' && !props.project.hire && { kind: 'primary', label: 'Hire', hire: true, onClick: () => emit('choose', row.partner) },
    messageAction(row),
    requested(row) && cancelAction(row),
    !isHidden(row.partnerId) &&
      !requested(row) &&
      row.state !== 'not-interested' && { kind: 'dismiss', label: 'Not interested', icon: 'lucide-thumbs-down', onClick: () => passOn(row) },
  ].filter(Boolean)
const otherActions = (row) =>
  [
    isHidden(row.partnerId) && { kind: 'primary', label: 'Restore', onClick: () => unhide(row) },
    messageAction(row),
    row.status === 'waiting' &&
      !isHidden(row.partnerId) && { kind: 'dismiss', label: 'Not interested', icon: 'lucide-thumbs-down', onClick: () => passOn(row) },
  ].filter(Boolean)
const suggestedActions = (row) =>
  row.hidden
    ? [{ kind: 'primary', label: 'Restore', onClick: () => unhide(row) }]
    : [
        // Opens the draft in the conversation panel, so you see what goes and
        // can add a note. Missing budget or description still asks first.
        // "Contact", not "Send requirements": nothing goes until you send from
        // the panel, and the requirements there can be removed.
        { kind: 'primary', label: 'Contact', onClick: () => compose(row) },
        { kind: 'dismiss', label: 'Hide', icon: 'lucide-eye-off', onClick: () => hide(row) },
      ]

// ── Closed ──────────────────────────────────────────────────────────────────
// ⚠️ THE SAME CARD AS WAITING (changed 2026-11-29; it was a compact list, which
// read as a different page from the two tabs beside it). The reason sits
// where Waiting says "Awaiting quote", with the price under it for a quote
// you passed on. Restore goes bottom-left, where Not interested was, so the
// undo is in the spot of the action it undoes. A decline was the partner's
// decision, so it has no Restore.
const closedRows = computed(() => {
  if (view.value !== 'closed') return []
  const quotes = visible.value.map((r) => ({
    partnerId: r.partnerId,
    partner: r.partner,
    kind: isHidden(r.partnerId) ? 'hidden' : r.hireDeclined ? 'hire-declined' : 'passed',
    reason: r.hireDeclined?.reason ?? '',
    declinedOn: r.hireDeclined ? new Date(r.hireDeclined.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '',
    lineId: r.hireDeclined?.lineId ?? null,
    price: r.price,
    back: 'Quotes',
  }))
  const others = visibleOthers.value.map((r) => ({
    partnerId: r.partnerId,
    partner: r.partner,
    kind: isHidden(r.partnerId) ? 'hidden' : r.status,
    back: 'Waiting',
  }))
  const suggested = visibleRecommended.value.map((r) => ({ partnerId: r.partnerId, partner: r.partner, kind: 'hidden', back: 'Suggested' }))
  return [...quotes, ...others.filter((r) => r.kind !== 'declined'), ...suggested, ...others.filter((r) => r.kind === 'declined')]
})
const CLOSED_REASON = { passed: 'You passed', hidden: 'Hidden', declined: 'Declined to quote', 'hire-declined': 'Declined the hire' }
const CLOSED_DOT = { passed: STATUS.passed.dot, hidden: STATUS.passed.dot, declined: STATUS.declined.dot, 'hire-declined': STATUS.declined.dot }
const closedActions = (r) =>
  [
    !['declined', 'hire-declined'].includes(r.kind) && { kind: 'dismiss', label: 'Restore', icon: 'lucide-rotate-ccw', inline: true, onClick: () => restore(r) },
    messageAction(r),
  ].filter(Boolean)
// One toast for every Restore on these cards: where the firm went back to.
const restore = (r) => {
  if (r.kind === 'hidden') store.setHidden(props.project.id, r.partnerId, false)
  else store.restorePassed(props.project.id, r.partnerId)
  toast.success(`${r.partner.name} is back in ${r.back}`)
}

// Only Quotes and Waiting can be empty: the other tabs go when they empty.
const EMPTY = {
  quoted: { icon: 'lucide-inbox', title: 'No quotes yet' },
  waiting: { icon: 'lucide-clock', title: 'No quotes pending' },
}
</script>

<template>
  <section>
    <!-- Nothing back yet. A real state: a broadcast sent an hour ago has no
         replies, and the page says so rather than draw an empty table. -->
    <EmptyState
      v-if="!rows.length && !others.length && !recommended.length"
      ref="emptyEl"
      :style="{ minHeight: emptyH }"
      dashed
      icon="lucide-inbox"
      title="No quotes yet"
      :description="`Sent to ${sent} partners`"
    />

    <template v-else>
      <!-- The column's anchor and the filter beside the list it narrows. No
           "N of M replied": the filter menu counts the quotes, and how many
           stayed silent doesn't help choose among those that answered. -->
      <!-- Wraps on a phone: the controls drop under the title rather than
           pushing the filter off the edge.
           Sticky, so sort and filter stay in reach down a long list. Its own
           12px above and below (pulled back by -my-3) give the quotes room to
           pass under it; the page's fill hides them as they do. -->
      <!-- ⚠️ STATUS TABS, frappe-ui's ghost Tabs (no track; the active one a soft
           gray pill — the installed "subtle" is the segmented toggle),
           each with its status dot and a count badge, with no heading over them: the tabs say what the list is.
           Quotes and Waiting always show; the rest only when they hold
           someone. Sticky, so they stay in reach down a long list.
           ⚠️ SORT SITS AT THE END OF THE TAB ROW, as a ghost button, and only
           on Quotes — the one view a price or timeline order means anything
           in. On its own row under the tabs it read as left behind. -->
      <div class="sticky top-0 z-10 -mt-3 bg-surface-base pt-3">
        <Tabs v-model="view">
          <div
            class="flex items-center gap-2"
            :class="[asList && 'border-b border-outline-gray-1', boxed && 'rounded-t-6 border-x border-t px-4 max-sm:px-3']"
          >
            <!-- On a phone the tabs are wider than the column: they scroll
                 sideways instead of running off the edge. -->
            <!-- Option 2: underline tabs, no status dots, the rule under the
                 whole row (tabs and sort). No scroll wrapper there: it would
                 clip the active underline, which hangs on that rule. -->
            <component
              :is="asList ? 'div' : ScrollArea"
              v-bind="asList ? { class: 'min-w-0 self-end' } : { orientation: 'horizontal', class: 'min-w-0' }"
            >
              <TabList :variant="asList ? 'underline' : 'ghost'" size="md" :class="[asList ? '!border-b-0' : 'my-1', boxed && 'py-2 max-sm:!gap-4']">
                <TabTrigger v-for="t in tabs" :key="t.key" :value="t.key" :label="t.label">
                  <!-- The dot each status's cards use, bare: in CRM's 16px box it
                       floated 4px clear of everything, so the tab read as having
                       a gap where an icon should be. -->
                  <template v-if="!asList" #prefix>
                    <span
                      class="size-2 shrink-0 rounded-full"
                      :class="TAB_DOT[t.key] ?? 'border border-outline-gray-4'"
                      aria-hidden="true"
                    />
                  </template>
                  <!-- White on the active pill, which is the badge's own gray. -->
                  <template #suffix="{ active }">
                    <Badge size="sm" theme="gray" class="tabular-nums" :class="active && !asList ? '!bg-surface-base' : ''" :label="String(t.count)" />
                  </template>
                </TabTrigger>
              </TabList>
            </component>
            <span class="flex-1" />
            <!-- No sort in option 2: the list keeps its default order. -->
            <Dropdown v-if="view === 'quoted' && visible.length > 1 && !asList" :options="sortOptions" align="end" class="shrink-0">
              <Button variant="ghost" :label="sortLabel" icon-left="lucide-arrow-up-down" icon-right="lucide-chevron-down" />
            </Dropdown>
          </div>
        </Tabs>
      </div>


      <!-- Option 2: the first row's own 24px top padding is the gap. -->
      <div :class="[asList ? 'mt-0' : 'mt-4', boxed && 'overflow-clip rounded-b-6 border-x border-b border-outline-gray-1 p-2']">
        <EmptyState v-if="!visible.length && !visibleOthers.length && !visibleRecommended.length" ref="emptyEl" :style="{ minHeight: emptyH }" :dashed="!boxed" :icon="(EMPTY[view] ?? EMPTY.quoted).icon" :title="(EMPTY[view] ?? EMPTY.quoted).title" />

        <!-- Cards 16px apart (see `PartnerCard`). Quotes first, then the
             firms you're waiting on, suggestions, and declines last. -->
        <component :is="wrapIs" v-else-if="view === 'closed'" v-bind="wrap">
          <PartnerCard
            v-for="r in closedRows"
            :key="r.partnerId"
            :data-partner="r.partnerId"
            :partner="r.partner"
            :active="activeId === r.partnerId"
            :actions="closedActions(r)"
            :status-column="asList"
          >
            <template #aside>
              <span class="flex flex-col gap-0.5" :class="asList ? 'items-start' : 'items-end'">
                <span class="inline-flex items-center gap-2 text-base text-ink-gray-7">
                  <StageDot :color="CLOSED_DOT[r.kind]" />
                  {{ CLOSED_REASON[r.kind] }}<template v-if="r.declinedOn && !asList"> · {{ r.declinedOn }}</template>
                </span>
                <!-- A declined hire gives the partner's reason in place of the
                     price: their words, in quotes, on one line. It opens the
                     conversation at the decline, as a quote's note opens it
                     at the quote, where the whole reason and its date are. -->
                <button
                  v-if="r.reason"
                  type="button"
                  :class="asList ? 'max-w-full pl-6' : 'max-w-56'" class="truncate rounded-3 text-sm text-ink-gray-6 underline-offset-2 hover:text-ink-gray-8 hover:underline focus-visible:focus-ring"
                  @click="emit('message', { partnerId: r.partnerId, focus: r.lineId })"
                >“{{ r.reason }}”</button>
                <span v-else-if="r.price" class="text-sm tabular-nums text-ink-gray-6" :class="asList && 'pl-6'">{{ r.price }}</span>
              </span>
            </template>
          </PartnerCard>
        </component>

        <component :is="wrapIs" v-else v-bind="wrap">
          <PartnerCard
            v-for="row in visible"
            :key="row.partnerId"
            :data-partner="row.partnerId"
            :partner="row.partner"
            :active="activeId === row.partnerId"
            :weeks="row.weeks"
            :note="row.note"
            :actions="quoteActions(row)"
          >
            <!-- ⚠️ THE REQUESTED QUOTE'S BAND: a blue strip across the card's
                 top says what sets it apart, and when the request lapses.
                 The other cards keep their full weight; the corner keeps
                 price over weeks, like theirs. -->
            <template v-if="requested(row) && !asList" #band>
              <div class="flex items-center justify-between gap-3 bg-surface-blue-1 py-2 pl-4 pr-5">
                <span class="inline-flex items-center gap-2 text-base font-medium text-ink-gray-7">
                  <StageDot color="bg-surface-blue-7" />Hire requested
                </span>
                <span class="text-sm tabular-nums text-ink-gray-6">{{ hireDaysLeft }} {{ hireDaysLeft === 1 ? 'day' : 'days' }} left</span>
              </div>
            </template>
            <template #badges>
              <!-- In Closed, which no it was. -->
              <Badge v-if="isHidden(row.partnerId)" theme="gray" label="Hidden" />
              <Badge v-else-if="row.state === 'not-interested'" theme="gray" label="Not interested" />
              <!-- Option 2 has no band: the request is a badge by the name,
                   and the time left goes after the city. -->
              <Badge v-else-if="asList && requested(row)" theme="blue" label="Hire requested" />
            </template>
            <template v-if="asList && requested(row)" #meta>
              <span class="-ml-2 tabular-nums">· {{ hireDaysLeft }} {{ hireDaysLeft === 1 ? 'day' : 'days' }} left to reply</span>
            </template>
            <template #aside>
              <!-- ⚠️ A QUOTE FROM BEFORE THE REQUIREMENTS CHANGED gets a history
                   icon before its price, named by the tooltip — once per
                   quote, not a badge on every row. -->
              <span class="inline-flex items-center gap-1.5">
                <Tooltip v-if="row.stale" text="Quoted before your requirements changed">
                  <span tabindex="0" class="lucide-history size-4 shrink-0 rounded-3 text-ink-gray-5 focus-visible:focus-ring" aria-label="Quoted before your requirements changed" />
                </Tooltip>
                <span class="tabular-nums" :class="asList ? 'text-base font-medium text-ink-gray-8' : 'text-lg font-semibold text-ink-gray-7'">{{ row.price }}</span>
              </span>
            </template>
          </PartnerCard>

          <template v-for="part in tail" :key="part.key">
            <!-- Not quoted yet: the status where the quote goes. -->
            <PartnerCard
              v-for="row in part.key === 'suggested' ? [] : part.rows"
              :key="row.partnerId"
              :data-partner="row.partnerId"
              :partner="row.partner"
              :active="activeId === row.partnerId"
              :actions="otherActions(row)"
            >
              <template v-if="isHidden(row.partnerId)" #badges>
                <Badge theme="gray" label="Hidden" />
              </template>
              <template #aside>
                <span class="inline-flex items-center gap-2 text-base text-ink-gray-7">
                  <StageDot :color="STATUS[row.status].dot" />
                  {{ STATUS[row.status].label }}
                </span>
              </template>
            </PartnerCard>
            <!-- Not sent yet: what it misses, if anything, and Send where Hire
                 goes once they quote. -->
            <PartnerCard
              v-for="row in part.key === 'suggested' ? part.rows : []"
              :key="row.partnerId"
              :data-partner="row.partnerId"
              :partner="row.partner"
              :active="activeId === row.partnerId"
              :actions="suggestedActions(row)"
            >
              <template v-if="row.note && !sharedNote" #meta>
                <span class="inline-flex items-center gap-1.5 text-sm text-ink-gray-6">
                  <span class="lucide-circle-alert size-4 shrink-0" aria-hidden="true" />
                  {{ row.note }}
                </span>
              </template>
              <!-- Hidden, in Closed: a badge by the name, like every closed card. -->
              <template v-if="row.hidden" #badges>
                <Badge theme="gray" label="Hidden" />
              </template>
              <!-- ⚠️ A HOLLOW RING for Suggested: not started, lighter than
                   the statuses that need you. -->
              <template v-if="!row.hidden" #aside>
                <span class="inline-flex items-center gap-2 text-base text-ink-gray-6">
                  <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
                    <span class="size-2 rounded-full border border-outline-gray-4" />
                  </span>
                  Suggested
                </span>
              </template>
            </PartnerCard>
          </template>
        </component>
      </div>
    </template>

    <NotInterestedDialog
      :open="Boolean(declining)"
      :partner-name="decliningName"
      @update:open="!$event && (declining = null)"
      @send="sendNotInterested"
    />
    <SendRequirementsDialog
      :open="Boolean(asking)"
      :brief="brief"
      :country="answers.country ?? ''"
      :partner-name="askingName"
      @update:open="!$event && (asking = null)"
      @update-brief="store.updateDraftBrief(project.id, $event)"
      @send="emit('message', { partnerId: asking.partnerId }); asking = null"
    />
  </section>
</template>
