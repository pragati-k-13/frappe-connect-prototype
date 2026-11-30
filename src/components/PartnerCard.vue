<script setup>
import { computed } from 'vue'
import { Avatar, Button } from 'frappe-ui'
import TierIcon from './TierIcon.vue'
import { cityOf } from '../data/partners'
import { logoFor } from '../data/logos'
import { opticalLogoSize } from '../lib/opticalLogo'

// One partner on a project's page: a quote, a firm you're waiting on, or a
// suggestion. Two layouts while we choose, switched from the Demo menu:
//
//   rows   Care.com's profile card. A 32px logo, the name and the quote on
//          one line; under the name, weeks, a short rule, then city and
//          rating; the opening of their story. Hire, Message and Not
//          interested stacked behind a rule, top-aligned; only Not
//          interested has an icon.
//   soft   One outline-gray-2 hairline, 12px radius. Name over city and
//          rating; price over weeks; the first sentence of the partner's
//          note on this quote. Then an edge-to-edge rule and the actions:
//          Not interested left, Message (with its bubble) and Hire right.
//   cards  Braintrust's card. A small logo, the name and the price on one line;
//          the note under them; a footer with location and weeks on the left
//          and the actions on the right, Hire last.
//
// ⚠️ ACTIONS ARE DATA, so each layout orders and draws them its own way:
// `primary` (Hire, Send, Restore), `secondary` (Message), `dismiss` (Not
// interested, Hide). Rows stack them most-committal first; cards run them
// left to right ending on the primary, with `dismiss` as an icon.
const props = defineProps({
  partner: { type: Object, required: true },
  layout: { type: String, default: 'rows' },
  // Weeks quoted, when there is a quote.
  weeks: { type: Number, default: null },
  note: { type: String, default: '' },
  actions: { type: Array, default: () => [] },
  // Its conversation is open in the project page's panel.
  active: { type: Boolean, default: false },
})

// The facts row: only what the partner has. No reviews, no rating — a
// "0.0" would read as a bad score, not a missing one.
const facts = computed(() => {
  const p = props.partner
  return [
    p.reviews > 0 && p.rating && { icon: 'lucide-star', text: p.rating.toFixed(1), strong: true, after: `(${p.reviews})`, count: p.reviews },
  ].filter(Boolean)
})
// Soft cards: what the partner said about THIS project, not their company
// story — the story reads the same on every project. First sentence only,
// so nothing is cut off mid-line.
const noteLead = computed(() => props.note.trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? props.note.trim())
const story = computed(() => props.partner.founding?.story?.[0] ?? '')

// Soft cards only, as a demo on the project page: every logo at the same
// optical weight inside its 40px tile (32px inside the tile's 4px inset).
// Measured once per card; cards are keyed by partner, so the logo never
// changes under one. See `lib/opticalLogo.js`.
const logoSize = opticalLogoSize(logoFor(props.partner.id), 32)

// The note answers the quote. On the project page that opens the panel at the
// quote with a reply started (`onReply` on the Message action); anywhere
// without a panel it goes to Messages, `?reply=quote` (see MessagesPage).
const replyAction = computed(() => props.actions.find((a) => a.kind === 'secondary' && a.onReply)?.onReply ?? null)
const replyRoute = computed(() => {
  const route = props.actions.find((a) => a.kind === 'secondary' && a.route)?.route
  return route ? { ...route, query: { ...(route.query ?? {}), reply: 'quote' } } : null
})

const byKind = (kind) => props.actions.filter((a) => a.kind === kind)
const stacked = computed(() => [...byKind('primary'), ...byKind('secondary'), ...byKind('dismiss')])
const inline = computed(() => [...byKind('dismiss'), ...byKind('secondary'), ...byKind('primary')])

// Subtle at rest so a page of them doesn't shout; solid under the pointer,
// where the one you mean becomes the primary.
const HIRE_HOVER = 'hover:!bg-surface-gray-10 hover:!text-ink-base active:!bg-surface-gray-9'
</script>

<template>
  <!-- ── Rows: the profile card ─────────────────────────────────────── -->
  <!-- ⚠️ THE BAND: an optional strip across the top of any layout, for a
       card that's in a state the rest aren't (a hire request out). The card
       clips it to its corners only when there is one. -->
  <article v-if="layout === 'rows'" class="rounded-6 border border-outline-gray-2 bg-surface-base" :class="$slots.band && 'overflow-hidden'">
    <slot name="band" />
    <div class="flex flex-col gap-4 p-5 sm:flex-row sm:gap-6">
    <div class="min-w-0 flex-1">
      <!-- One line: who, and what they quoted. The logo is sized to that one
           line, with nothing under the name. -->
      <div class="flex items-center gap-3">
        <Avatar
          :image="logoFor(partner.id)"
          :label="partner.name"
          size="xl"
          shape="square"
          class="fc-logo-avatar fc-logo-tint shrink-0 !p-0.5"
        />
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <RouterLink
            :to="{ name: 'partner', params: { id: partner.id } }"
            class="truncate text-xl font-semibold text-ink-gray-7 hover:underline"
          >
            {{ partner.name }}
          </RouterLink>
          <TierIcon :tier="partner.tier" />
          <slot name="badges" />
        </div>
        <div class="shrink-0 text-right"><slot name="aside" /></div>
      </div>
      <!-- ⚠️ THE PROJECT, A RULE, THEN THE COMPANY. Weeks are part of this
           quote; location and rating are about the firm. The
           short rule keeps the two from reading as one list. -->
      <div class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-gray-6">
        <template v-if="weeks">
          <span class="inline-flex items-center gap-1.5">
            <span class="lucide-clock size-4 shrink-0" aria-hidden="true" />
            <span class="tabular-nums">{{ weeks }} weeks</span>
          </span>
          <span class="h-3.5 border-l border-outline-gray-2" aria-hidden="true" />
        </template>
        <span class="inline-flex items-center gap-1.5">
          <span class="lucide-map-pin size-4 shrink-0" aria-hidden="true" />
          {{ cityOf(partner) }}
        </span>
        <span v-for="f in facts" :key="f.icon" class="inline-flex items-center gap-1.5">
          <span :class="f.icon" class="size-4 shrink-0" aria-hidden="true" />
          <span :class="f.strong ? 'tabular-nums text-ink-gray-8' : ''">{{ f.text }}</span>
          <span v-if="f.after">{{ f.after }}</span>
        </span>
        <slot name="meta" />
      </div>
      <!-- ⚠️ THEIR STORY, NOT THE NOTE: the opening of "How we got here" from
           the profile, so each card sounds like the people behind it. The
           quote's note stays in the thread and the Hire dialog. -->
      <p v-if="story" class="mt-2.5 line-clamp-2 text-p-base text-ink-gray-6">{{ story }}</p>
    </div>
    <div class="flex shrink-0 flex-col gap-2.5 border-t border-outline-gray-1 pt-4 sm:w-[185px] sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
      <Button
        v-for="a in stacked"
        :key="a.label"
        :variant="a.kind === 'dismiss' ? 'ghost' : 'subtle'"
        :label="a.label"
        :icon-left="a.kind === 'dismiss' ? a.icon : undefined"
                :route="a.route"
        :class="a.kind === 'primary' && a.hire ? HIRE_HOVER : ''"
        @click="a.onClick?.()"
      />
    </div>
    </div>
  </article>

  <!-- ── Soft: one outline, a rule above the actions ──────────────────────── -->
  <!-- Active while its conversation is open beside the list: it stays white
       and lifts, frappe-ui's active style (shadow-sm, as on the sidebar's
       current item), with a darker hairline. -->
  <article
    v-else-if="layout === 'soft'"
    class="rounded-5 border bg-surface-base transition-[box-shadow,border-color]"
    :class="[active ? 'border-outline-gray-3 shadow-sm' : 'border-outline-gray-2', $slots.band && 'overflow-hidden']"
  >
    <slot name="band" />
    <!-- The card's two parts: who and what they quoted, then the actions
         behind an edge-to-edge rule. -->
    <div class="fc-quote-card px-5 pb-4 pt-5">
      <!-- Two lines a side: the firm (name over city and rating) on
           the left, the offer (price over weeks) on the right. Narrow, the
           offer moves under the firm so a long name keeps its width. -->
      <div class="fc-quote-head">
        <!-- The logo is the profile link too, centred on the two lines. Out
             of the tab order and hidden from screen readers: the name is the
             same link. Hovering it underlines the name (index.css). -->
        <RouterLink
          :to="{ name: 'partner', params: { id: partner.id } }"
          class="fc-quote-logo"
          tabindex="-1"
          aria-hidden="true"
        >
          <Avatar
            :image="logoFor(partner.id)"
            :label="partner.name"
            size="2xl"
            shape="square"
            class="fc-logo-avatar fc-logo-tint fc-logo-optical"
            :style="logoSize ? { '--logo-w': `${logoSize.width}px`, '--logo-h': `${logoSize.height}px` } : null"
          />
        </RouterLink>
        <div class="fc-quote-firm min-w-0">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <RouterLink
              :to="{ name: 'partner', params: { id: partner.id } }"
              class="fc-quote-name truncate text-lg font-semibold text-ink-gray-7 hover:underline"
            >
              {{ partner.name }}
            </RouterLink>
            <TierIcon :tier="partner.tier" />
            <slot name="badges" />
          </div>
          <!-- City and rating, each with its icon, like the header's facts.
               The founding year is on the profile. -->
          <div class="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm text-ink-gray-6">
            <span class="inline-flex items-center gap-1">
              <span class="lucide-map-pin size-4 shrink-0" aria-hidden="true" />
              {{ cityOf(partner) }}
            </span>
            <span v-for="f in facts" :key="f.icon" class="inline-flex items-center gap-1">
              <span :class="f.icon" class="size-4 shrink-0" aria-hidden="true" />
              <span class="tabular-nums">{{ f.text }}</span>
              <span v-if="f.count">· {{ f.count }} {{ f.count === 1 ? 'review' : 'reviews' }}</span>
            </span>
            <slot name="meta" />
          </div>
        </div>
        <!-- One offer, placed by CSS: right of the firm, or under it when the
             card is narrow (index.css). -->
        <div class="fc-quote-offer">
          <slot name="aside" />
          <p v-if="weeks" class="fc-quote-weeks text-sm tabular-nums text-ink-gray-6">{{ weeks }} weeks</p>
        </div>
      </div>
      <!-- The partner's note: a plain grey bar, no leading icon (that would
           make it read like the page's Alerts, which are Connect speaking).
           It reaches 12px into the card's padding on each side, so its text
           lines up with the logo. The reply arrow at the end says what a click
           does: the thread opens at this quote with a reply to it started.
           Message, below, opens the thread as it is. -->
      <component
        :is="replyAction ? 'button' : 'RouterLink'"
        v-if="noteLead && (replyAction || replyRoute)"
        v-bind="replyAction ? { type: 'button' } : { to: replyRoute }"
        class="fc-quote-note -mx-3 mt-3.5 flex w-[calc(100%+1.5rem)] items-center gap-2 rounded-4 bg-surface-gray-1 px-3 py-2 text-left text-p-base text-ink-gray-6 transition-colors hover:bg-surface-gray-2 hover:text-ink-gray-7 focus-visible:focus-ring"
        :aria-label="`Reply to ${partner.name}'s quote`"
        @click="replyAction?.()"
      >
        <span class="min-w-0 flex-1">“{{ noteLead }}”</span>
        <span class="lucide-reply size-4 shrink-0" aria-hidden="true" />
      </component>
      <p v-else-if="noteLead" class="fc-quote-note -mx-3 mt-3.5 rounded-4 bg-surface-gray-1 px-3 py-2 text-p-base text-ink-gray-6">“{{ noteLead }}”</p>
    </div>
    <!-- ⚠️ NOT INTERESTED ON THE LEFT, Message and Hire on the right: the
         way out sits across the card from the way in, so a hurried click
         can't land on the wrong one. Natural widths. -->
    <div class="flex flex-wrap items-center gap-2 border-t border-outline-gray-2 px-5 py-3">
      <Button
        v-for="a in byKind('dismiss')"
        :key="a.label"
        class="-ml-2.5"
        variant="ghost"
        :label="a.label"
        :icon-left="a.icon"
        @click="a.onClick?.()"
      />
      <span class="flex-1" />
      <!-- ⚠️ HIRE IS SOLID ON EVERY SOFT CARD, by choice: each card is its
           own decision, as on consumer marketplaces. Message stays subtle,
           with the speech bubble messaging carries everywhere else. -->
      <Button
        v-for="a in [...byKind('secondary'), ...byKind('primary')]"
        :key="a.label"
        :variant="a.kind === 'primary' && a.hire ? 'solid' : 'subtle'"
        :label="a.label"
        :route="a.route"
        @click="a.onClick?.()"
      >
        <template v-if="a.kind === 'secondary' && a.icon" #prefix>
          <span :class="a.icon" class="size-4" aria-hidden="true" />
        </template>
      </Button>
    </div>
  </article>

  <!-- ── Cards ────────────────────────────────────────────────────────── -->
  <article v-else class="rounded-6 border border-outline-gray-1 bg-surface-base" :class="$slots.band && 'overflow-hidden'">
    <slot name="band" />
    <div class="px-5 pb-4 pt-5">
      <div class="flex items-center gap-2.5">
        <Avatar
          :image="logoFor(partner.id)"
          :label="partner.name"
          size="lg"
          shape="square"
          class="fc-logo-avatar fc-logo-tint shrink-0 !p-0.5"
        />
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <RouterLink
            :to="{ name: 'partner', params: { id: partner.id } }"
            class="truncate text-base font-medium text-ink-gray-8 hover:underline"
          >
            {{ partner.name }}
          </RouterLink>
          <TierIcon :tier="partner.tier" />
          <slot name="badges" />
        </div>
        <div class="shrink-0"><slot name="aside" /></div>
      </div>
      <p v-if="note" class="mt-3 line-clamp-2 text-p-base text-ink-gray-6">“{{ note }}”</p>
    </div>
    <div class="flex flex-wrap items-center gap-2 border-t border-outline-gray-1 px-5 py-3">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-gray-6">
        <span class="inline-flex items-center gap-1.5">
          <span class="lucide-map-pin size-4 shrink-0" aria-hidden="true" />
          {{ cityOf(partner) }}
        </span>
        <span v-if="weeks" class="inline-flex items-center gap-1.5">
          <span class="lucide-clock size-4 shrink-0" aria-hidden="true" />
          {{ weeks }} weeks
        </span>
        <slot name="meta" />
      </div>
      <template v-for="a in inline" :key="a.label">
        <!-- Not interested and Hide as an icon, named by its tooltip. -->
        <Button
          v-if="a.kind === 'dismiss'"
          variant="ghost"
          :tooltip="a.label"
          :aria-label="a.label"
          @click="a.onClick?.()"
        >
          <template #icon><span :class="a.icon" class="size-4" aria-hidden="true" /></template>
        </Button>
        <Button
          v-else
          :label="a.label"
          :icon-left="a.kind === 'primary' ? undefined : a.icon"
          :route="a.route"
          :class="a.kind === 'primary' && a.hire ? HIRE_HOVER : ''"
          @click="a.onClick?.()"
        />
      </template>
    </div>
  </article>
</template>
