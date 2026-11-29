<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Avatar, Button, ScrollArea, Tooltip } from 'frappe-ui'
import { CommentKit, commentToolbar, Editor, EditorContent, EditorFixedMenu } from 'frappe-ui/editor'
import IconSend from '~icons/lucide/send-horizontal'
import { PARTNERS, cityOf } from '../data/partners'
import { logoFor } from '../data/logos'
import { changeLine, isUpdate } from '../data/messages'
import { useConnectStore } from '../stores/connect'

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
})
const emit = defineEmits(['close', 'hire'])

const store = useConnectStore()
const router = useRouter()

const partner = computed(() => PARTNERS.find((p) => p.id === props.partnerId) ?? null)
const thread = computed(() => store.threads.find((t) => t.partnerId === props.partnerId) ?? null)
const messages = computed(() => thread.value?.messages ?? [])
const bid = computed(() => props.project.bids?.find((b) => b.partnerId === props.partnerId) ?? null)
// Hire only while the quote is live: not after a no, and not once someone is hired.
const canHire = computed(() => Boolean(bid.value && bid.value.state !== 'not-interested' && !props.project.partnerId))
const subline = computed(() => {
  const p = partner.value
  if (!p) return ''
  return [cityOf(p), p.reviews > 0 && p.rating ? p.rating.toFixed(1) : null].filter(Boolean).join(' · ')
})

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
const newDay = (i) => i === 0 || dayOf(messages.value[i].at) !== dayOf(messages.value[i - 1].at)

const authorOf = (m) => (m.from === 'you' ? 'You' : (m.author ?? partner.value?.name ?? ''))
// Events read as a centred line, the Messages page's way.
const EVENT = {
  'not-interested': () => "You're not taking this forward",
  restored: () => "You're taking this forward again",
  confirmed: () => `${partner.value?.name} confirmed their quote`,
  'hire-declined': () => `You declined ${partner.value?.name}'s hire request`,
  company: () => 'You shared your company details',
}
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
  const quote = props.reply ? [...messages.value].reverse().find((m) => m.kind === 'bid') : null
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
const send = () => {
  if (composer.value?.isEmpty || !thread.value) return
  store.sendMessage(thread.value.id, draft.value, replyTo.value?.id ?? null)
  draft.value = ''
  replyTo.value = null
  toBottom()
}

const openInMessages = () => router.push({ name: 'messages', query: { thread: thread.value?.id ?? props.partnerId } })
</script>

<template>
  <!-- Header: who, and where they are. "Open in Messages" and close. -->
  <div class="flex shrink-0 items-center gap-2.5 border-b border-outline-gray-1 p-4">
    <Avatar
      :image="logoFor(partnerId)"
      :label="partner?.name"
      size="xl"
      shape="square"
      class="fc-logo-avatar fc-logo-tint shrink-0"
    />
    <div class="min-w-0 flex-1">
      <p class="truncate text-base-semibold text-ink-gray-8">{{ partner?.name }}</p>
      <p v-if="subline" class="mt-0.5 truncate text-p-sm text-ink-gray-6">{{ subline }}</p>
    </div>
    <Tooltip text="Open in Messages">
      <Button variant="ghost" icon="lucide-external-link" aria-label="Open in Messages" @click="openInMessages" />
    </Tooltip>
    <Button variant="ghost" icon="lucide-x" aria-label="Close" @click="emit('close')" />
  </div>

  <!-- The quote, pinned: the decision stays in reach while you talk. -->
  <div v-if="bid" class="flex shrink-0 items-center gap-2 border-b border-outline-gray-1 px-4 py-2.5">
    <span class="text-base font-semibold tabular-nums text-ink-gray-8">{{ bid.price }}</span>
    <span class="text-p-sm tabular-nums text-ink-gray-6">{{ bid.weeks }} weeks</span>
    <span class="flex-1" />
    <Button v-if="canHire" variant="solid" label="Hire" @click="emit('hire', partner)" />
  </div>

  <!-- The thread. -->
  <ScrollArea ref="feed" class="min-h-0 flex-1">
    <div class="px-4 pb-6 pt-4">
      <p v-if="!messages.length" class="py-10 text-center text-p-sm text-ink-gray-5">No messages yet</p>
      <template v-for="(m, i) in messages" :key="m.id">
        <p v-if="newDay(i)" class="mb-1 mt-5 text-center text-p-sm text-ink-gray-5 first:mt-0">{{ dayLabel(m.at) }}</p>

        <p v-if="EVENT[m.kind]" class="mt-4 text-pretty text-center text-p-sm text-ink-gray-5">
          {{ EVENT[m.kind]() }} · {{ time(m.at) }}
        </p>

        <div v-else class="mt-4 flex items-start gap-2.5" :data-message="m.id">
          <Avatar v-if="m.from === 'you'" :label="store.viewer.name" size="md" class="mt-0.5 shrink-0" />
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
              <span class="font-medium text-ink-gray-8">{{ authorOf(m) }}</span>
              <span class="text-ink-gray-5">·</span>
              <span class="text-ink-gray-5">{{ time(m.at) }}</span>
            </p>

            <!-- Requirements: a line, not the brief — Details on the page has it. -->
            <p v-if="m.kind === 'brief'" class="mt-1 text-p-base text-ink-gray-7">
              {{ isUpdate(m) ? `Updated the requirements · ${changeLine(m)}` : 'Sent your requirements' }}
            </p>

            <!-- The quote, ringed for a moment when the panel opens at it. -->
            <div
              v-else-if="m.kind === 'bid'"
              class="mt-1.5 rounded-5 p-3 shadow-sm transition-shadow duration-500"
              :class="flashed === m.id ? 'fc-flash' : ''"
            >
              <p class="flex flex-wrap items-baseline gap-x-2">
                <span class="text-base font-semibold tabular-nums text-ink-gray-8">{{ m.bid.price }}</span>
                <span class="text-p-sm text-ink-gray-6">about {{ m.bid.weeks }} weeks</span>
              </p>
              <p class="mt-1.5 text-p-base leading-relaxed text-ink-gray-6">{{ m.bid.note }}</p>
            </div>

            <p v-else-if="m.kind === 'decline'" class="mt-1 text-p-base text-ink-gray-7">
              Passed on this<template v-if="m.reason"> · {{ m.reason }}</template>
            </p>

            <p v-else-if="m.kind === 'call'" class="mt-1 text-p-base text-ink-gray-7">
              {{ m.when ? 'Scheduled an introduction call' : 'Requested an introduction call' }}
            </p>

            <template v-else-if="m.kind === 'text'">
              <button
                v-if="quotedOf(m.replyTo)"
                type="button"
                class="mt-1 inline-flex items-center gap-1.5 text-p-sm text-ink-gray-5 hover:text-ink-gray-7"
                @click="scrollToMessage(m.replyTo)"
              >
                <span class="lucide-reply size-4 shrink-0" aria-hidden="true" />
                Replying to the quote · {{ quotedOf(m.replyTo).bid.price }}
              </button>
              <!-- `v-html`: the composer writes HTML; see the note on Messages. -->
              <div class="fc-message mt-1 text-p-base text-ink-gray-8" v-html="m.body" />
            </template>
          </div>
        </div>
      </template>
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
    <Editor ref="composer" v-model="draft" :extensions="EXTENSIONS" placeholder="Type a message...">
      <template #default="{ isEmpty }">
        <div
          class="group rounded-4 border border-[var(--surface-gray-2)] bg-surface-gray-2 p-2 transition-colors focus-within:border-outline-gray-4 focus-within:bg-surface-base focus-within:shadow-sm"
          @keydown.capture="onKey"
        >
          <!-- Grows to 160px, then scrolls inside frappe-ui's ScrollArea. -->
          <ScrollArea class="fc-composer-scroll">
            <EditorContent class="fc-composer min-h-6 px-1" />
          </ScrollArea>
          <div class="mt-2 items-center gap-2" :class="isEmpty && !replyTo ? 'hidden group-focus-within:flex' : 'flex'">
            <EditorFixedMenu :items="commentToolbar" button-size="sm" />
            <Button class="ml-auto" variant="subtle" size="sm" label="Send" :disabled="isEmpty" @click="send">
              <template #suffix><IconSend class="size-4" /></template>
            </Button>
          </div>
        </div>
      </template>
    </Editor>
  </div>
</template>
