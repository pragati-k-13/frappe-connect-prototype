<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Avatar, Button, Dialog, Dropdown, ScrollArea, Tooltip } from 'frappe-ui'
import { CommentKit, commentToolbar, Editor, EditorContent, EditorFixedMenu } from 'frappe-ui/editor'
import IconSend from '~icons/lucide/send'
import { PARTNERS } from '../data/partners'
import { logoFor } from '../data/logos'
import { changeLine, isUpdate } from '../data/messages'
import DescriptionText from './DescriptionText.vue'
import { HIRE_REQUEST_DAYS, useConnectStore } from '../stores/connect'
import { askCancelHire } from '../lib/cancelHire'

// One partner's conversation, beside the project's quotes (the shell's panel
// slot — see `aside.md`, "Opened from a row"). Opened by Message or by a
// quote's note; the note opens it at the quote with a reply to it started.
//
// ⚠️ A VIEW OF THE SAME THREAD the Messages page shows, not a second inbox:
// what's sent here is in Messages, and "Open in Messages" goes there. It draws
// the thread the Messages page's way — every message on the left under a name,
// no bubbles, a centred line for events — in the panel's narrower measure.
//
// Header, then the quote pinned under it (price, weeks and Hire, so the
// decision is in reach while you talk), then the thread, then the Messages
// page's own composer.
const props = defineProps({
  project: { type: Object, required: true },
  partnerId: { type: String, required: true },
  // Opened from the note: start a reply to the quote.
  reply: { type: Boolean, default: false },
  // Opened from a declined hire's reason: the message to open at.
  focus: { type: String, default: null },
})
// `requirements`: open the project's requirements. `read-brief`: open what one
// sent message carried, `{ brief, previous }`.
const emit = defineEmits(['close', 'hire', 'requirements', 'read-brief'])

const store = useConnectStore()
const router = useRouter()

const partner = computed(() => PARTNERS.find((p) => p.id === props.partnerId) ?? null)
const thread = computed(() => store.threads.find((t) => t.partnerId === props.partnerId) ?? null)
const messages = computed(() => thread.value?.messages ?? [])
const bid = computed(() => props.project.bids?.find((b) => b.partnerId === props.partnerId) ?? null)
// Hire only while the quote is live: not after a no, and not once someone is hired.
const canHire = computed(() => Boolean(bid.value && bid.value.state !== 'not-interested' && !props.project.partnerId && !props.project.hire))

const time = (at) => {
  const d = new Date(at)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
// A centred day line where the day changes: "Today", "Yesterday", or the
// weekday within a week, then the date.
const dayOf = (at) => new Date(at).toDateString()
const dayLabel = (at) => {
  const d = new Date(at)
  const days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString('en-US', { weekday: 'long' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// ⚠️ ONE THREAD PER FIRM, ACROSS PROJECTS. A message belongs to the project of
// the latest requirements before it (a quote has no project of its own); talk
// before any requirements belongs to none, unless it was sent from this panel,
// which marks the project on the message. Whatever isn't this project's is
// folded under one line, so another project's quote can't read as this one's.
const ownerOf = computed(() => {
  let cur = null
  return messages.value.map((m) => {
    if (m.kind === 'brief' && m.brief?.projectId) cur = m.brief.projectId
    else if (m.projectId) cur = m.projectId
    return cur
  })
})
const unfolded = ref(new Set())
const toggleFold = (key) => {
  const next = new Set(unfolded.value)
  next.has(key) ? next.delete(key) : next.add(key)
  unfolded.value = next
}
// The other project's name, in a divider. This project isn't named: the page
// title already is.
const foldLabel = (owner) => (owner && store.projects.find((p) => p.id === owner)?.name) || 'Earlier messages'
const rows = computed(() => {
  const out = []
  const owners = ownerOf.value
  let shownDay = null
  let fold = null
  messages.value.forEach((m, i) => {
    const owner = owners[i]
    if (owner !== props.project.id) {
      if (!fold || fold.owner !== owner) {
        fold = { type: 'fold', key: `fold-${m.id}`, owner, label: foldLabel(owner) }
        fold.open = unfolded.value.has(fold.key)
        out.push(fold)
        shownDay = null
      }
      if (!fold.open) return
    } else if (fold) {
      // A fold ends in a rule: under its line when closed, under its messages
      // when open, so the rule always marks where this project's start.
      out.push({ type: 'rule', key: `rule-${m.id}` })
      fold = null
      shownDay = null
    }
    const day = dayOf(m.at)
    out.push({ type: 'message', key: m.id, m, newDay: day !== shownDay })
    shownDay = day
  })
  // A fold at the end gets its rule only once something of this project's
  // follows it: a message still sending.
  if (fold && outbox.value.length) out.push({ type: 'rule', key: `rule-${fold.key}` })
  return out
})

const authorOf = (m) => (m.from === 'you' ? 'You' : (m.author ?? partner.value?.name ?? ''))
// Events read as a centred line, the Messages page's way.
const EVENT = {
  'not-interested': () => "You're not taking this forward",
  restored: () => "You're taking this forward again",
  confirmed: () => `${partner.value?.name} confirmed their quote`,
  company: () => 'You shared your company details',
  // How a hire request ended. See `sendHireRequest`.
  'hire-accepted': (m) => `${partner.value?.name} accepted the hire for ${m.project}`,
  'hire-declined': (m) => `${partner.value?.name} declined the hire for ${m.project}: “${m.reason}”`,
  'hire-cancelled': (m) => `You cancelled the hire request for ${m.project}`,
  'hire-expired': () => `${partner.value?.name} didn’t answer in ${HIRE_REQUEST_DAYS} days, so the hire request was withdrawn`,
}
// The request card's last line: where it stands.
// While it waits: how it ended is said once, by the line under it.
const hireStatus = () => `Waiting for ${partner.value?.name} to accept your hire request`
const quotedOf = (id) => messages.value.find((m) => m.id === id) ?? null

// ── Scrolling, the ring, the reply ──────────────────────────────────────────
const feed = ref(null)
const viewport = () => feed.value?.$el?.querySelector('[data-reka-scroll-area-viewport]') ?? null
const toBottom = () => nextTick(() => {
  const vp = viewport()
  if (vp) vp.scrollTop = vp.scrollHeight
})
const flashed = ref(null)
const scrollToMessage = (id) => {
  const vp = viewport()
  const el = vp?.querySelector(`[data-message="${id}"]`)
  if (!vp || !el) return
  vp.scrollTop += el.getBoundingClientRect().top - vp.getBoundingClientRect().top - vp.clientHeight / 3
  flashed.value = id
  setTimeout(() => flashed.value === id && (flashed.value = null), 1600)
}

const draft = ref('')
const composer = ref(null)
const replyTo = ref(null)
const EXTENSIONS = [CommentKit.configure({ image: false, video: false, attachment: false, table: false })]

const open = () => {
  replyTo.value = null
  draft.value = ''
  attached.value = true
  if (props.focus) {
    nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => scrollToMessage(props.focus))))
    return
  }
  const quote = props.reply
    ? messages.value.findLast((m, i) => m.kind === 'bid' && ownerOf.value[i] === props.project.id)
    : null
  if (!quote) return toBottom()
  replyTo.value = quote
  // Focus before the first paint (the composer's toolbar row is already open
  // while a reply is started), then scroll once the height has settled.
  nextTick(() => {
    composer.value?.editor?.commands?.focus?.()
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToMessage(quote.id)))
  })
}
onMounted(open)
watch(() => [props.partnerId, props.reply], open)

// Enter sends, Shift+Enter breaks the line — the Messages page's handler.
const onKey = (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  e.stopPropagation()
  send()
}
// ⚠️ NOT SENT YET: a suggested firm opened from its card has no requirements,
// so they open attached in the composer, the way a file waits in an email, and
// the note typed there goes with them. Removing them (×) leaves an ordinary
// message, for a question first; the toolbar's file icon attaches them again.
const outbox = computed(() => store.outbox.filter((e) => e.partnerId === props.partnerId))
const notSent = computed(
  () =>
    !messages.value.some((m) => m.kind === 'brief' && m.brief?.projectId === props.project.id) &&
    !outbox.value.some((e) => e.kind === 'brief' && e.projectId === props.project.id),
)
const attached = ref(true)
const withRequirements = computed(() => notSent.value && attached.value)
const draftBrief = computed(() => store.briefOf(props.project.id) ?? {})
// The chip shows how the description starts: the header beside the panel
// already shows the apps, budget and timeline.
const draftLine = computed(() => (draftBrief.value.scope ?? '').trim().split('\n')[0])

// ⚠️ HELD FOR UNDO, ON THE MESSAGE. Every send waits in the store's outbox
// for a few seconds, drawn below as "Sending… · Undo" in the message's line. Undo puts
// the text back in the composer, and a draft's requirements back as the
// attachment. See `queueMessage`.
const send = () => {
  const empty = composer.value?.isEmpty
  const brief = withRequirements.value
  if (!brief && empty) return
  store.queueMessage({
    partnerId: props.partnerId,
    projectId: props.project.id,
    kind: brief ? 'brief' : 'text',
    body: empty ? '' : draft.value,
    replyTo: brief ? null : (replyTo.value?.id ?? null),
  })
  draft.value = ''
  replyTo.value = null
  toBottom()
}
const undo = (id) => {
  const entry = store.unsend(id)
  if (entry?.kind === 'brief') attached.value = true
  if (entry?.body && composer.value?.isEmpty) draft.value = entry.body
  nextTick(() => composer.value?.editor?.commands?.focus?.('end'))
}

// Delete: your own text messages, confirmed because it can't be undone.
const deleting = ref(null)
const messageMenu = (m) => [
  { label: 'Delete message', icon: 'lucide-trash-2', theme: 'red', onClick: () => (deleting.value = m) },
]
const confirmDelete = () => {
  if (thread.value && deleting.value) store.deleteMessage(thread.value.id, deleting.value.id)
  deleting.value = null
}

const openInMessages = () => router.push({ name: 'messages', query: { thread: thread.value?.id ?? props.partnerId } })
</script>

<template>
  <!-- Header: who, on one 48px line like the page's top bar. No city or
       rating: the card beside the panel shows them. "Open in Messages" and close. -->
  <div class="flex h-12 shrink-0 items-center gap-2 border-b border-outline-gray-1 px-4">
    <Avatar
      :image="logoFor(partnerId)"
      :label="partner?.name"
      size="md"
      shape="square"
      class="fc-logo-avatar fc-logo-tint shrink-0"
    />
    <p class="min-w-0 flex-1 truncate text-base-semibold text-ink-gray-8">{{ partner?.name }}</p>
    <Tooltip text="Open in Messages">
      <Button variant="ghost" icon="lucide-external-link" aria-label="Open in Messages" @click="openInMessages" />
    </Tooltip>
    <Button variant="ghost" icon="lucide-x" aria-label="Close" @click="emit('close')" />
  </div>

  <!-- The quote, pinned: the decision stays in reach while you talk. Hire is
       subtle: the card beside the panel has the page's one solid Hire. -->
  <div v-if="bid" class="flex shrink-0 items-center gap-2 border-b border-outline-gray-1 px-4 py-2.5">
    <span class="text-base font-semibold tabular-nums text-ink-gray-8">{{ bid.price }}</span>
    <span class="text-p-sm tabular-nums text-ink-gray-6">{{ bid.weeks }} weeks</span>
    <span class="flex-1" />
    <Button v-if="canHire" variant="subtle" label="Hire" @click="emit('hire', partner)" />
  </div>

  <!-- The thread. -->
  <ScrollArea ref="feed" class="min-h-0 flex-1">
    <div class="px-4 pb-6 pt-4">
      <p v-if="!messages.length && !outbox.length && !withRequirements" class="py-10 text-center text-p-sm text-ink-gray-5">No messages yet</p>
      <template v-for="r in rows" :key="r.key">
        <!-- Another project's messages, folded under a line that names it. The
             rule below (`rule`) separates them from this project's. -->
        <p v-if="r.type === 'fold'" class="mt-4 text-center text-p-sm text-ink-gray-5 first:mt-0">
          {{ r.label }} ·
          <button
            type="button"
            class="text-ink-gray-7 underline underline-offset-2 hover:text-ink-gray-8"
            :aria-expanded="r.open"
            @click="toggleFold(r.key)"
          >{{ r.open ? 'Hide' : 'Show' }}</button>
        </p>
        <div v-else-if="r.type === 'rule'" class="mt-4 border-t border-outline-gray-2" aria-hidden="true" />

        <template v-else>
          <p v-if="r.newDay" class="mb-1 mt-5 text-center text-p-sm text-ink-gray-5 first:mt-0">{{ dayLabel(r.m.at) }}</p>

          <!-- An update is an event, said the way Messages says it; the
               message under it is what was sent. -->
          <p v-if="isUpdate(r.m)" class="mt-4 text-pretty text-center text-p-sm text-ink-gray-5">
            You updated the requirements · {{ changeLine(r.m) }} · {{ time(r.m.at) }}
          </p>

          <p v-if="r.m.deleted" class="mt-4 text-center text-p-sm text-ink-gray-5">
            You deleted a message · {{ time(r.m.at) }}
          </p>

          <p
            v-else-if="EVENT[r.m.kind]"
            class="mt-4 text-pretty rounded-3 text-center text-p-sm text-ink-gray-5 transition-shadow duration-500"
            :class="flashed === r.m.id ? 'fc-flash' : ''"
            :data-message="r.m.id"
          >
            {{ EVENT[r.m.kind](r.m) }} · {{ time(r.m.at) }}
          </p>

          <div v-else class="group/msg mt-4 flex items-start gap-2.5" :data-message="r.m.id">
            <Avatar v-if="r.m.from === 'you'" :label="store.viewer.name" size="md" class="mt-0.5 shrink-0" />
            <Avatar
              v-else
              :image="logoFor(partnerId)"
              :label="partner?.name"
              size="md"
              shape="square"
              class="fc-logo-avatar mt-0.5 shrink-0"
            />
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-baseline gap-x-1.5 text-p-sm">
                <span class="font-medium text-ink-gray-8">{{ authorOf(r.m) }}</span>
                <span class="text-ink-gray-5">·</span>
                <span class="text-ink-gray-5">{{ time(r.m.at) }}</span>
              </p>

              <!-- Requirements: what the business wrote is the message, as on
                   Messages; the values they picked are one press away. -->
              <template v-if="r.m.kind === 'brief'">
                <DescriptionText
                  v-if="r.m.brief?.scope"
                  class="mt-1"
                  :text="r.m.brief.scope"
                  :prev="r.m.prev?.scope ?? null"
                  :rewritten="r.m.rewritten"
                />
                <Button
                  class="mt-2"
                  variant="subtle"
                  size="sm"
                  icon-left="lucide-file-text"
                  label="Requirements"
                  @click="emit('read-brief', { brief: r.m.brief, previous: r.m.prev ?? null })"
                />
              </template>

              <!-- The quote, ringed for a moment when the panel opens at it. -->
              <div
                v-else-if="r.m.kind === 'bid'"
                class="mt-1.5 rounded-5 p-3 shadow-sm transition-shadow duration-500"
                :class="flashed === r.m.id ? 'fc-flash' : ''"
              >
                <p class="flex flex-wrap items-baseline gap-x-2">
                  <span class="text-base font-semibold tabular-nums text-ink-gray-8">{{ r.m.bid.price }}</span>
                  <span class="text-p-sm text-ink-gray-6">about {{ r.m.bid.weeks }} weeks</span>
                </p>
                <p class="mt-1.5 text-p-base leading-relaxed text-ink-gray-6">{{ r.m.bid.note }}</p>
              </div>

              <!-- The hire request you sent, and where it stands. -->
              <div v-else-if="r.m.kind === 'hire-request'" class="mt-1.5 rounded-5 border border-outline-gray-2 p-3">
                <p class="text-p-sm text-ink-gray-6">Hire request</p>
                <p class="mt-0.5 text-base font-medium text-ink-gray-8">{{ r.m.request.project }}</p>
                <p class="text-p-sm tabular-nums text-ink-gray-6">{{ r.m.request.price }} · {{ r.m.request.weeks }} weeks</p>
                <template v-if="r.m.status === 'waiting'">
                  <p class="mt-2 text-p-sm text-ink-gray-7">{{ hireStatus(r.m) }}</p>
                  <!-- Cancel where the request is, at the card's foot. -->
                  <Button class="mt-3" size="sm" label="Cancel request" @click="askCancelHire(store, project.id, partner?.name)" />
                </template>
              </div>

              <p v-else-if="r.m.kind === 'decline'" class="mt-1 text-p-base text-ink-gray-7">
                Passed on this<template v-if="r.m.reason"> · {{ r.m.reason }}</template>
              </p>

              <p v-else-if="r.m.kind === 'call'" class="mt-1 text-p-base text-ink-gray-7">
                {{ r.m.when ? 'Scheduled an introduction call' : 'Requested an introduction call' }}
              </p>

              <template v-else-if="r.m.kind === 'text'">
                <button
                  v-if="quotedOf(r.m.replyTo)"
                  type="button"
                  class="mt-1 inline-flex items-center gap-1.5 text-p-sm text-ink-gray-5 hover:text-ink-gray-7"
                  @click="scrollToMessage(r.m.replyTo)"
                >
                  <span class="lucide-reply size-4 shrink-0" aria-hidden="true" />
                  Replying to the quote · {{ quotedOf(r.m.replyTo).bid.price }}
                </button>
                <!-- `v-html`: the composer writes HTML; see the note on Messages. -->
                <div class="fc-message mt-1 text-p-base text-ink-gray-8" v-html="r.m.body" />
              </template>
            </div>
            <!-- Your own messages can be deleted. Shown on hover or focus, and
                 kept while its menu is open. -->
            <div
              v-if="r.m.from === 'you' && r.m.kind === 'text'"
              class="shrink-0 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/msg:opacity-100 has-[[data-state=open]]:opacity-100"
            >
              <Dropdown :options="messageMenu(r.m)" align="end">
                <Button variant="ghost" size="sm" icon="lucide-ellipsis" aria-label="Message actions" />
              </Dropdown>
            </div>
          </div>
        </template>
      </template>

      <!-- Sending: still in the outbox, so nothing has reached the firm. Undo
           sits on the message, in place of a toast. -->
      <div v-for="e in outbox" :key="e.id" class="mt-4 flex items-start gap-2.5">
        <Avatar :label="store.viewer.name" size="md" class="mt-0.5 shrink-0" />
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-baseline gap-x-1.5 text-p-sm">
            <span class="font-medium text-ink-gray-8">You</span>
            <span class="text-ink-gray-5">·</span>
            <span class="text-ink-gray-5">Sending…</span>
            <span class="text-ink-gray-5">·</span>
            <!-- Undo sits with the status it undoes, as a link like the fold's Show. -->
            <button
              type="button"
              class="text-ink-gray-7 underline underline-offset-2 hover:text-ink-gray-8"
              @click="undo(e.id)"
            >Undo</button>
          </p>
          <template v-if="e.kind === 'brief'">
            <DescriptionText v-if="draftBrief.scope" class="mt-1" :text="draftBrief.scope" />
            <Button
              class="mt-2"
              variant="subtle"
              size="sm"
              icon-left="lucide-file-text"
              label="Requirements"
              @click="emit('requirements')"
            />
          </template>
          <div v-if="e.body" class="fc-message text-p-base text-ink-gray-8" :class="e.kind === 'brief' ? 'mt-3' : 'mt-1'" v-html="e.body" />
        </div>
      </div>
    </div>
  </ScrollArea>

  <!-- The Messages page's composer, as it is there. -->
  <div class="shrink-0 px-4 pb-4 pt-1">
    <div v-if="replyTo" class="mb-2 flex items-center gap-1.5 text-p-sm text-ink-gray-6">
      <span class="lucide-reply size-4 shrink-0" aria-hidden="true" />
      <button type="button" class="truncate hover:text-ink-gray-8" @click="scrollToMessage(replyTo.id)">
        Replying to the quote · {{ replyTo.bid.price }}
      </button>
      <span class="flex-1" />
      <Button variant="ghost" size="sm" icon="lucide-x" aria-label="Cancel reply" @click="replyTo = null" />
    </div>
    <Editor ref="composer" v-model="draft" :extensions="EXTENSIONS" :placeholder="withRequirements ? 'Add a note (optional)' : 'Type a message...'">
      <template #default="{ isEmpty }">
        <div
          class="group rounded-4 border border-[var(--surface-gray-2)] bg-surface-gray-2 p-2 transition-colors focus-within:border-outline-gray-4 focus-within:bg-surface-base focus-within:shadow-sm"
          @keydown.capture="onKey"
        >
          <!-- The requirements, attached and not yet sent: inside the box you
               type in, the way a file waits in an email. The card opens them,
               like an attachment; × inside it removes them, for a question
               first. Two sibling buttons, so the × is never a click on the card. -->
          <div
            v-if="withRequirements"
            class="mb-2 flex items-center rounded-3 border border-outline-gray-2 bg-surface-base pr-1 transition-colors has-[>button:first-child:hover]:bg-surface-gray-1 has-[>button:first-child:focus-visible]:ring-2 has-[>button:first-child:focus-visible]:ring-outline-gray-3"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2 rounded-3 py-1.5 pl-2.5 pr-2 text-left focus-visible:outline-none"
              @click="emit('requirements')"
            >
              <span class="lucide-file-text size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-p-sm font-medium text-ink-gray-8">Your requirements</span>
                <span v-if="draftLine" class="block truncate text-p-xs text-ink-gray-6">{{ draftLine }}</span>
              </span>
            </button>
            <Tooltip text="Remove">
              <Button variant="ghost" size="sm" icon="lucide-x" aria-label="Remove requirements" @click="attached = false" />
            </Tooltip>
          </div>
          <!-- Grows to 160px, then scrolls inside frappe-ui's ScrollArea. -->
          <ScrollArea class="fc-composer-scroll">
            <EditorContent class="fc-composer min-h-6 px-1" />
          </ScrollArea>
          <div class="mt-2 items-center gap-2" :class="isEmpty && !replyTo && !notSent ? 'hidden group-focus-within:flex' : 'flex'">
            <EditorFixedMenu :items="commentToolbar" button-size="sm" />
            <!-- Removed requirements come back from here, until they're sent. -->
            <Tooltip v-if="notSent && !attached" text="Attach requirements">
              <Button variant="ghost" size="sm" icon="lucide-file-plus" aria-label="Attach requirements" @click="attached = true" />
            </Tooltip>
            <!-- An icon, as in any chat: the attachment above says what goes.
                 Solid while it carries the requirements, the panel's one
                 action; subtle for an ordinary message. The tilted paper plane is the
                 Messages page's own send icon. -->
            <span class="flex-1" />
            <Tooltip text="Send">
              <Button
                :variant="withRequirements ? 'solid' : 'subtle'"
                size="sm"
                aria-label="Send"
                :disabled="isEmpty && !withRequirements"
                @click="send"
              >
                <template #icon><IconSend class="size-4" /></template>
              </Button>
            </Tooltip>
          </div>
        </div>
      </template>
    </Editor>
  </div>

  <!-- ⚠️ CONFIRMED, because it can't be undone. -->
  <Dialog
    :model-value="Boolean(deleting)"
    title="Delete this message?"
    :message="`It's removed for you and ${partner?.name ?? 'the partner'}. This can't be undone.`"
    size="sm"
    :actions="[
      { label: 'Cancel', onClick: ({ close }) => close() },
      { label: 'Delete', variant: 'solid', theme: 'red', onClick: confirmDelete },
    ]"
    @update:model-value="!$event && (deleting = null)"
  />
</template>
