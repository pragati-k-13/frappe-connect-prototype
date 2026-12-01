import { defineStore } from 'pinia'
import { APPS, FRAPPE_TEAM, PARTNERS, implementerFor } from '../data/partners'
import {
  DECLINE_REASONS,
  bidMessage,
  bookingGreeting,
  bookingMessages,
  bookingThread,
  briefThread,
  contactThread,
  declineMessage,
  discoveryThreads,
  repFor,
  updateMessage,
  changedParts,
  awaitingRequote,
} from '../data/messages'
import { demoProjects, nextStage, projectName, projectNameFor, stagesFor } from '../data/project'
import { modulesFor } from '../data/modules'
import { sharedAnswers } from '../data/company'
// `saveCompany` derives a segment's group from it.
import { INDUSTRIES } from '../data/quiz'
import { emptyBrief, matchingPartners } from '../data/custom'
import { takingWork } from '../data/takingWork'
import { bidFor, repliesToBrief } from '../data/bids'
import { STARTER_PACKS, packConflicts } from '../data/packs'
import { recommendedPackValues } from '../data/recommendation'
import { INTEREST_STEP } from '../data/features'
import { notify } from '../data/notifications'

// Projects the rail shows by name. Past this, the newest and an "All projects"
// row that opens the list.
export const PROJECT_ROWS = 3

// ⚠️ A SEND FROM THE PARTNER TABLE IS HELD, not confirmed. There is no dialog
// before it, so a click is the decision, and the toast's Undo is the way back
// — which only works while nothing has gone out. `project.sending` holds the
// firms in that window; the timers live outside the state.
export const SEND_HOLD_MS = 5000
// A hire request nobody answers is withdrawn after this many days (staging).
export const HIRE_REQUEST_DAYS = 7
const sendTimers = new Map()
// The conversation panel's sends wait in `outbox` for the same window, with
// Undo on the message itself rather than in a toast. See `queueMessage`.
const outboxTimers = new Map()

// A skipped question stores `null`, which every filter below reads as "no
// constraint". That keeps skip and never-asked identical downstream, so the
// results page needs no special cases — and if Skip is cut later, only the
// quiz page changes.
// Region and segments are the multi-answer dimensions: businesses routinely
// work with partners across more than one region, and a business rarely sits in
// exactly one segment either. Both store arrays, and an empty array reads as
// "no constraint" the same way `null` does for the single-answer questions.
//
// `industry` is the answer to Q1 and nothing more — it does NOT filter. The
// directory's taxonomy is two levels and partners are tagged at the segment
// level, so `segments` is the whole constraint: the quiz writes the one segment
// it asked for, and the results filter (a single grouped multi-select, industry
// as the group label) can widen that to any set across any groups. Keeping the
// group as a second, parallel filter meant two controls for one dimension and
// two chances for them to disagree.
const emptyFilters = () => ({ apps: [], countries: [], tier: null, rating: null, reply: null })

const emptyAnswers = () => ({
  industry: null,
  segments: [],
  region: [],
  implementation: null,
})

// The demo has two axes. `role` is which SIDE of the product you're looking at
// (business or partner). `account` is, for the business side, where the viewer
// stands with it:
//
//   visitor    no account. Browsing the directory signed out.
//   exploring  has an account, no project yet. Partway through choosing, with
//              several conversations open — the messages screen's other viewer.
//   client     has an account, and an implementation already under way.
//
// The third state is the one this file's own note said would be needed one day
// ("an account with no project yet"), and it arrived with the messages screen:
// signing up and booking are different moments, and only the second one gives
// you a thread.
//
// Components should read the `signedIn` / `hasProject` getters rather than
// comparing the string, which is what keeps the enum here.
const ACCOUNT_STATES = ['visitor', 'exploring', 'client']

// What the visitor was trying to do when the gate interrupted them, so it can be
// finished once they're in. Module scope rather than store state on purpose:
// it's a callback, and a function sitting in reactive state is both pointless to
// track and awkward to serialise.
//
// ⚠️ It survives a route change, which is the whole reason it can work at all
// now that the gate NAVIGATES rather than opening a modal over the page. The
// component that set it is unmounted by the time it runs, so an action that
// touches component-local state is not safe to hold — every current one goes
// through the store, which is.
let pendingAction = null


// The listing's primary order, always. Tier is the one ranking the partner
// programme itself publishes, so it outranks whatever order the filters happen
// to leave behind — a gold partner never sits below a bronze one.
//
// A partner with no tier isn't a fourth level, it's the absence of one: not in
// the programme, no badge in the row (see `TierIcon`). Those sort last.
const TIER_RANK = { gold: 0, silver: 1, bronze: 2 }
const tierRank = (p) => TIER_RANK[p.tier] ?? 3
const byTier = (a, b) => tierRank(a) - tierRank(b)

// The directory's order: most success stories first, then rating, then a
// shuffle among ties that holds for one visit (a page load). Not tier: a
// listing ranked by tier tells every visitor the same three firms are the
// answer, and the stories are the evidence a business is actually reading for.
// A partner with under `RATED_AT` reviews has no rating yet, so it ties at 0
// rather than outranking a firm with a long record on a single review.
const RATED_AT = 5
export const ratedFor = (p) => (p.reviews >= RATED_AT ? p.rating : null)
const visitOrder = new Map()
const visitRank = (p) => {
  if (!visitOrder.has(p.id)) visitOrder.set(p.id, Math.random())
  return visitOrder.get(p.id)
}
const byStories = (a, b) =>
  (b.stories ?? 0) - (a.stories ?? 0) ||
  (ratedFor(b) ?? 0) - (ratedFor(a) ?? 0) ||
  visitRank(a) - visitRank(b)

// Reply time, from the `responds` string ('5h'). Hours, for the filter.
const replyHours = (p) => parseInt(p.responds, 10) || Infinity

// A brief's own fields and nothing else — `emptyBrief`'s keys, filled from
// whatever carries them. A sent snapshot also holds the company's answers and
// the project's name, and none of that belongs back on a project.
const pickBrief = (source) => {
  const base = emptyBrief()
  return Object.fromEntries(
    Object.entries(base).map(([k, v]) => {
      const got = source?.[k] ?? v
      return [k, Array.isArray(got) ? [...got] : got]
    }),
  )
}

// What a partner receives: the card in their thread, whether it came by
// broadcast or by Contact. One builder, so the two cannot drift apart.
//
// ⚠️ THE MODULES GO TOO. A project's scope can be written in two passes — the
// modules ticked when it was created, the paragraph typed when the
// requirements went out — and leaving the modules out was the broadcast
// quietly sending less than the customer wrote.
//
// ⚠️ THE CRITERIA TRAVEL WITH IT. `BriefDetailsDialog` builds the partner's
// copy of "who they asked for" from this object with `criteriaLines`, so a
// snapshot missing them does not fail, it FALLS BACK: a business that
// narrowed to Pune would read as "based anywhere in Asia". A default is the most expensive
// kind of missing field, because nothing about it looks missing.
//
// Everything the intake asked except who they are — see `sharedAnswers`.
//
// The pack booking's counterpart, for the requirements card in
// `bookingThread`: the packs bought, by name, in place of a scope and a budget.
const packBrief = (project, packs, company) => ({
  projectId: project?.id ?? null,
  project: project?.name ?? '',
  packs: packs.map((p) => p.name),
  country: company.country,
  employees: company.employees,
  segments: company.segments,
  ...sharedAnswers(company),
  focus: company.focus ?? '',
})

const snapshotBrief = (project, own, company) => ({
  projectId: project.id,
  project: project.name,
  scope: own.scope.trim(),
  // The apps the work is in (values from PROJECT_APPS). Not `apps`: in a brief
  // that's the systems they use today (`sharedAnswers`).
  projectApps: [...(project.apps ?? [])],
  modules: project.modules ?? {},
  budget: own.budget,
  cities: [...(own.cities ?? [])],
  tiers: [...(own.tiers ?? [])],
  timeline: own.timeline ?? '',
  // The region chips, so the partner reads the same "Based in" line.
  regions: [...(own.regions ?? [])],
  countries: [...(own.countries ?? [])],
  geoAsked: Boolean(own.geoAsked),
  country: company.country,
  employees: company.employees,
  segments: company.segments,
  ...sharedAnswers(company),
  // The project's own answers win; the company's fill in until it has them.
  operations: own.operations || company.operations || '',
  problems: own.problems?.length ? [...own.problems] : [...(company.problems ?? [])],
})

// The whole filter set as one object, so `results` and the suggestion groups
// are demonstrably asking about the same thing.
//
// No search and no implementation: the partners page dropped both. Country and
// industry are the sentence; tier, app, rating and reply time are the tags.
const criteriaFrom = (state) => ({
  segments: state.answers.segments,
  region: state.answers.region,
  apps: state.filters.apps,
  countries: state.filters.countries,
  tier: state.filters.tier,
  rating: state.filters.rating,
  reply: state.filters.reply,
})

// Does this partner survive the filters?
//
// `skip` lifts ONE constraint, which is the entire idea behind a suggestion
// group: the same filter set with a single dimension dropped. Keeping both in
// one function is what stops a group and the list above it from disagreeing
// about what the other filters mean — the bug you get the moment the filter
// logic is written out twice.
const matches = (p, c, skip = null) => {
  // Never lifted: a firm that isn't taking new work isn't a suggestion either.
  if (!takingWork(p)) return false
  // Region and country are ONE dimension — `geo` — selected through a single
  // control, so they combine as a UNION and not an intersection. "All of Asia"
  // plus "Germany" has to mean either, the same way two regions or two segments
  // already do; read as an intersection it would return nothing, since no
  // partner is in both places.
  //
  // `p.countries` is an array because a partner could serve more than one,
  // even though every seeded one resolves to the last comma field of its city.
  if (skip !== 'geo' && (c.region.length || c.countries.length)) {
    const byRegion = c.region.includes(p.region)
    const byCountry = p.countries.some((x) => c.countries.includes(x))
    if (!byRegion && !byCountry) return false
  }
  // Several apps read as "any of these", like several segments.
  if (skip !== 'app' && c.apps.length && !p.apps.some((a) => c.apps.includes(a))) return false
  // Union, not intersection: several segments read as "any of these", the same
  // way several regions do. Partners are tagged with the directory's own segment
  // names, so this is a direct match — no mapping up to the group, because the
  // group isn't a filter of its own any more.
  if (skip !== 'segments' && c.segments.length && !p.industries.some((i) => c.segments.includes(i)))
    return false
  // The tags. Never lifted by a suggestion group: each is a choice made on
  // this screen, one click to undo, so answering it with partners outside it
  // would read as the tag being ignored.
  if (c.tier && p.tier !== c.tier) return false
  // A partner with too few reviews to have a rating stays in: no rating yet
  // isn't a low one.
  if (c.rating && ratedFor(p) !== null && ratedFor(p) < c.rating) return false
  if (c.reply && replyHours(p) > c.reply) return false
  return true
}

// The dimensions a suggestion group may lift, and how to tell whether each is
// constraining anything right now. The results page shows the groups as one
// list in this order: other industries first (a partner where you are, whose
// industries are only where they've published stories), then other places.
const SUGGESTABLE = [
  { key: 'segments', active: (c) => c.segments.length > 0 },
  // Region and country lift together, because they're one dimension. Lifting
  // only one of them would offer a "suggestion" the other half still excludes.
  { key: 'geo', active: (c) => c.region.length > 0 || c.countries.length > 0 },
  { key: 'app', active: (c) => c.apps.length > 0 },
]

// Suggest at or below this many results. Two is still a thin slice of a
// thirteen-partner directory — few enough that "these are your options" isn't
// yet true.
const SUGGEST_AT_OR_BELOW = 2
// Per group, so four lifted dimensions can't out-length the results themselves.
const SUGGEST_PER_GROUP = 3

export const useConnectStore = defineStore('connect', {
  state: () => ({
    // Which persona the demo is showing. Only 'business' is built out; the
    // switcher lands with the partner views.
    role: 'business',
    // Who implements Starter Packs: 'frappe' (this branch's model) or
    // 'partner' (main's — Frappe assigns a partner at payment). A demo setting,
    // switched from the Demo menu, and not cleared by `reset()`.
    packImplementer: 'frappe',
    // The partner side's two demo axes, and the Partnership page's state. Not
    // cleared by `reset()`, same as `role`: they say which demo you're in.
    //   partnerTier   'beginner' | 'bronze-up' — see `data/partnership.js`
    //   partnerRole   'owner' | 'sales' | 'finance' | 'member' — sets landing and actions
    //   partnershipState  one of PARTNERSHIP_STATES; Bronze and up only
    partnerTier: 'bronze-up',
    // The project page's design while options are compared: 'soft' (the
    // current cards), 'row' (the list), 'old' (main's page), 'lite' (the
    // cards without note or rating) or 'box' (the list in a box). Set from the
    // Demo menu.
    quoteLayout: 'box',
    // ⚠️ TEMPORARY (2026-12-01), for the header design review: which hero the
    // signed-out partners page shows. Switched from the Demo menu, not cleared
    // by `reset()`.
    //   a  left, country and industry          (the shipped one)
    //   b  centered, country and industry
    //   c  centered, plus app
    //   d  left, plus app, the column's full width
    //   e  centered, one search field
    //   f  the page before the hero: title, then search and filters in a row
    heroVariant: 'a',
    partnerRole: 'owner',
    // Opens Firm settings on a tab from anywhere (the Leads page's alert);
    // ConnectShell owns the dialog and clears this when it closes.
    firmSettingsTab: null,
    // A person to pick out when Firm settings opens on Users (from search).
    firmSettingsFocus: null,
    // Opens New project from anywhere (Search, a project's ••• menu, the
    // empty state); ConnectShell owns the dialog.
    newProjectOpen: false,
    partnershipState: 'working',
    // See ACCOUNT_STATES above. Deliberately NOT cleared by `reset()`: it's
    // which demo you're in, not something the quiz collected — same as `role`.
    account: 'visitor',
    // Who the signed-in viewer is. Invented, but harmlessly so: this is the
    // demo's own business user, not a person at any of the real partners in
    // the directory, so a made-up name here asserts nothing about anyone.
    // Northwind is one of the fictional client companies in
    // `data/media.js`, and `.example` is the TLD reserved for documentation —
    // the address can never resolve to a real mailbox.
    viewer: {
      name: 'Meera Iyer',
      email: 'meera@northwind.example',
      company: 'Northwind',
    },
    // Partner ids the viewer has saved. ONE list for the whole app: the listing
    // row and the profile header are two views of the same bookmark, and as two
    // component-local `ref`s they disagreed the moment you used both — save
    // from the row, open that partner, and it showed unsaved.
    //
    // An account's list: a visitor can't save, and sees no bookmark
    // (`SaveButton`). Cleared on log out, because a saved list belongs to an
    // account.
    //
    // ⚠️ In memory only. A real build writes this to the visitor's account;
    // a reload still loses it.
    saved: [],
    answers: emptyAnswers(),
    // Set when the region was inferred rather than chosen. Nothing renders it
    // now — the "Guessed from your connection" line came out — but the seed
    // still happens, so the fact is worth keeping: it's what a disclosure, an
    // analytics event, or a "why am I seeing this?" affordance would read.
    regionInferred: false,
    // ⚠️ THIS USED TO BE A SECOND `project` KEY, four lines from the real one,
    // and the collision was silent: an object literal keeps the LAST value, so
    // `project` was the booked implementation and this scope was unreachable.
    // `EstimateQuoteDialog` read `store.project.modules` off `null` and the
    // modal threw the moment it opened.
    //
    // The fix is not a rename. A project now HOLDS its scope — `modules` is a
    // field on every project, decided before the service is — so the two
    // meanings that collided here were one thing all along. What is left is
    // the fallback the estimator needs when nobody has made a project yet,
    // which is what `scopeModules` hands it.
    //
    // Keys match `APPS[].value`, values match `MODULES[app][].key` in
    // `data/modules.js`.
    //
    // ⚠️ ERPNext only, and that isn't a shortcut. `data/modules.js` carries no
    // CRM catalogue (starter packs are ERP work) and doesn't break the Frappe
    // HR app into modules either. An entry for either app would sit here
    // contributing nothing — `modulesFor` returns an empty list for an app with
    // no catalogue — which reads as a bug rather than as scope.
    //
    // ⚠️ The `hr` below is ERPNext's HR module. It is NOT the Frappe HR app:
    // the two are separate, different products, and a project wanting Frappe HR
    // is not covered by ticking this. See the ⚠️⚠️ at the top of
    // `data/modules.js`.
    //
    // Six modules spanning 8 to 25 hours: the estimator has to show rows
    // carrying very different amounts, which is what the old five-plus-two
    // split across two apps was for before HR moved.
    //
    // Not cleared by `reset()`, same as `account` and `role` — it's the demo
    // you're in, not something the quiz collected.
    defaultScope: {
      erpnext: ['finance', 'sales', 'purchase', 'inventory', 'manufacturing', 'hr'],
    },
    // The pack the visitor pressed Get started on, by `value`. It lives here
    // rather than in the URL because the gate fires BEFORE the panel opens —
    // there is no `?pack=` yet at the moment of the click — and the onboarding
    // screen two navigations later still has to name it.
    //
    // ⚠️ Null when they arrived by another door (saving a partner, the top-bar
    // CTA). Onboarding's subtitle then reads generically rather than guessing
    // a pack they never chose.
    // ⚠️ A LIST, because the packs are disjoint modules now and the whole
    // shape of the recommendation is "these two". It replaces a single `pack`,
    // and the rename was not cosmetic: every reader had to decide what it meant
    // to hold one of something that is bought in twos.
    //
    // Seeded from the recommendation and then owned by the person — ticking and
    // unticking on the recommendation screen writes straight here, so the
    // basket survives sign-up, verification and the checkout.
    packs: [],
    // The saved project a basket is being bought FOR, when the checkout was
    // started from one. `startBooking` turns that project into the booking
    // instead of creating a second one beside it.
    bookingFor: null,
    // What a custom implementation is asking for. One per account rather than
    // one per project, for the same reason the intake is: this prototype has
    // one business in it. `data/custom.js` owns the shape and the rules.
    brief: emptyBrief(),
    // ⚠️ THE MOST VALUABLE FEEDBACK IN THE APP and the cheapest to collect:
    // whether the recommendation was right, asked on the screen that made it,
    // before anyone has spent anything. It is the only signal that says the
    // engine is wrong rather than that a partner was. `null` until answered,
    // then `{ ok, note }`.
    recoFeedback: null,
    // Reviews written in this demo, `{ id, partnerId, projectId, author: { name,
    // company, email }, stars, recommend, text, at }`. About the PARTNER
    // (published on their profile), so not kept on a project: most reviewers
    // have none, a customer sent the profile link by their partner. One per
    // person per partner; writing again replaces it.
    writtenReviews: [],
    // ⚠️ UNPROMPTED, AND THE ONLY ONE OF THE THREE THAT IS. `recoFeedback` and
    // a review are both answers to a question Frappe chose to ask at a moment
    // Frappe chose — which is what makes them answerable, and what makes them
    // blind to anything nobody predicted. This is whatever somebody types into
    // the rail's Give feedback dialog, from any screen, at any time:
    // `{ text, route, at }`. See `FeedbackDialog`.
    productFeedback: [],
    // The Settings dialog's own preferences. `theme` is applied to the page
    // by `AppSettingsDialog`; the notification switches are a mock, since
    // nothing here sends email.
    preferences: { theme: 'light', notifyMessages: true, notifyProjects: true },
    // What the onboarding screen collected. `name` is the company's, which is
    // also mirrored onto `viewer.company` — the sidebar and the quote header
    // read the viewer, and two names for one company drift apart.
    //
    // ⚠️ `operations` and `problems` are free text and optional. They're what a
    // partner reads before the first call; nothing in the app renders them yet.
    // What the intake collected, plus the name the account was opened with.
    //
    // ⚠️ `name` ARRIVES LAST, which is the reverse of how this used to work.
    // The intake runs before anyone signs up — three questions on the landing
    // page, answered anonymously — so everything here except the name exists
    // before there is an account to hang it on, and `saveAccount` fills the
    // name in at sign-up. A screen testing "has this account answered the
    // questions?" must therefore test `country`, not `name`.
    company: {
      name: '',
      country: '',
      employees: '',
      segments: [],
      apps: [],
      appsOther: '',
      operations: '',
      problems: [],
      // What they'd like the Starter Pack sessions to focus on. Optional,
      // free text — see `PackWelcomeDialog`.
      focus: '',
    },
    // Every implementation the account is tracking. A LIST, because a business
    // routinely has more than one thing on: a starter pack running while a
    // custom piece is being scoped, or an onboarding done months before either.
    //
    // A project is:
    //
    //   { id, name, apps, modules, service, pack, partnerId, stage, done, at }
    //
    // and it acquires those fields IN THAT ORDER, which is the whole model.
    // `name`, `apps` and `modules` are what you want built — a project can
    // exist with nothing but those.
    //
    // ⚠️ `apps` is NOT derivable from `Object.keys(modules)`, which is why it is
    // a field of its own rather than a getter. Only some apps have a module
    // catalogue (ERPNext and Helpdesk, as `data/modules.js` stands), so "we
    // want Drive and Insights" has no module list to be inferred from — and
    // inferring the apps from the modules would drop that answer on the floor
    // at the exact moment someone gave it. The two overlap constantly and
    // neither one contains the other. `service` is how you have decided to have it built
    // (`null` until then, and the tracker draws no progress bar without one).
    // `partnerId` is who is doing it, which for custom work is not known for
    // two stages. `stage` and `done` are where it has got to.
    //
    // ⚠️ `done` is a flat array of TASK KEYS across the whole spine, not a
    // per-stage list — which is why `data/project.js` requires task keys to be
    // unique across a spine rather than within a stage.
    //
    // `partnerId` on a Starter Pack is `FRAPPE_TEAM.id`: Frappe implements
    // packs itself. See `implementerFor` in `data/partners.js`.
    //
    // ⚠️ The confirmed screen can also be reached by URL with no store behind
    // it (`?project=`), so every reader treats a missing project as optional
    // and falls back to the first stage — see `stageOf`.
    projects: [],
    // Every conversation the viewer can open, newest activity last within each
    // thread. Three ways in: the demo switch seeds the exploring viewer's
    // inbox, booking a pack adds the thread with Frappe that the confirmed
    // screen promises, and Contact opens an empty one
    // from anywhere a partner is shown. A fresh account has none, which is why
    // the screen has a real empty state.
    //
    // ⚠️ In memory, like everything else here. Reloading loses what you typed.
    threads: [],
    // Sends still inside their Undo window: { id, partnerId, projectId, kind:
    // 'brief' | 'text', body, replyTo, at }. Nothing has reached the partner.
    outbox: [],
    // ⚠️ A REACTIVE MIRROR of `pendingAction` above, which is a module-level
    // `let` and so invisible to any computed. Nothing reads the action itself
    // from a template — only whether one is armed — and that question decides
    // how sign-up ends: with an errand in hand the company questions are asked
    // in a dialog over wherever the visitor was going, and without one they get
    // the full screen. See `hasErrand`.
    pendingHeld: false,
    // Is the company-details dialog open? Store state rather than a page's own
    // ref because the dialog is mounted at the app root — it has to be able to
    // sit over any screen the gate interrupted, not just one.
    companyPrompt: false,
    // Which partner the inquiry dialog is open for, by id — `null` when it is
    // closed. Store state and a partner ID rather than a page's own ref holding
    // a partner object, for the same reason `companyPrompt` is: the dialog is
    // mounted at the app root, because Contact is pressed from a listing row, a
    // profile header, two pricing cards and the estimate modal, and a dialog
    // owned by any one of those cannot open over the others.
    //
    // ⚠️ The ID, so the dialog resolves the partner itself. A copy of the record
    // parked in the store is a second source of truth for a firm's name and
    // rate, and this one would outlive the row that put it there.
    inquiryFor: null,
    // What the dialog should open with already filled in, when whatever opened
    // it knows more than the dialog does. Only the estimate modal sets it: the
    // visitor has just been ticking modules against a price, and asking those
    // same questions again on the next screen is the friction this whole flow
    // exists to remove. `{ apps, modules }`, and `null` from every other door.
    inquiryPrefill: null,
    // Filters on the partners page. `countries` is the sentence's country
    // (one at most from the page, though the quiz and sign-up write it too);
    // `apps`, `tier`, `rating` (minimum stars) and `reply` (maximum hours) are
    // the tags under the hero. Empty and `null` read as "no constraint".
    filters: emptyFilters(),
    // The e-mail a question on the Packs page was sent from, or `null` before
    // one is. Here rather than on the page so the confirmation is still there
    // after a visit to another page; a refresh clears it, as it would for an
    // anonymous visitor on the live site, where the e-mail is the record.
    packsQuestionSentTo: null,
  }),

  getters: {
    packsByFrappe: (state) => state.packImplementer === 'frappe',
    // Who a new pack booking goes to. With partners implementing, the best
    // match under the answers already given — `results`, the directory's own
    // ranked list — as main assigns it at payment; the first partner when the
    // filters have narrowed to nothing.
    packImplementerFor() {
      // By tier, as main assigns it, whatever order the directory lists in.
      return this.packsByFrappe ? FRAPPE_TEAM : ([...this.results].sort(byTier)[0] ?? PARTNERS[0])
    },
    // The two questions a screen actually wants to ask. Everything that varies
    // by account state should go through these, so the enum stays in one place.
    signedIn: (state) => state.account !== 'visitor',
    // Where a partner lands: where each role's work is. A Beginner has only
    // Partnership (and Resources), so everyone there lands on Partnership.
    partnerHome: (state) => {
      if (state.partnerTier === 'beginner') return '/connect/partnership'
      return { sales: '/connect/leads', finance: '/connect/invoices' }[state.partnerRole] ?? '/connect/partnership'
    },
    // Did the visitor arrive at sign-up in the middle of doing something?
    //
    // A pack means they pressed Get started; `pendingHeld` means a gated control
    // (Save, Contact) is waiting to finish. Either way they were interrupted,
    // so the company questions are asked in a dialog OVER where they were going
    // rather than as a screen of their own — the errand stays visible behind it.
    //
    // Neither is true for the top bar's "Log in or create account": that is the
    // one path where signing up IS the errand, and it keeps the full screen.
    hasErrand: (state) => state.packs.length > 0 || state.pendingHeld,
    // ⚠️ Derived from the LIST, not from `account`. It used to read
    // `account === 'client'`, which was the same answer while a project could
    // only be created by booking a pack — but the enum's third state means
    // "signed in, mid-implementation", and someone who signs up and books
    // nothing is a client with no project. Asking the data is what makes that
    // state come out right without anyone having to remember it.
    hasProject: (state) => state.projects.length > 0,

    // One project by id. A function getter because every caller asks about one
    // — the detail route resolves its `:id` through this, and an unknown id is
    // an empty state rather than an error.
    projectBy: (state) => (id) => state.projects.find((p) => p.id === id) ?? null,

    // ⚠️ THE PROJECT IS THE DESTINATION, not a list of one. Most accounts have
    // a single project, so the rail lists projects by name and the list page
    // only has a row once there are more than fit: `PROJECT_ROWS`.
    newestProject: (state) => state.projects.at(-1) ?? null,
    projectListInRail: (state) => state.projects.length > PROJECT_ROWS,
    // Where "your projects" goes: the newest one, or the empty state. Sign-in
    // lands here, and so does anything that used to send you to the list.
    projectHome: (state) => {
      const newest = state.projects.at(-1)
      return newest ? `/connect/projects/${newest.id}` : '/connect/projects'
    },

    // The module scope the estimate modal prices.
    //
    // The projects an INQUIRY can be sent about, newest first.
    //
    // ⚠️ Custom work and undecided projects ONLY, and that is the flow's own
    // boundary rather than a filter for tidiness. A pack and a guided
    // onboarding are bought as a FIXED SCOPE — the pack names the work, the
    // price is published, and Frappe implements it rather than a partner being
    // asked — so there is no estimate for a partner to calculate and nothing an
    // inquiry would carry. Asking "which modules?" about a pack contradicts the pack.
    //
    // An account whose only projects are packs therefore reads as an account
    // with none, and gets the define-requirements form: the custom project it
    // is about to start is genuinely a new project, not a second inquiry about
    // the one already running.
    //
    // Newest first, matching the projects page — the thing you started most
    // recently is the thing you are most likely to be asking about.
    inquiryProjects: (state) =>
      [...state.projects].reverse().filter((p) => p.service === 'custom' || p.service === null),

    // Has this partner been told what we want built?
    //
    // ⚠️ THIS IS NOT "is there a thread". Contact skips the inquiry dialog for a
    // partner who already has the requirements, and the first version of that
    // test was the existence of a conversation — which is wrong twice over. The
    // `exploring` persona is SEEDED with four discovery threads (see `SEEDS` in
    // `data/messages.js`), so on four of thirteen partners the dialog was
    // unreachable; and those threads are the exact case the gate exists for —
    // someone mid-question who has never said which apps or which modules.
    //
    // Two things count as having sent them:
    //
    //   brief     the requirements card, from a broadcast or from Contact
    //   company   the company profile that goes out WITH requirements — a
    //             brief sent by Contact, or a pack booking (which goes to
    //             Frappe now, not to a partner)
    //
    // A thread of plain messages counts as neither, however much has been
    // typed into it. What a partner can quote against is a scope, not a chat.
    requirementsSentTo: (state) => (partnerId) =>
      Boolean(
        state.threads
          .find((t) => t.partnerId === partnerId)
          ?.messages.some((m) => m.kind === 'brief' || m.kind === 'company'),
      ),

    // The requirements a project would send, in `emptyBrief`'s shape.
    //
    // ⚠️ THE COPY ALREADY SENT WINS. Once a brief has gone to anybody, that
    // snapshot is what the project's requirements ARE to a partner — a second
    // firm contacted later should read what the first ones read, not a draft
    // edited since. Before anything is sent: the project's own, then the
    // account's draft for a custom project started from the recommendation
    // screen, which is where `broadcastBrief` reads it from too.
    // Reviews written here for a partner, newest first; and the viewer's own.
    reviewsWrittenFor: (state) => (partnerId) => state.writtenReviews.filter((r) => r.partnerId === partnerId),
    myReviewOf: (state) => (partnerId) =>
      state.writtenReviews.find((r) => r.partnerId === partnerId && r.author.email === state.viewer.email) ?? null,

    // What `sendBrief` would send for this project right now, in the shape the
    // partner's thread carries. Contact shows it before Send.
    briefPreview() {
      return (projectId) => {
        const project = this.projects.find((p) => p.id === projectId)
        return project ? snapshotBrief(project, this.briefOf(projectId), project.answers ?? this.company) : null
      }
    },

    briefOf: (state) => (projectId) => {
      const project = state.projects.find((p) => p.id === projectId)
      if (!project) return emptyBrief()
      const sent = state.threads
        .flatMap((t) => t.messages ?? [])
        // The newest version: an edit posts a later `brief` message.
        .findLast((m) => m.kind === 'brief' && m.brief?.projectId === projectId)?.brief
      const own = project.brief?.scope
        ? project.brief
        : project.service === 'custom' && state.brief.scope
          ? state.brief
          : project.brief
      // The project's apps ride along, so every reader of the brief (the
      // business's own Requirements included) shows the current ones.
      return { ...pickBrief(sent ?? own), projectApps: [...(project.apps ?? [])] }
    },

    // The newest project's, because that is the one you were last thinking
    // about — falling back to `defaultScope` when there are no projects, since
    // the modal is open to signed-out visitors and has to have something to
    // price. See the note on `defaultScope` in state.
    scopeModules: (state) => state.projects.at(-1)?.modules ?? state.defaultScope,

    // A function getter rather than a derived list: every caller asks about one
    // partner, and `saved` is a plain array of ids so `includes` is the whole
    // check.
    isSaved: (state) => (id) => state.saved.includes(id),
    // The saved partners themselves, newest first. `saved` appends, and the
    // one you bookmarked last is the one you are most likely coming back for.
    savedPartners: (state) =>
      [...state.saved]
        .reverse()
        .map((id) => PARTNERS.find((p) => p.id === id))
        .filter(Boolean),

    // A stand-in for GeoIP. Real implementations resolve this server-side on
    // first paint; the mock hardcodes the common case so the interaction (a
    // pre-filled answer you can override) is reviewable.
    //
    // Shaped like a `GEO_CHOICES` entry — `{ country }` or `{ region }` — because
    // that's what the geo question is answered with, and the common case here is
    // a country: eight of thirteen partners are in India and so is most of the
    // traffic. A real GeoIP resolves to a country too; the region is the fallback
    // for the ones no chip names.
    inferredGeo: () => ({ country: 'India' }),

    results(state) {
      const c = criteriaFrom(state)
      // `.filter()` already handed back a fresh array, so this sorts a copy.
      return PARTNERS.filter((p) => matches(p, c)).sort(byStories)
    },

    // The signed-in partners page's name search, split by the filters:
    // `inside` matches them, `outside` doesn't. The page lists both, so a
    // filter never hides a partner someone typed the name of.
    partnersNamed(state) {
      const c = criteriaFrom(state)
      return (query) => {
        const q = query.trim().toLowerCase()
        const named = q ? PARTNERS.filter((p) => p.name.toLowerCase().includes(q)).sort(byStories) : []
        return { inside: named.filter((p) => matches(p, c)), outside: named.filter((p) => !matches(p, c)) }
      }
    },

    // Partner counts for the partners page's country and industry dropdowns,
    // as on main. Each skips its own dimension and nothing
    // else, so a row's number says how many picking it would ADD, and never
    // reads 0 the moment a sibling is ticked.
    countryCounts(state) {
      const c = criteriaFrom(state)
      const counts = {}
      for (const p of PARTNERS) {
        if (!matches(p, c, 'geo')) continue
        for (const country of p.countries) counts[country] = (counts[country] ?? 0) + 1
      }
      return counts
    },
    segmentCounts(state) {
      const c = criteriaFrom(state)
      const counts = {}
      for (const p of PARTNERS) {
        if (!matches(p, c, 'segments')) continue
        for (const segment of p.industries) counts[segment] = (counts[segment] ?? 0) + 1
      }
      return counts
    },
    // Per industry GROUP, each partner counted once: summing a group's segment
    // counts would count a partner once per segment it lists.
    industryCounts(state) {
      const c = criteriaFrom(state)
      const counts = {}
      for (const p of PARTNERS) {
        if (!matches(p, c, 'segments')) continue
        for (const industry of INDUSTRIES) {
          if (p.industries.some((i) => industry.segments.includes(i))) {
            counts[industry.value] = (counts[industry.value] ?? 0) + 1
          }
        }
      }
      return counts
    },

    // Partners that are ONE lifted filter away from qualifying, grouped by which
    // filter that is. For when the current set has narrowed so far that the list
    // isn't a choice any more.
    //
    // The groups are mutually exclusive by construction, and that's the point: a
    // partner is only listed under `region` if it satisfies every OTHER filter,
    // so one that misses both region and industry appears in neither group. A
    // suggestion you'd have to change two things to reach isn't a suggestion.
    //
    // Returns dimension keys, not prose — which filter was lifted is a fact
    // about the data, and how to word it is the results page's business.
    suggestions(state) {
      if (this.results.length > SUGGEST_AT_OR_BELOW) return []
      const c = criteriaFrom(state)
      return SUGGESTABLE.filter((d) => d.active(c))
        .map((d) => ({
          key: d.key,
          // `matches(…, d.key)` is "would qualify without this filter";
          // `!matches(…)` drops the ones already in the list above.
          partners: PARTNERS.filter((p) => matches(p, c, d.key) && !matches(p, c))
            .sort(byStories)
            .slice(0, SUGGEST_PER_GROUP),
        }))
        .filter((g) => g.partners.length)
    },
  },

  actions: {
    // The Demo menu's switch. Re-seeds the signed-in personas so their pack
    // project and its thread belong to the new implementer.
    setPackImplementer(mode) {
      if (mode !== 'frappe' && mode !== 'partner') return
      this.packImplementer = mode
      if (this.account !== 'visitor') this.demoAccount(this.account)
    },

    // Which side of the product the demo is showing. Only 'business' is built
    // out; the partner views and their PRM surfaces land later, so the demo
    // switch offers the option disabled rather than hiding it.
    setRole(role) {
      this.role = role
    },

    setPartnerTier(tier) {
      if (tier !== 'beginner' && tier !== 'bronze-up') return
      this.partnerTier = tier
      this.partnershipState = 'working'
    },
    openNewProject() {
      this.newProjectOpen = true
    },
    openFirmSettings(tab, focus = null) {
      this.firmSettingsTab = tab
      this.firmSettingsFocus = focus
    },
    setQuoteLayout(layout) {
      this.quoteLayout = layout
    },
    setPartnerRole(role) {
      if (!['owner', 'sales', 'finance', 'member'].includes(role)) return
      this.partnerRole = role
    },
    setPartnershipState(state) {
      this.partnershipState = state
    },

    // Guarded rather than assigned straight through: the switcher is the only
    // caller today, but an unknown string here would silently make both
    // getters read as "signed in but no project", which is a state that
    // doesn't exist.
    setAccount(account) {
      if (!ACCOUNT_STATES.includes(account)) return
      this.account = account
    },

    // The demo switch's version of `setAccount`: it also loads the inbox that
    // belongs to the persona being switched to. Separate from `setAccount`
    // because `completeLogin` calls that one the moment onboarding finishes,
    // and a brand new account must NOT be handed threads it never started.
    demoAccount(account) {
      if (!ACCOUNT_STATES.includes(account)) return
      this.setAccount(account)
      this.threads = account === 'exploring' ? discoveryThreads() : []
      // ⚠️ The client persona is seeded with FOUR projects, and the count is
      // the point rather than generosity: between them they cover every state
      // the tracker has to render — both services, a project with no
      // service at all, and one whose partner has not been picked yet. Three
      // of the four would leave a state with no way to see it.
      this.projects = account === 'client' ? demoProjects(this.packImplementerFor.id) : []
      // More than the home screen shows, so both signed-in personas
      // reach "View all" without having to bookmark anything first.
      this.saved =
        account === 'visitor' ? [] : ['korecent', 'navari', 'alyf', 'hybrowlabs', 'wahni']
      // ⚠️ SEEDED for the signed-in personas, because they are meant to read as
      // accounts that finished onboarding — `viewer.company` has said Northwind
      // all along, and `company` saying nothing made the store disagree with
      // itself. It shows: the contact wizard asks for company details exactly
      // when `company.name` is empty, so without this every persona met the
      // 3-step version of a dialog they should see one step of.
      //
      // `visitor` keeps the empty form. That IS the state a fresh sign-up is in,
      // and it is the one the wizard exists for.
      this.company =
        account === 'visitor'
          ? { name: '', employees: '', segments: [], operations: '', problems: [] }
          : {
              name: this.viewer.company,
              // ⚠️ `country` WAS MISSING and everything downstream reads it:
              // `matchingPartners` turns it into a region, the pack catalogue
              // prices against it, and the brief card carries it. Unset, a
              // signed-in persona fell through to defaults everywhere and the
              // reach line on the recommendation counted partners in no region
              // at all.
              country: 'India',
              employees: '11 to 50',
              segments: ['Discrete Manufacturing'],
              operations: 'disconnected',
              problems: ['integration', 'visibility'],
            }
      // ⚠️ AFTER `company`, AND IT USED TO BE BEFORE IT. The brief each
      // partner receives carries the industry and the headcount, read off
      // `this.company` — and this block ran first, so every seeded brief card
      // went out reading "Industry: Not given" and "Size: people". Nothing
      // errored; the cards simply described a business with no answers, on the
      // one screen whose job is showing what a partner was told.
      // ⚠️ THE CUSTOM DEMO PROJECT NEEDS ITS REPLIES. Its own note calls it
      // "the one the bid table is drawn against", and it was seeded with no
      // broadcast and no bids — so the table never rendered on it and the
      // stage had nothing under the bar but a heading. That was survivable
      // while the stage also carried four checkboxes; the replies list IS the
      // stage now, so an empty one is an empty screen.
      //
      // Seeded through the same two calls the real flow uses, rather than a
      // hand-written array: `broadcast` names who was written to, and
      // `simulateReplies` decides who answered and at what price. A demo built
      // from the product's own functions cannot show a state the product
      // cannot reach.
      for (const project of this.projects) {
        if (project.service !== 'custom' || project.stage !== 'choosing') continue
        // ⚠️ EXCLUDES A FIRM ALREADY ON ANOTHER PROJECT, which is a demo
        // decision rather than a rule. It was written for the seeded pack
        // partner, whose thread was dropped for existing already; the seeded
        // pack is Frappe's now, which no broadcast reaches, so today this
        // excludes nobody.
        //
        // ⚠️ ALL NINE, NOT SIX. `repliesToBrief` answers for about two-thirds,
        // and two of the silent ones are turned into declines below — at six
        // that left nobody silent at all, so the "Requirements sent" group
        // vanished and with it the one state the fold exists to show.
        const busy = new Set(this.projects.map((pr) => pr.partnerId).filter(Boolean))
        const partners = PARTNERS.filter((p) => p.region === 'asia' && !busy.has(p.id))
        project.broadcast = { at: Date.now() - 5 * 86400000, partnerIds: partners.map((p) => p.id) }
        // ⚠️ THE THREADS HAVE TO BE CREATED TOO, and the first version of this
        // seed set `broadcast` and called `simulateReplies` without them. That
        // silently half-worked: `simulateReplies` writes `project.bids` either
        // way, so the project page showed five replies while the INBOX showed
        // none — the bid messages were pushed into threads that did not exist.
        // `briefThread` is what `broadcastBrief` uses, so the seeded inbox has
        // the same shape a real send produces.
        const brief = {
          projectId: project.id,
          project: project.name,
          scope:
            this.brief.scope ||
            'Barcode scanning on goods receipt, wired into our WMS. Today it is a numbered folder per delivery and a spreadsheet nobody trusts, so stock on hand is a guess by Friday. We supply rail and defence subcontractors and are audited against IRIS and ISO 9001 every year, so it needs e-invoicing, opening balances from Tally, and a part-by-part audit trail we can show an auditor.',
          // As `snapshotBrief` has it: without these, the first update read
          // as an apps change and labelled every quote.
          projectApps: [...(project.apps ?? [])],
          modules: project.modules ?? {},
          budget: this.brief.budget || 'inr-2',
          cities: [...(this.brief.cities ?? [])],
          tiers: [...(this.brief.tiers ?? [])],
          timeline: this.brief.timeline || 'quarter',
          country: this.company.country,
          employees: this.company.employees,
          segments: this.company.segments,
          ...sharedAnswers(this.company),
        }
        for (const partner of partners) {
          if (!this.threads.some((t) => t.partnerId === partner.id)) {
            this.threads.push(briefThread(partner, brief))
          }
        }
        this.simulateReplies(project.id)
        this.seedBroadcastVariety(project)
      }
      // ⚠️ CLIENT ONLY, and it was unguarded — so the "Exploring partners"
      // persona, whose whole point is an inbox of discovery conversations and
      // nothing else, was handed the client's direct outreach and its quiet
      // thread as well. The projects loop above is naturally a no-op for that
      // persona because it has no projects; this one is not.
      if (account === 'client') this.seedClientConversations()
    },

    // Booking a pack starts a conversation with Frappe carrying three things —
    // see `bookingThread`. Frappe implements Starter Packs itself, so there is
    // no partner to pick. Returns the project's id, which the confirmation
    // screen is addressed by.
    startBooking({ packs }) {
      // The booking IS the project: one gesture starts both, so nothing else
      // has to remember to create the second one.
      //
      // ⚠️ A NEW project, unless the checkout was started FROM a saved one
      // (`bookingFor`) — then that project's requirements led to these packs,
      // and it becomes the booking rather than getting a twin. Never guessed:
      // an undecided project the checkout did not start from is left alone.
      const list = [packs].flat()
      // Frappe, or the partner assigned at payment — see `packImplementerFor`.
      const implementer = this.packImplementerFor
      const saved = this.projects.find((p) => p.id === this.bookingFor && !p.service)
      this.bookingFor = null
      if (saved) {
        Object.assign(saved, {
          service: 'pack',
          packs: list.map((p) => p.value),
          partnerId: implementer.id,
          stage: 'confirmed',
          done: this.company.employees ? ['company'] : [],
          serviceAt: Date.now(),
        })
      } else this.projects = [
        ...this.projects,
        {
          id: `pr-${Date.now()}`,
          // Derived, not typed: this path never asked for a name.
          name: projectName(list, this.company.name || this.viewer.company),
          apps: [],
          // A pack IS its scope, so the project carries no module list of its
          // own — `PackScope` renders what the pack covers. Empty rather than
          // absent so every project has the same shape.
          modules: {},
          service: 'pack',
          // ⚠️ A LIST. See the note on `packs` in the state above.
          packs: list.map((p) => p.value),
          partnerId: implementer.id,
          stage: 'confirmed',
          // The company task is done already if we know the business.
          done: this.company.employees ? ['company'] : [],
          at: Date.now(),
        },
      ]
      // ⚠️ The message goes out whether or not the customer ever opens the
      // inbox — see `bookingThread`.
      //
      // ⚠️ APPENDED to the Frappe thread when there already is one. Frappe is
      // the implementer on every pack, so a second booking lands in the same
      // conversation — and returning the old thread untouched, as the
      // one-partner-per-booking version did, would send Frappe nothing about
      // the packs just bought.
      const project = saved ?? this.projects.at(-1)
      const brief = packBrief(project, list, project.answers ?? this.company)
      const existing = this.threads.find((t) => t.partnerId === implementer.id)
      if (existing) {
        existing.messages.push(...bookingMessages({ packs: list, brief }))
        existing.archived = false
      } else
        this.threads = [...this.threads, bookingThread({ packs: list, brief, partner: implementer })]
      return project.id
    },

    // ── Projects ─────────────────────────────────────────────────────────
    // A project with nothing decided but what it is called and what it covers.
    // This is the door "New project" opens, and the one path that produces a
    // project with no service — every other way in (booking a pack) arrives
    // with the service and the implementer (Frappe) already settled.
    //
    // Returns the id so the caller can navigate straight to it.
    // ⚠️ WITH ITS REQUIREMENTS. A saved project carries what the business
    // needs — the modules, a budget and what it wants built — so its page can
    // recommend packs or custom work, and send the same requirements to
    // partners without asking for them twice.
    // `answers` are the landing's questions as asked for THIS project, kept
    // apart from the account's so a second project can differ from the first.
    createProject({ name, apps, modules, brief, answers }) {
      const id = `pr-${Date.now()}`
      this.projects = [
        ...this.projects,
        {
          id,
          name: name.trim(),
          // Which apps the work is in, independent of the module list — see the
          // ⚠️ on `projects` for why one cannot be derived from the other.
          apps: apps ?? [],
          modules: modules ?? {},
          brief: { ...emptyBrief(), ...brief },
          answers: answers ?? null,
          // The three that are not decided yet, spelled out rather than left
          // off: a project's shape should not depend on how it was made.
          service: null,
          // ⚠️ A DRAFT'S OWN BASKET, seeded with what its answers recommend —
          // the same seeding `seedRecommendedPacks` does for the account.
          packs: recommendedPackValues(answers ?? this.company),
          partnerId: null,
          stage: null,
          done: [],
          at: Date.now(),
        },
      ]
      return id
    },

    // Buying the packs a saved project was recommended: the basket is those
    // packs, and the checkout's booking lands on this project.
    bookPacksFor(id, packValues) {
      this.setPacks(packValues)
      this.bookingFor = id
    },

    // Deciding HOW the work gets done. Sets the spine and drops the project on
    // its first stage — a service with no stage would render a progress bar
    // with nothing lit.
    //
    // ⚠️ Clears `done`. The task keys belong to the spine being left, so
    // carrying them over would tick tasks on the new one at random wherever two
    // spines happen to share a key.
    chooseService(id, service) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      const stages = stagesFor(service)
      if (!stages.length) return
      project.service = service
      project.stage = stages[0].key
      project.done = []
      // ⚠️ When the CLOCK starts, which is not when the project was written
      // down — a validity window runs from the booking. See `windowFor`.
      project.serviceAt = Date.now()
    },

    // Which packs, once a service of 'pack' has been chosen. Separate from
    // `chooseService` because the catalogue is a screen away: you decide you
    // want packs, then you go and pick them.
    selectProjectPacks(id, packValues) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      project.packs = [...packValues]
    },

    // Who is doing the work. The custom spine is the caller that matters — it
    // reaches `matching` with `partnerId` still null and this is what fills it.
    assignPartner(id, partnerId) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      project.partnerId = partnerId
    },

    // ── The demo inbox ───────────────────────────────────────────────────
    // ⚠️ A BROADCAST PRODUCES MORE THAN TWO OUTCOMES, and the seed produced
    // two: quoted, or silent. Real ones also come back declined, and the ones
    // that were quoted go on to be shortlisted or passed — which is the whole
    // range the inbox has states for and had nothing to show them with.
    //
    // ⚠️ IT WRITES THE SAME SHAPES THE PRODUCT WRITES. A decline is
    // `declineMessage`, a shortlist goes through `setBidState` so the company
    // card is appended exactly as it would be in use. A demo assembled by hand
    // can show a state the product cannot reach; this one cannot.
    seedBroadcastVariety(project) {
      const silent = (project.broadcast?.partnerIds ?? []).filter(
        (id) => !(project.bids ?? []).some((b) => b.partnerId === id),
      )
      // ⚠️ ALWAYS LEAVES ONE SILENT. Turning every non-replier into a decline
      // emptied the "Requirements sent" fold, which is the one place the inbox
      // shows a broadcast still running — and a broadcast where every firm has
      // answered one way or the other is exactly what `repliesToBrief` exists
      // to prevent. Two declines where there is room, one where there is not,
      // none where only one partner is quiet.
      silent.slice(0, Math.max(0, Math.min(2, silent.length - 1))).forEach((id, i) => {
        const partner = PARTNERS.find((p) => p.id === id)
        const thread = this.threads.find((t) => t.partnerId === id)
        if (!partner || !thread) return
        thread.messages.push(
          declineMessage(partner, DECLINE_REASONS[i % DECLINE_REASONS.length], Date.now() - (i + 1) * 86400000),
        )
      })

      // One quote shortlisted and one passed on, so the comparison table opens
      // with something in it and the inbox shows both settled states.
      const bids = project.bids ?? []
      if (bids[0] && INTEREST_STEP) this.setBidState(project.id, bids[0].partnerId, 'shortlisted')
      if (bids[1]) this.setBidState(project.id, bids[1].partnerId, 'not-interested')

      // ⚠️ THE CONVERSATION CONTINUES AFTER A SHORTLIST, which is the point of
      // shortlisting — the company card goes out and the two of you start
      // talking. Without this the "Shortlisted" thread ends on the customer's
      // own card, which reads as a gesture nobody answered.
      const first = bids[0] && this.threads.find((t) => t.partnerId === bids[0].partnerId)
      if (first) {
        const partner = PARTNERS.find((p) => p.id === bids[0].partnerId)
        // `setBidState` stamps the share with the real now, which put it AFTER
        // the reply below. Seeded history has to read in order.
        const shared = first.messages.findLast((m) => m.kind === 'company')
        if (shared) shared.at = Date.now() - 3 * 3600 * 1000
        first.messages.push({
          id: `m-sl-${bids[0].partnerId}`,
          from: 'them',
          at: Date.now() - 2 * 3600 * 1000,
          kind: 'text',
          author: repFor(partner?.name ?? ''),
          body: 'Thanks for sharing the details. Could we put half an hour in the diary this week to walk through the warehouse side before we firm up the estimate?',
        })
      }
    },

    // Conversations the client persona has that are NOT the broadcast: Frappe,
    // implementing its pack, somebody it approached directly, and one that
    // went quiet long enough to fall out of the Active tab.
    //
    // ⚠️ THE QUIET ONE IS DATED PAST `INACTIVE_AFTER` rather than flagged. The
    // tab is derived from the last message, so a seed that wants to appear
    // there has to actually be old — which is also what keeps the demo honest
    // when somebody changes the threshold.
    seedClientConversations() {
      const add = (name, messages, extra = {}) => {
        const partner = PARTNERS.find((p) => p.name === name)
        if (!partner || this.threads.some((t) => t.partnerId === partner.id)) return
        this.threads.push({
          id: partner.id,
          partnerId: partner.id,
          startedAt: messages[0]?.at ?? Date.now(),
          ...extra,
          messages,
        })
      }
      const at = (days, hours = 0) => Date.now() - days * 86400000 - hours * 3600 * 1000

      // ⚠️ THE FRAPPE THREAD, not a partner's: the seeded pack is Frappe's to
      // implement, like every pack. Pushed directly rather than through `add`,
      // which resolves a partner by name and Frappe is not in `PARTNERS`.
      const pack = this.projects.find((p) => p.service === 'pack')
      const packBy = implementerFor(pack?.partnerId) ?? FRAPPE_TEAM
      if (pack && !this.threads.some((t) => t.partnerId === packBy.id)) {
        const bought = STARTER_PACKS.filter((sp) => pack.packs.includes(sp.value))
        this.threads.push({
          id: packBy.id,
          partnerId: packBy.id,
          startedAt: at(18),
          messages: [
            { id: 'm-pack-1', from: 'you', at: at(18), kind: 'text', body: bookingGreeting(bought) },
            {
              id: 'm-pack-req',
              from: 'you',
              at: at(18),
              kind: 'packs',
              brief: packBrief(pack, bought, this.company),
            },
            { id: 'm-pack-2', from: 'you', at: at(18), kind: 'company' },
            {
              id: 'm-pack-3',
              from: 'them',
              at: at(17, 20),
              kind: 'text',
              author: repFor(packBy.name),
              body: 'Got it, thanks. Once your Frappe Cloud site is up we can start the import. Is the opening balance data coming from Tally?',
            },
          ],
        })
      }

      add('Korecent', [
        {
          id: 'm-direct-1',
          from: 'you',
          at: at(3),
          kind: 'text',
          body: 'We saw your Shopify case study. Do you take on integration work alongside an implementation somebody else is delivering?',
        },
      ])

      add('ALYF', [
        {
          id: 'm-quiet-1',
          from: 'you',
          at: at(63),
          kind: 'text',
          body: 'Hello — are you taking on European clients with an Indian head office?',
        },
        {
          id: 'm-quiet-2',
          from: 'them',
          at: at(62),
          kind: 'text',
          author: repFor('ALYF'),
          body: 'We do, though the contracting entity would need to be the German one. Let us know if that works and we can go from there.',
        },
      ])
    },

    // Record a task as finished.
    //
    // ⚠️ THE SYSTEM WRITES THIS, NOT THE CUSTOMER, and it was `toggleTask` —
    // called from a checkbox, arguing that somebody's own record should be
    // correctable. That argument loses to a simpler one: a tracker whose state
    // is typed in by the person being tracked is not tracking anything. Every
    // caller is now an action that OBSERVED the thing happen — a dialog
    // confirmed, a code taken, a brief broadcast.
    //
    // One-way and idempotent. There is no un-complete because there is no
    // gesture that could mean one: you cannot un-send a message or un-agree a
    // set of terms, and confirming the same dialog twice must not undo it.
    completeTask(id, taskKey) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.done.includes(taskKey)) return
      project.done = [...project.done, taskKey]
    },

    // The kickoff call: the requested instant (ms), which the task's badge
    // shows and the booking dialog reopens on. Rescheduling replaces it.
    requestKickoff(id, at) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      project.kickoffAt = at.getTime()
      this.completeTask(id, 'kickoff')
    },

    // The pack's last setup task: the site Frappe installs on. Stored on
    // the project, and sharing it is what completes the task.
    shareSiteUrl(id, url) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      project.siteUrl = url.trim()
      this.completeTask(id, 'site-url')
    },

    // Jump to a named stage. The demo switcher's, and deliberately unguarded by
    // the checklist: a reviewer has to be able to see the last stage without
    // ticking their way through twenty tasks to reach it.
    //
    // ⚠️ Does NOT touch `done`. Stepping back and forward through the stages
    // has to leave the same project behind it, or the switcher is destroying
    // the state it exists to let you look at.
    setStage(id, stageKey) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      if (!stagesFor(project.service).some((s) => s.key === stageKey)) return
      project.stage = stageKey
      // ⚠️ ON CUSTOM WORK THE PAGE READS THE PARTNER, NOT THE STAGE: no partner
      // shows the quotes, a partner shows the hired state. So stepping the demo
      // has to move the partner with it, or "Choosing a partner" changes a
      // label and leaves the page on the hired screen.
      if (project.service !== 'custom') return
      if (stageKey === 'choosing') {
        Object.assign(project, { partnerId: null, termsAt: null, liveAt: null, completedAt: null })
      } else if (!project.partnerId) {
        const bids = project.bids ?? []
        const pick = bids.find((b) => b.state === 'shortlisted') ?? bids.find((b) => b.state !== 'not-interested')
        if (pick) Object.assign(project, { partnerId: pick.partnerId, termsAt: Date.now() })
      }
    },

    // The other way a stage moves: forward by one, because the work of this one
    // is finished. Returns the stage it moved TO — null at the end of the spine
    // — so the caller can name where it went without re-reading the store.
    // ⚠️ THE ONLY WAY A PROJECT FINISHES. The last step is working with the
    // partner, and this product cannot see the work end, so the business says
    // so. The public review is asked for here and not before: until the work
    // is done there is nothing to review.
    // A draft's answers and requirements, changed before anything is sent.
    // Refused once the project has started — see `isDraft`.
    updateDraft(id, { name, brief, answers }) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.service) return
      project.name = name.trim()
      project.brief = { ...project.brief, ...brief }
      project.answers = answers
      // New answers, new recommendation: the basket follows them, as it does
      // when the account's answers are edited.
      project.packs = recommendedPackValues(answers)
    },

    // A draft's basket and requirements, changed on its own page. Drafts only.
    toggleDraftPack(id, value) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.service) return
      project.packs = project.packs.includes(value)
        ? project.packs.filter((v) => v !== value)
        : [...project.packs, value]
    },

    updateDraftBrief(id, patch) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.service) return
      project.brief = { ...project.brief, ...patch }
    },

    // Throwing a draft away. Drafts only: a started project has a partner, a
    // payment or a dozen partners' threads hanging off it.
    // Any project's name, draft or started. The name is the business's own
    // label and nothing reads it as an identifier.
    renameProject(id, name) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || !name.trim()) return
      project.name = name.trim()
    },

    deleteDraft(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.service) return false
      this.projects = this.projects.filter((p) => p.id !== id)
      return true
    },

    completeProject(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project || project.completedAt) return
      project.completedAt = Date.now()
      project.liveAt = null
    },

    // ⚠️ THE PARTNER SAYS WHEN THE WORK IS DONE; the business confirms it. A
    // partner moving the customer to Live on their side sets `liveAt`, and the
    // business's project page asks them to confirm. In this prototype the two
    // sides are separate demos, so the Demo menu stands in for the partner.
    markProjectLive(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project?.partnerId || project.completedAt) return
      project.liveAt = Date.now()
    },

    // "Not yet" sends the partner a note in their thread and clears the
    // request. The partner's stage is theirs; nothing here moves it back.
    notLiveYet(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return
      project.liveAt = null
      const thread = this.threads.find((t) => t.partnerId === project.partnerId)
      thread?.messages.push({
        id: `m-notyet-${Date.now()}`,
        from: 'you',
        at: Date.now(),
        kind: 'text',
        body: `${project.name} isn't done yet on our side. We'll confirm once it is.`,
      })
    },

    advanceStage(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return null
      const next = nextStage(project.service, project.stage)
      if (next) project.stage = next.key
      return next
    },

    // The other way a conversation starts: Contact, from anywhere a partner is
    // shown. Chat is NOT downstream of booking — a visitor can have a question
    // long before they are ready to buy a pack, and gating the only way to ask
    // it behind a purchase is backwards.
    //
    // Idempotent by partner, keyed the way every thread is (`thread.id` IS
    // `partner.id`), so a second Contact opens the first conversation rather
    // than an empty one beside it — and Message on a pack project, called with
    // `FRAPPE_TEAM`, opens the booking thread. Returns the id either way, so
    // the caller can navigate to it.
    openThread(partner) {
      const existing = this.threads.find((t) => t.partnerId === partner.id)
      if (existing) return existing.id
      this.threads = [...this.threads, contactThread(partner)]
      return partner.id
    },

    // Appends to the thread and returns nothing: the screen reads the store
    // back rather than being told what it just sent.
    // Archived threads sit under Inactive whatever their age. A flag rather
    // than a delete: the thread is a record of what was said to a partner.
    setArchived(threadId, archived) {
      const thread = this.threads.find((t) => t.id === threadId)
      if (thread) thread.archived = archived
    },

    // `replyTo`: the id of the message this one answers (a quote, from the
    // project page's note). The thread names it above the reply.
    // `projectId`: which project a message is about, when nothing before it
    // says so (a question to a firm before the requirements go).
    sendMessage(threadId, body, replyTo = null, projectId = null) {
      const text = body.trim()
      if (!text) return
      const thread = this.threads.find((t) => t.id === threadId)
      if (!thread) return
      thread.messages.push({
        id: `m-${Date.now()}`,
        from: 'you',
        at: Date.now(),
        kind: 'text',
        body: text,
        ...(replyTo ? { replyTo } : {}),
        ...(projectId ? { projectId } : {}),
      })
    },

    // ⚠️ HELD, NOT SENT. A message from the conversation panel waits
    // `SEND_HOLD_MS` in `outbox`, drawn in the thread as "Sending…" with Undo,
    // then goes out through `sendBrief` / `sendMessage`. The timer lives in the
    // store, so closing the panel doesn't stop the send. A brief carries the
    // note typed with it: one send, one Undo.
    queueMessage({ partnerId, projectId = null, kind = 'text', body = '', replyTo = null }) {
      const id = `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      this.outbox = [...this.outbox, { id, partnerId, projectId, kind, body, replyTo, at: Date.now() }]
      outboxTimers.set(
        id,
        setTimeout(() => {
          outboxTimers.delete(id)
          const entry = this.outbox.find((e) => e.id === id)
          if (!entry) return
          this.outbox = this.outbox.filter((e) => e.id !== id)
          if (entry.kind === 'brief') {
            const threadId = this.sendBrief({ partnerId, projectId })
            if (threadId) this.sendMessage(threadId, entry.body)
          } else {
            // A question to a firm that has no thread yet starts one, with
            // nothing in it but the question.
            let thread = this.threads.find((t) => t.partnerId === partnerId)
            const partner = PARTNERS.find((x) => x.id === partnerId)
            if (!thread && partner) {
              this.threads = [...this.threads, contactThread(partner)]
              thread = this.threads.find((t) => t.partnerId === partnerId)
            }
            if (thread) this.sendMessage(thread.id, entry.body, entry.replyTo, projectId)
          }
        }, SEND_HOLD_MS),
      )
      return id
    },
    // Undo: nothing went out. Returns the entry so the composer can take its
    // text back.
    unsend(id) {
      clearTimeout(outboxTimers.get(id))
      outboxTimers.delete(id)
      const entry = this.outbox.find((e) => e.id === id) ?? null
      this.outbox = this.outbox.filter((e) => e.id !== id)
      return entry
    },

    // ⚠️ A DELETED MESSAGE LEAVES A LINE. Both sides see "You deleted a
    // message" where it was, so a reply to it still makes sense. Only your own
    // text messages: requirements are withdrawn with Not interested, since a
    // partner may already have quoted on them.
    deleteMessage(threadId, messageId) {
      const m = this.threads.find((t) => t.id === threadId)?.messages.find((x) => x.id === messageId)
      if (!m || m.from !== 'you' || m.kind !== 'text') return
      m.deleted = true
      m.body = ''
    },

    // Returns the state it moved TO, so the caller can name which way it went
    // without re-reading the store to find out.
    toggleSaved(id) {
      const next = !this.saved.includes(id)
      this.saved = next ? [...this.saved, id] : this.saved.filter((s) => s !== id)
      return next
    },

    // Logging out is `setAccount('visitor')` plus dropping what the account
    // held. Without the second half the bookmarks stayed filled afterwards —
    // the row was reading a list that no longer belonged to anyone. Returns how
    // many were dropped so the confirmation can say.
    logOut() {
      const cleared = this.saved.length
      this.saved = []
      // Conversations and the projects belong to the account, same as the
      // saved list.
      this.threads = []
      this.projects = []
      outboxTimers.forEach(clearTimeout)
      outboxTimers.clear()
      this.outbox = []
      // An inquiry left open would be a dialog addressed to a partner on behalf
      // of an account that has just stopped existing.
      this.closeInquiry()
      this.setAccount('visitor')
      return cleared
    },

    // The three halves of the gate. `useAuthGate` in `utils/auth.js` is what
    // components call; these are what it and the auth screens use.
    //
    // ⚠️ Holding is deliberately NOT the same step as running. The gate now
    // sends the visitor to a screen of its own, so between the two there is a
    // full navigation: the action has to run once the app is back on the page
    // it interrupted, not while the auth screen is still mounted. See
    // `runPending`.
    holdUntilLogin(action) {
      pendingAction = action ?? null
      this.pendingHeld = Boolean(pendingAction)
    },

    // Run the held action. Called by an auth screen AFTER it has navigated back
    // to `next`, so the action lands on a mounted page and isn't clobbered by
    // the navigation that would otherwise follow it.
    runPending() {
      const action = pendingAction
      pendingAction = null
      this.pendingHeld = false
      action?.()
    },

    // Backing out drops it. An auth screen the visitor left without finishing
    // must not leave an action armed — otherwise signing in from somewhere else
    // an hour later silently saves the partner they walked away from.
    dropPending() {
      pendingAction = null
      this.pendingHeld = false
    },

    // ── The company-details dialog ───────────────────────────────────────
    // ⚠️ DECLINES while an inquiry is on screen, and that guard is the fix for a
    // real stack of two modals. `VerifyPage` runs whatever the gate was holding
    // and then opens this — so a visitor who pressed Contact, signed up and came
    // back got the inquiry dialog with the company questions trapped behind it.
    // Contact asks them itself now — with no project, it opens
    // `NewProjectDialog`, which leads with the company questions when Settings
    // has none — so this one has nothing left to add there.
    //
    // The guard lives here rather than in `VerifyPage` because the rule is about
    // the two dialogs, not about the screen that happened to open them both.
    openCompanyPrompt() {
      if (this.inquiryFor) return
      this.companyPrompt = true
    },
    // ⚠️ Only `saveCompany` should reach this. The dialog has no close button
    // and is not dismissible: partners are matched and packs recommended off
    // these answers, so an account that skipped them is an account nothing can
    // be matched for.
    closeCompanyPrompt() {
      this.companyPrompt = false
    },

    // ── The inquiry dialog ───────────────────────────────────────────────
    // Contact, from anywhere a partner is shown. What it opens depends on
    // whether the account has a project to talk about — the dialog decides
    // that, reading `inquiryProjects`; this only says which partner.
    openInquiry(partnerId, prefill = null) {
      this.inquiryFor = partnerId
      this.inquiryPrefill = prefill
    },
    // ⚠️ The prefill is dropped here and not on open. Clearing it as the dialog
    // opens would clear it before the dialog has read it; leaving it set after
    // the dialog closes would prefill the NEXT partner's inquiry with modules
    // ticked against a rate that is no longer on screen.
    closeInquiry() {
      this.inquiryFor = null
      this.inquiryPrefill = null
    },

    // Contacting one partner: the project's brief, into that partner's thread.
    //
    // ⚠️ THE SAME CARD `broadcastBrief` SENDS, built by the same function, so a
    // firm reached directly reads exactly what a firm reached by broadcast reads
    // — plus the company, because the business chose this firm. See
    // `contactThread`.
    //
    // `brief` is whatever the dialog asked for because the project did not have
    // it yet. It is saved to the project, so the next partner is not asked again.
    //
    // Returns the thread id, which the toast's View needs.
    sendBrief({ partnerId, projectId, brief = null, message = '' }) {
      const partner = PARTNERS.find((p) => p.id === partnerId)
      const project = this.projects.find((p) => p.id === projectId)
      if (!partner || !project) return null

      if (brief) project.brief = pickBrief({ ...this.briefOf(projectId), ...brief })
      this.addToTable(project, partner.id)
      const snapshot = snapshotBrief(
        project,
        this.briefOf(projectId),
        project.answers ?? this.company,
      )

      // ⚠️ Appends to an existing thread rather than starting a second one, the
      // same keying every other writer here uses (`thread.id` IS `partner.id`).
      // Reached from a discovery conversation that never had requirements in it.
      const existing = this.threads.find((t) => t.partnerId === partner.id)
      if (existing) {
        existing.messages.push({
          id: `brief-${Date.now()}`,
          from: 'you',
          at: Date.now(),
          kind: 'brief',
          brief: snapshot,
        })
        // Once per thread: the company is shared, not re-sent with every brief.
        if (!existing.messages.some((m) => m.kind === 'company')) {
          existing.messages.push({
            id: `co-${Date.now()}`,
            from: 'you',
            at: Date.now(),
            kind: 'company',
          })
        }
        if (message.trim()) this.sendMessage(existing.id, message.trim())
        return existing.id
      }

      this.threads = [...this.threads, contactThread(partner, snapshot, message.trim())]
      return partner.id
    },

    // ⚠️ EVERY FIRM WITH THE REQUIREMENTS IS A ROW on the project's table,
    // however they got them: Send on the table, Contact on a profile, or a
    // broadcast. `broadcast.partnerIds` is that list. Before this, a firm
    // reached through Contact was only in Messages. The first send makes a
    // saved project custom work, as a broadcast does.
    addToTable(project, partnerId) {
      const ids = project.broadcast?.partnerIds ?? []
      if (!ids.includes(partnerId)) {
        project.broadcast = { at: project.broadcast?.at ?? Date.now(), partnerIds: [...ids, partnerId] }
      }
      project.bids ??= []
      if (!project.service) {
        project.service = 'custom'
        project.stage = 'choosing'
        project.serviceAt = Date.now()
      }
    },

    // Send on the project's table: held for `SEND_HOLD_MS`, then the same
    // `sendBrief` Contact uses — requirements and company. `onSent` lets the
    // page close its Undo once there is nothing left to undo.
    queueSend(projectId, partnerId, onSent = null) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project || project.sending?.includes(partnerId)) return
      project.sending = [...(project.sending ?? []), partnerId]
      const key = `${projectId}:${partnerId}`
      sendTimers.set(
        key,
        setTimeout(() => {
          sendTimers.delete(key)
          const p = this.projects.find((x) => x.id === projectId)
          if (!p?.sending?.includes(partnerId)) return
          p.sending = p.sending.filter((id) => id !== partnerId)
          this.sendBrief({ partnerId, projectId })
          onSent?.()
        }, SEND_HOLD_MS),
      )
    },

    // ⚠️ HIDING IS NOT "NOT INTERESTED". Any row can be hidden — a suggestion,
    // a firm you're waiting on, a quote — and nothing is sent: it's yours, for
    // "no" or "later", and Restore brings it back. Not interested is the one
    // that tells the firm.
    setHidden(projectId, partnerId, on) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return
      const ids = project.hidden ?? []
      project.hidden = on ? [...new Set([...ids, partnerId])] : ids.filter((id) => id !== partnerId)
    },

    // ⚠️ NOT INTERESTED TELLS THE PARTNER, AS A STATUS LINE. It used to only
    // file the quote away, so the firm kept following up on a project that
    // had moved on. It's an event in the thread — "Northwind isn't taking this
    // forward · over budget" — like the contact-details line, not a message
    // written in the business's voice; only a note it typed goes as one. A
    // quote becomes 'not-interested'; a firm that hasn't quoted goes to
    // `passed`. The reasons stay with the project: why a quote was turned
    // down is what the marketplace learns from.
    sendNotInterested(projectId, partnerId, { reasons = [], note = '' }) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return
      const bid = project.bids?.find((b) => b.partnerId === partnerId)
      if (bid) bid.state = 'not-interested'
      else this.setPassed(projectId, partnerId, true)
      project.notInterested = { ...(project.notInterested ?? {}), [partnerId]: reasons }
      const thread = this.threads.find((t) => t.partnerId === partnerId)
      if (!thread) return
      thread.messages.push({ id: `ni-${Date.now()}`, from: 'you', at: Date.now(), kind: 'not-interested', reasons })
      if (note.trim()) this.sendMessage(thread.id, note.trim())
    },

    // ⚠️ RESTORE UNDOES NOT INTERESTED, AND SAYS SO. The partner was told the
    // business isn't taking it forward, so taking it back is a line in their
    // thread too — "You're taking this forward again" — not a silent flip.
    // A quote goes back to Quotes; a firm that hadn't quoted, back to Waiting.
    restorePassed(projectId, partnerId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return
      const bid = project.bids?.find((b) => b.partnerId === partnerId)
      if (bid) bid.state = 'pending'
      else this.setPassed(projectId, partnerId, false)
      if (project.notInterested?.[partnerId]) {
        const { [partnerId]: _, ...rest } = project.notInterested
        project.notInterested = rest
      }
      const thread = this.threads.find((t) => t.partnerId === partnerId)
      thread?.messages.push({ id: `rs-${Date.now()}`, from: 'you', at: Date.now(), kind: 'restored' })
    },

    cancelSend(projectId, partnerId) {
      const key = `${projectId}:${partnerId}`
      clearTimeout(sendTimers.get(key))
      sendTimers.delete(key)
      const project = this.projects.find((p) => p.id === projectId)
      if (project?.sending) project.sending = project.sending.filter((id) => id !== partnerId)
    },

    // ── Editing sent requirements ────────────────────────────────────────
    // docs/edit-requirements.md. An edit changes the project's requirements
    // and posts the new version to every thread that has them, except partners
    // the business marked Not interested. The old message stays; quotes made
    // before it read as such until their partner answers.
    //
    // The threads that would receive an edit, for the editor's "Goes to all N
    // partners" line and its button.
    requirementsRecipients(projectId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return []
      const passed = new Set((project.bids ?? []).filter((b) => b.state === 'not-interested').map((b) => b.partnerId))
      return this.threads.filter(
        (t) => !passed.has(t.partnerId) && t.messages.some((m) => m.kind === 'brief' && m.brief?.projectId === projectId),
      )
    },

    // Returns null when nothing changed, so the editor can close without
    // posting anything.
    updateRequirements(projectId, patch) {
      const project = this.projects.find((p) => p.id === projectId)
      // Locked while a hire request is out: the partner is answering on these.
      if (!project || project.partnerId || project.hire) return null
      // Apps live on the project, not in the brief, but change with it.
      const before = { ...this.briefOf(projectId), projectApps: [...(project.apps ?? [])] }
      const after = { ...pickBrief({ ...before, ...patch }), projectApps: [...(patch.projectApps ?? before.projectApps)] }
      if (!changedParts(before, after).length) return null

      const startedAt = Date.now()
      const recipients = this.requirementsRecipients(projectId)
      project.brief = pickBrief(after)
      project.apps = after.projectApps
      const company = project.answers ?? this.company
      const next = snapshotBrief(project, after, company)
      let mine = null
      for (const thread of recipients) {
        const prev = thread.messages.findLast((m) => m.kind === 'brief' && m.brief?.projectId === projectId)?.brief
        const msg = updateMessage('you', prev, next)
        thread.messages.push(msg)
        mine ??= msg.id
      }
      project.requirementsUpdatedAt = startedAt
      // The one feedback question, shown once under the business's own event
      // line in whichever thread it lands in.
      if (recipients.length) project.editReasonAsk = { at: startedAt, answered: false }
      return { sent: recipients.length, messageId: mine }
    },

    recordEditReason(projectId, reason) {
      const project = this.projects.find((p) => p.id === projectId)
      if (project?.editReasonAsk) project.editReasonAsk = { ...project.editReasonAsk, answered: true, reason }
    },

    // ⚠️ DEMO ONLY, like `simulateReplies`: partners answering an update.
    // Alternately one confirms its quote and the next sends a new one, so both
    // answers can be seen.
    simulateUpdateReplies(projectId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return 0
      let n = 0
      for (const thread of this.requirementsRecipients(projectId)) {
        if (!awaitingRequote(thread.messages)) continue
        const partner = PARTNERS.find((p) => p.id === thread.partnerId)
        const bid = project.bids?.find((b) => b.partnerId === thread.partnerId)
        if (!partner || !bid) continue
        if (n % 2 === 0) {
          thread.messages.push({ id: `cf-${Date.now()}-${n}`, from: 'them', at: Date.now(), kind: 'confirmed' })
        } else {
          const fresh = { ...bidFor(partner, { country: this.company.country }), state: bid.state }
          Object.assign(bid, fresh)
          thread.messages.push({ ...bidMessage(fresh), at: Date.now() })
        }
        n++
      }
      return n
    },

    // ── The basket ───────────────────────────────────────────────────────
    // What the visitor is buying, by pack value. Set from the recommendation
    // and then edited by hand, and it survives the gate, the two auth screens
    // and the verification step because it lives here rather than in a URL.
    setPacks(values) {
      this.packs = [...new Set(values)]
    },

    // Adding a pack takes out any it overlaps with — Manufacturing includes
    // the core pack, so the two never share a basket. See `packConflicts`.
    togglePack(value) {
      if (this.packs.includes(value)) {
        this.packs = this.packs.filter((v) => v !== value)
        return
      }
      const conflicts = packConflicts(value)
      this.packs = [...this.packs.filter((v) => !conflicts.includes(v)), value]
    },

    // ⚠️ Seeds the basket ONLY IF IT IS EMPTY, which is what makes the
    // recommendation screen safe to revisit. Someone who unticked a pack and
    // pressed Back would otherwise find it ticked again, with the screen
    // insisting on a choice they had already rejected once.
    seedRecommendedPacks() {
      if (this.packs.length) return
      this.packs = recommendedPackValues(this.company)
    },

    // The pack records behind the basket, in catalogue order rather than the
    // order they were ticked — a total that reorders itself as you tick is a
    // total nobody can check.
    packRecords() {
      return STARTER_PACKS.filter((p) => this.packs.includes(p.value))
    },

    // ── The intake ───────────────────────────────────────────────────────
    // What the three questions on the landing page collected. Answered BEFORE
    // there is an account — the whole flow is quiz, recommendation, then
    // sign-up — so this writes a company record with no name on it, and
    // `saveAccount` fills that in later.
    //
    // The segments land where the quiz would have put them, which is the whole
    // point: `matches()` filters on `answers.segments`, so answering here
    // narrows the partner list the same way the old quiz did.
    //
    // ⚠️ ORDER MATTERS. `answer('industry', …)` CLEARS segments — changing the
    // group is meant to drop the choices made under the old one — so the group
    // has to be written first and the segments after it. Reversed, this method
    // would silently throw away everything it just collected.
    //
    // ⚠️ KEEPS THE EXISTING NAME. Someone can go back and change an answer
    // after signing up, and a spread that dropped `name` would quietly empty
    // the sidebar.
    //
    // ⚠️ `narrow: false` SKIPS THE LISTING. Writing the answers into the
    // partner filters is right for the intake — the questions are how the list
    // gets narrowed — and wrong for editing them later from Settings or on the
    // way to contacting one firm, where it shrank the list behind the screen
    // for nothing anyone asked.
    saveCompany(
      { country, countries, employees, segments, apps, appsOther, operations, problems, focus },
      { narrow = true } = {},
    ) {
      this.company = {
        ...this.company,
        country: country ?? '',
        // Every country the business is based in; `country` is the first.
        countries: countries?.length ? [...countries] : [country].filter(Boolean),
        employees,
        segments,
        apps: apps ?? [],
        // What "Something else" meant, when that was picked. Empty otherwise.
        appsOther: appsOther ?? '',
        operations: operations ?? null,
        problems: problems ?? [],
        focus: focus ?? this.company.focus ?? '',
      }
      if (!narrow) return
      const group = INDUSTRIES.find((i) => i.segments.includes(segments?.[0]))
      if (group) this.answer('industry', group.value)
      this.answers.segments = segments ?? []
      // The country answers the partner list's geo filter too — one question,
      // asked once. `toggleGeo` would flip it off if it were already set, so
      // this assigns.
      if (country) this.filters.countries = countries?.length ? [...countries] : [country]
    },

    // The two things sign-up asks that the intake deliberately doesn't: who you
    // are and what the company is called. See the ⚠️ on `company` above.
    saveAccount({ name, company }) {
      this.viewer = { ...this.viewer, name: name.trim(), company: company.trim() }
      this.company = { ...this.company, name: company.trim() }
    },

    // ── Custom implementation ────────────────────────────────────────────
    // The brief, as it is typed. Saved on every change rather than on submit,
    // because the partner count under the filters moves with it and a count
    // that only updates when you press something is a count nobody trusts.
    saveBrief(patch) {
      this.brief = { ...this.brief, ...patch }
    },

    // A custom project exists from the moment there is a brief to put in it —
    // before a partner, before a quote, before anyone has agreed to anything.
    // That is the difference between the two spines: a pack arrives with Frappe
    // implementing it.
    //
    // Idempotent: returns the existing custom project if one is already open,
    // so pressing Continue twice does not produce two.
    startCustomProject() {
      const open = this.projects.find((p) => p.service === 'custom' && !p.partnerId)
      if (open) return open.id
      const id = `pr-${Date.now()}`
      this.projects = [
        ...this.projects,
        {
          id,
          name: projectNameFor(['erpnext'], this.projects.map((p) => p.name)),
          apps: ['erpnext'],
          modules: {},
          service: 'custom',
          packs: [],
          partnerId: null,
          stage: 'choosing',
          done: [],
          at: Date.now(),
          serviceAt: Date.now(),
          // Filled by `broadcastBrief`. Null means the requirements have not
          // gone anywhere yet, which is a different state from "nobody replied".
          broadcast: null,
          bids: [],
        },
      ]
      return id
    },

    // ⚠️ THE ONE ACTION IN THIS APP THAT CONTACTS SEVERAL COMPANIES AT ONCE, so
    // it is the one that has to be exactly as wide as the screen said it was.
    // The list comes from `matchingPartners` — the same function the count
    // under the filters is computed from — rather than from anything recomputed
    // here, because a broadcast that reaches one more firm than the number
    // shown is the worst bug this flow could have.
    //
    // Creates one thread per partner carrying the brief, and seeds the replies
    // that will come back. Not every partner answers; see `repliesToBrief`.
    broadcastBrief(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project) return null
      // ⚠️ THE PROJECT'S OWN REQUIREMENTS when it has them — a project saved
      // from New project — and the account's draft from the recommendation
      // screen otherwise.
      const own = project.brief?.scope ? project.brief : this.brief
      // Likewise the answers: the project's, when it was asked them.
      const company = project.answers ?? this.company
      const partners = matchingPartners(company, own)
      const brief = snapshotBrief(project, own, company)

      const threads = []
      for (const partner of partners) {
        // ⚠️ A broadcast never appends to an existing conversation. Dropping a
        // requirements card into a thread where the two of you were already
        // talking about something else reads as a form letter sent to a friend,
        // which is exactly what it would be.
        if (!this.threads.some((t) => t.partnerId === partner.id)) {
          threads.push(briefThread(partner, brief))
        }
      }
      this.threads = [...this.threads, ...threads]

      // ⚠️ NO REPLIES YET, AND THAT IS THE POINT. This used to seed every bid
      // in the same call, so the project opened one second after Send reading
      // "5 of 8 partners replied" — quotes that arrived before the requirements
      // had finished sending. It is a lie about the thing the whole flow is
      // built around: a brief has to be good BECAUSE you then wait on it.
      //
      // Replies arrive over the following days. In a prototype with no server
      // that means they arrive when a reviewer asks for them — see
      // `simulateReplies`, which the demo switch calls.
      project.broadcast = { at: Date.now(), partnerIds: partners.map((p) => p.id) }
      project.bids = []
      // Sending is what makes a saved project custom work.
      if (!project.service) {
        project.service = 'custom'
        project.stage = 'choosing'
        project.serviceAt = Date.now()
      }
      return { sent: partners.length, partnerIds: project.broadcast.partnerIds }
    },

    // ⚠️ DEMO ONLY, and it is the one action in this store that exists for the
    // reviewer rather than for the customer. Quotes take days; a prototype has
    // no days and no server, so the passage of time is a menu item. See
    // `DemoSwitch`.
    //
    // Everything it does is what a real inbox would do on its own: the partners
    // who answer get a bid, the bid lands as a card in that partner's own
    // thread, and the project's own list is what the comparison table reads.
    // Not every partner replies — see `repliesToBrief`.
    simulateReplies(id) {
      const project = this.projects.find((p) => p.id === id)
      if (!project?.broadcast) return null
      // ⚠️ ONLY FIRMS NOT ASKED BEFORE. Sends now go one at a time, so a firm
      // added after the first replies still gets its turn; one already asked
      // keeps the answer it gave. `repliesToBrief` decides who answers.
      const asked = new Set(project.replied ?? [])
      const fresh = project.broadcast.partnerIds.filter((pid) => !asked.has(pid))
      if (!fresh.length) return null
      project.replied = [...asked, ...fresh]
      // A firm that has the company already — sent from the table or Contact —
      // arrives as shared, the state Share details would have put it in.
      const shared = (pid) =>
        this.threads.find((t) => t.partnerId === pid)?.messages.some((m) => m.kind === 'company')
      const bids = fresh
        .map((pid) => PARTNERS.find((p) => p.id === pid))
        .filter((p) => p && repliesToBrief(p))
        .map((p) => ({
          ...bidFor(p, { country: this.company.country }),
          state: shared(p.id) ? 'shortlisted' : 'pending',
        }))

      for (const bid of bids) {
        const thread = this.threads.find((t) => t.partnerId === bid.partnerId)
        if (thread) thread.messages.push(bidMessage(bid))
      }
      project.bids = [...(project.bids ?? []), ...bids]
      return bids.length
    },

    // Approve a reply, or pass on it.
    //
    // ⚠️ APPROVING IS WHAT SHARES THE COMPANY. Until this runs, a partner has
    // the scope, the budget band and the industry and nothing that identifies
    // the business — so approval is not a formality, it is the moment a
    // stranger learns who you are. The company card is appended to their thread
    // here and nowhere else.
    //
    // ⚠️ PASSING TELLS THE PARTNER NOTHING. No message is sent and no state
    // reaches them. A rejection notice from a business that never spoke to you
    // is worse than silence, and the partner has lost nothing but the hour they
    // chose to spend on a brief they could see the size of.
    // Not interested in a firm that hasn't quoted yet. Kept apart from the bids
    // (a bid is a quote), so the firm can still quote; the list files it under
    // Not interested until it's restored.
    setPassed(projectId, partnerId, on) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return
      const passed = new Set(project.passed ?? [])
      on ? passed.add(partnerId) : passed.delete(partnerId)
      project.passed = [...passed]
    },

    setBidState(projectId, partnerId, state) {
      const project = this.projects.find((p) => p.id === projectId)
      const bid = project?.bids?.find((b) => b.partnerId === partnerId)
      if (!bid) return
      const wasShortlisted = bid.state === 'shortlisted'
      bid.state = state
      if (state !== 'shortlisted' || wasShortlisted) return
      const thread = this.threads.find((t) => t.partnerId === partnerId)
      if (thread) thread.messages.push({ id: `c-${Date.now()}`, from: 'you', at: Date.now(), kind: 'company' })
    },

    // ⚠️ SHORTLISTING IS NOT CHOOSING. Several bids can be shortlisted — that is
    // how the comparison table gets more than one row — and this is the
    // separate, later gesture that ends the stage. The two were one action in
    // the first version and it forced a decision at the moment someone was
    // still gathering information.
    //
    // `why` is the one-tap reason, kept beside the project because it is
    // feedback about the marketplace rather than about the partner.
    // ⚠️ HIRING RECORDS THE TERMS, because agreeing them is what hiring is —
    // `HirePartnerDialog` collects the agreement before this runs, and there is
    // no route to here that skips it. It used to be a separate `agree-terms`
    // task ticked afterwards, which asked somebody to agree the terms of an
    // engagement they had already entered.
    choosePartner(projectId, partnerId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return
      project.partnerId = partnerId
      project.termsAt = Date.now()
    },

    // ── The hire request (as on staging) ─────────────────────────────────────
    // ⚠️ HIRE ASKS, THE PARTNER ANSWERS. Hire agrees the terms and sends a
    // request: the project waits (`project.hire`) until the partner accepts
    // or declines, the business cancels, or it expires after
    // `HIRE_REQUEST_DAYS`. Only then is anyone hired. One request at a time.
    // The request is a card in the thread; its `status` follows the answer,
    // and each ending posts a line. `project.hireNotice` is the decline or
    // expiry the business hasn't dismissed yet.
    sendHireRequest(projectId, partnerId) {
      const project = this.projects.find((p) => p.id === projectId)
      const bid = project?.bids?.find((b) => b.partnerId === partnerId)
      if (!project || !bid || project.partnerId || project.hire) return
      // Hiring shares your details: a request from a quote that never had
      // them shares them first, so the firm knows who is asking.
      if (bid.state !== 'shortlisted') this.setBidState(projectId, partnerId, 'shortlisted')
      const at = Date.now()
      project.hire = { partnerId, at }
      project.hireNotice = null
      this.threadFor(partnerId)?.messages.push({
        id: `hr-${at}`,
        from: 'you',
        at,
        kind: 'hire-request',
        status: 'waiting',
        request: { projectId, project: project.name, price: bid.price, weeks: bid.weeks },
      })
    },
    // The partner's answer. Demo only on this side: the partner answers on
    // their own lead. Accepting hires them and moves the project on.
    answerHireRequest(projectId, accept, reason = '') {
      const project = this.projects.find((p) => p.id === projectId)
      const partnerId = project?.hire?.partnerId
      if (!partnerId) return
      const partner = PARTNERS.find((p) => p.id === partnerId)
      const lineId = this.endHireRequest(project, accept ? 'accepted' : 'declined', reason)
      if (accept) {
        this.choosePartner(projectId, partnerId)
        this.advanceStage(projectId)
        // Shown once, the next time the project is open: the hire's moment.
        project.celebrateHire = true
        notify('business', { from: partner, action: 'accepted your hire request for', target: project.name, route: `/connect/projects/${projectId}` })
      } else {
        const bid = project.bids?.find((b) => b.partnerId === partnerId)
        if (bid) bid.hireDeclined = { reason, at: Date.now(), lineId }
        project.hireNotice = { kind: 'declined', partnerId, reason }
        notify('business', { from: partner, action: 'declined your hire request for', target: project.name, route: `/connect/projects/${projectId}` })
      }
    },
    cancelHireRequest(projectId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (project?.hire) this.endHireRequest(project, 'cancelled')
    },
    // Demo only: nothing here runs over days.
    expireHireRequest(projectId) {
      const project = this.projects.find((p) => p.id === projectId)
      const partnerId = project?.hire?.partnerId
      if (!partnerId) return
      this.endHireRequest(project, 'expired')
      project.hireNotice = { kind: 'expired', partnerId }
      notify('business', {
        from: PARTNERS.find((p) => p.id === partnerId),
        action: `didn’t answer in ${HIRE_REQUEST_DAYS} days, so your hire request for`,
        target: `${project.name} was withdrawn`,
        route: `/connect/projects/${projectId}`,
      })
    },
    endHireRequest(project, status, reason = '') {
      const thread = this.threadFor(project.hire.partnerId)
      const card = thread?.messages.findLast((m) => m.kind === 'hire-request' && m.status === 'waiting')
      if (card) Object.assign(card, { status, reason })
      const id = `hr-${status}-${Date.now()}`
      thread?.messages.push({ id, from: status === 'cancelled' ? 'you' : 'them', at: Date.now(), kind: `hire-${status}`, reason, project: project.name })
      project.hire = null
      return id
    },
    dismissHireNotice(projectId) {
      const project = this.projects.find((p) => p.id === projectId)
      if (project) project.hireNotice = null
    },
    threadFor(partnerId) {
      return this.threads.find((t) => t.partnerId === partnerId) ?? null
    },

    // ⚠️ SEPARATE FROM THE HIRE, and it has to be: the hire is a commitment and
    // this is one tap of optional feedback about it. Folding the reason into
    // `choosePartner` made the argument the dialog now makes with its two steps
    // — that dropping out of the question must not cost you the partner.
    setChooseReason(projectId, why) {
      const project = this.projects.find((p) => p.id === projectId)
      if (project) project.chooseReason = why
    },

    // ── Feedback ─────────────────────────────────────────────────────────
    // ⚠️ ASKED TWICE IN A PROJECT'S LIFE AND NOT MORE. Once when a partner is
    // chosen (why that one — a tap, stored above) and once at go-live (a rating
    // and a sentence, published). A product that asks after every stage stops
    // being answered by the stage that matters.
    // Was the recommendation right? One tap, and a field only if the answer is
    // no — there is nothing to learn from somebody who agrees, and asking them
    // to explain it is how a yes/no becomes a form people skip.
    recordRecoFeedback(ok, note = '') {
      this.recoFeedback = { ok, note: note.trim() }
    },

    // ⚠️ A LIST, NOT A FIELD, and it never replaces. The other two feedback
    // records are about one thing each — a project's partner, the current
    // recommendation — so writing over the previous answer is right for them.
    // This one is unprompted and repeatable: somebody who says two things a
    // week apart said two things, and keeping only the second would throw away
    // the one that was bothering them first.
    //
    // `route` is recorded rather than asked for. "Which page were you on?" is a
    // question the product can answer itself, and it is what turns "this is
    // confusing" from noise into a defect report.
    recordProductFeedback({ text, route }) {
      const body = (text ?? '').trim()
      if (!body) return
      this.productFeedback = [...this.productFeedback, { text: body, route, at: Date.now() }]
    },

    // Publishing a review: the viewer's, replacing any earlier one of theirs
    // for this partner.
    publishReview({ partnerId, projectId = null, stars, recommend, text }) {
      const author = { name: this.viewer.name, company: this.viewer.company, email: this.viewer.email }
      const earlier = this.myReviewOf(partnerId)
      const review = {
        id: earlier?.id ?? `rv-${Date.now()}`,
        partnerId,
        projectId: projectId ?? earlier?.projectId ?? null,
        author,
        stars,
        recommend: recommend ?? null,
        text: text.trim(),
        at: Date.now(),
      }
      this.writtenReviews = [review, ...this.writtenReviews.filter((r) => r.id !== review.id)]
      return review
    },

    // What the two auth FORMS record. Neither signs anyone in: the code comes
    // back on the verify screen, and `completeLogin` is that screen's. Recorded
    // early all the same, so verify can name the address it sent a code to.
    //
    // Sign-up collected a name, an address and a country. All three replace the
    // seeded demo viewer, because a form that asks who you are and then shows
    // you someone else's name reads as the answers having been discarded.
    //
    // The country lands in `filters.countries`, the granular half of the geo
    // dimension — the same field the quiz's India chip writes through
    // `toggleGeo`, so an answer given here arrives at the listing ticked under
    // its region with nothing to translate. It replaces rather than appends:
    // this is where the business IS, not a filter they are widening.
    //
    // `regionInferred` clears for the same reason `toggleGeo` clears it — the
    // location was a guess until someone confirmed it, and confirming it is
    // exactly what this screen did.
    // ⚠️ COMPANY NAME, NOT COUNTRY. This form used to ask where you are, back
    // when sign-up was the first thing that happened; the intake asks that now,
    // on the landing page, because the answer changes the recommendation and
    // the recommendation comes first.
    //
    // ⚠️ WHY THE COMPANY NAME IS ASKED HERE AND NOT IN THE INTAKE. The intake
    // holds to one rule — every question in it changes the recommendation — and
    // a company's name changes nothing about which packs fit. It is needed at
    // exactly two later moments: the invoice, and the point where a custom bid
    // is approved and the partner learns who they are talking to. Both are
    // after this screen, so one ask here covers both, and the first ten seconds
    // of the funnel stay about the business rather than about paperwork.
    signUp({ name, email, company, country }) {
      this.viewer = { ...this.viewer, name, email }
      if (company) this.saveAccount({ name, company })
      // Sets pricing and the partner pool, as the intake's country does.
      if (country) {
        this.company = { ...this.company, country }
        this.filters.countries = [country]
      }
    },

    // Logging in knows only the address. The name stays whatever the store
    // already holds — a real build reads it back from the account, and deriving
    // one from the email would be a guess dressed up as a fact.
    logIn({ email }) {
      this.viewer = { ...this.viewer, email }
    },

    // ⚠️ Signs the visitor in and nothing else. Called by the VERIFY screen,
    // once the code is back — not by either form. It does NOT run the held
    // action either; `runPending` does, once the caller has navigated.
    completeLogin() {
      this.setAccount('client')
    },

    answer(key, value) {
      this.answers[key] = value
      if (key === 'region') this.regionInferred = false
      // Changing industry drops the segments picked under the old one — they
      // belong to a group that is no longer the answer.
      if (key === 'industry') this.answers.segments = []
    },
    // Region only: flip one region in or out of the answer. The chips in the
    // quiz are toggles, so this keeps the add/remove logic in one place instead
    // of rebuilding the array at three call sites.
    toggleRegion(value) {
      const current = this.answers.region
      this.answer(
        'region',
        current.includes(value) ? current.filter((r) => r !== value) : [...current, value],
      )
    },
    // One geo chip, either granularity — takes a `GEO_CHOICES` entry and routes
    // it to the half of the dimension it belongs to. The quiz asks India as a
    // country and the five regions as regions (see `data/quiz.js`), and the
    // results filter reads the union of both fields, so a country answered here
    // arrives there ticked under its region with nothing to translate.
    toggleGeo(choice) {
      if (!choice.country) return this.toggleRegion(choice.region)
      const current = this.filters.countries
      this.filters.countries = current.includes(choice.country)
        ? current.filter((c) => c !== choice.country)
        : [...current, choice.country]
      // Same clearing `answer('region', …)` does for the region half: whichever
      // way the question is answered, it stops being an inferred answer.
      this.regionInferred = false
    },
    skip(key) {
      this.answers[key] = key === 'region' || key === 'segments' ? [] : null
      // The geo question holds a country as well as a region, so skipping it has
      // to drop both halves — otherwise the India seeded from inferred location
      // survives a deliberate "no preference" and the listing arrives filtered
      // by an answer the visitor declined to give.
      if (key === 'region') this.filters.countries = []
      if (key === 'industry') this.answers.segments = []
    },
    // Called when the quiz mounts: seeds the geo answer from "where we think you
    // are" so the question costs a confirmation instead of a decision. Never
    // overwrites a real choice — and it checks BOTH halves for one, because
    // either can hold the answer.
    //
    // ⚠️ The question this pre-answers is "where can your partner be based?",
    // not "where are you?" — so the seed is a DEFAULT (start near me, widen from
    // there), not a guess at a fact about the visitor. That's what makes getting
    // it wrong cheap: an unwanted region is one chip to untick, where a wrong
    // answer to a question ABOUT them would read as the app being confidently
    // mistaken.
    seedInferredGeo() {
      if (this.answers.region.length || this.filters.countries.length) return
      const { region, country } = this.inferredGeo
      if (country) this.filters.countries = [country]
      else this.answers.region = [region]
      this.regionInferred = true
    },
    reset() {
      this.answers = emptyAnswers()
      this.regionInferred = false
      this.filters = emptyFilters()
    },

  },
})
