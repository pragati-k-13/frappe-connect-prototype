<script setup>
import { computed } from 'vue'
import { Avatar, Button, Dropdown } from 'frappe-ui'
import { ListCell, ListRow } from 'frappe-ui/list'
import TierIcon from './TierIcon.vue'
import { cityOf } from '../data/partners'
import { logoFor } from '../data/logos'
import { opticalLogoSize } from '../lib/opticalLogo'
import { useConnectStore } from '../stores/connect'

// One partner on a project's page: a quote, a firm you're waiting on, or a
// suggestion. One outline-gray-2 hairline, 12px radius. Name over city and
// rating; price over weeks; the first sentence of the partner's note on this
// quote. Then an edge-to-edge rule and the actions: Not interested left,
// Message (with its bubble) and Hire right.
//
// ⚠️ ACTIONS ARE DATA: `primary` (Hire, Send, Restore), `secondary`
// (Message), `dismiss` (Not interested, Hide, Cancel request).
const props = defineProps({
  partner: { type: Object, required: true },
  // Weeks quoted, when there is a quote.
  weeks: { type: Number, default: null },
  // In the list options, a status column (Closed) reads left-aligned, dots
  // in a line; a quote column stays right-aligned for the figures.
  statusColumn: { type: Boolean, default: false },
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
// What the partner said about THIS project, not their company
// story — the story reads the same on every project. First sentence only,
// so nothing is cut off mid-line.
const noteLead = computed(() => props.note.trim().match(/^.*?[.!?](?=\s|$)/)?.[0] ?? props.note.trim())

// Every logo at the same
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

// Demo option 2: the one-row card. Firm, offer and actions on one line, no
// note and no footer. The dismiss action shrinks to an icon, named by its
// tooltip; Message stays, since it opens the conversation panel.
const store = useConnectStore()
const row = computed(() => ['row', 'box'].includes(store.quoteLayout))
// Demo option 4, option 1 lite: the same card without the partner's note,
// the rating, or the location icon.
const lite = computed(() => store.quoteLayout === 'lite')
</script>

<template>
  <!-- Active while its conversation is open beside the list: it stays white
       and lifts, frappe-ui's active style (shadow-sm, as on the sidebar's
       current item), with a darker hairline. -->
  <!-- Demo option 2: a row of `ProjectBids`' List, Gameplan's People list
       anatomy (logo track, name over subtext, numbers right). Static: the
       row isn't a link, its buttons are, so no `value` (that makes List
       treat it as a button). Active while its conversation is open: List's
       active fill, set here, with the rules either side hidden (index.css). -->
  <ListRow v-if="row" class="!items-start py-6" :class="active && 'fc-row-active rounded-[10px] bg-surface-gray-3'">
    <!-- A hire request out: the band across the row, above its cells. -->
    <div v-if="$slots.band" class="col-span-full mb-3 overflow-hidden rounded-4">
      <slot name="band" />
    </div>
    <ListCell>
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
    </ListCell>
    <ListCell>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex h-5 min-w-0 items-center gap-2">
          <RouterLink
            :to="{ name: 'partner', params: { id: partner.id } }"
            class="truncate text-base font-medium text-ink-gray-8 hover:underline"
          >
            {{ partner.name }}
          </RouterLink>
          <TierIcon :tier="partner.tier" />
          <slot name="badges" />
        </div>
        <div class="flex min-w-0 items-center gap-x-3.5 whitespace-nowrap text-p-sm text-ink-gray-6">
          <span class="truncate">{{ cityOf(partner) }}</span>
          <slot name="meta" />
        </div>
        <!-- On a phone the offer has no column: it goes under the city. -->
        <div class="flex items-center gap-2 text-p-sm text-ink-gray-6 sm:hidden">
          <slot name="aside" />
          <span v-if="weeks" class="whitespace-nowrap tabular-nums">· {{ weeks }} weeks</span>
        </div>
      </div>
    </ListCell>
    <ListCell class="max-sm:hidden" :class="statusColumn ? 'justify-start' : 'justify-end'">
      <div class="flex flex-col gap-1 whitespace-nowrap" :class="statusColumn ? 'items-start' : 'items-end'">
        <slot name="aside" />
        <span v-if="weeks" class="text-p-sm tabular-nums text-ink-gray-6">{{ weeks }} weeks</span>
      </div>
    </ListCell>
    <!-- ••• holds the row's "no" (Not interested, Hide, Cancel request,
         Restore), then Message as an icon, then the one labeled action.
         All quiet. Top-aligned with the name: -mt-1 centers the 28px
         buttons on its first line. -->
    <ListCell class="-mt-1 justify-end gap-1 max-sm:col-start-2 max-sm:justify-start">
      <Dropdown
        v-if="byKind('dismiss').some((a) => !a.inline)"
        :options="byKind('dismiss').filter((a) => !a.inline).map((a) => ({ label: a.label, icon: a.icon, onClick: () => a.onClick?.() }))"
        align="end"
      >
        <Button variant="ghost" icon="lucide-ellipsis" :aria-label="`More for ${partner.name}`" />
      </Dropdown>
      <!-- `inline` actions skip the menu: Restore on Closed, an icon beside
           Message, since it is the row's one action there. -->
      <Button
        v-for="a in byKind('dismiss').filter((a) => a.inline)"
        :key="a.label"
        variant="subtle"
        :icon="a.icon"
        :tooltip="a.label"
        :aria-label="a.label"
        @click="a.onClick?.()"
      />
      <Button
        v-for="a in byKind('secondary')"
        :key="a.label"
        variant="subtle"
        :icon="a.icon"
        :tooltip="a.label"
        :aria-label="a.label"
        :route="a.route"
        @click="a.onClick?.()"
      />
      <Button
        v-for="a in byKind('primary')"
        :key="a.label"
        class="ml-1"
        variant="subtle"
        :label="a.label"
        @click="a.onClick?.()"
      />
    </ListCell>
  </ListRow>
  <article
    v-else
    class="rounded-5 border bg-surface-base transition-[box-shadow,border-color]"
    :class="[active ? 'border-outline-gray-3 shadow-sm' : 'border-outline-gray-2', $slots.band && 'overflow-hidden']"
  >
    <!-- An optional band across the top, for a card in a state the rest
         aren't (a hire request out). The card clips it to its corners only
         when there is one. -->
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
              <span v-if="!lite" class="lucide-map-pin size-4 shrink-0" aria-hidden="true" />
              {{ cityOf(partner) }}
            </span>
            <span v-for="f in lite ? [] : facts" :key="f.icon" class="inline-flex items-center gap-1">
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
        v-if="!lite && noteLead && (replyAction || replyRoute)"
        v-bind="replyAction ? { type: 'button' } : { to: replyRoute }"
        class="fc-quote-note -mx-3 mt-3.5 flex w-[calc(100%+1.5rem)] items-center gap-2 rounded-4 bg-surface-gray-1 px-3 py-2 text-left text-p-base text-ink-gray-6 transition-colors hover:bg-surface-gray-2 hover:text-ink-gray-7 focus-visible:focus-ring"
        :aria-label="`Reply to ${partner.name}'s quote`"
        @click="replyAction?.()"
      >
        <span class="min-w-0 flex-1">“{{ noteLead }}”</span>
        <span class="lucide-reply size-4 shrink-0" aria-hidden="true" />
      </component>
      <p v-else-if="!lite && noteLead" class="fc-quote-note -mx-3 mt-3.5 rounded-4 bg-surface-gray-1 px-3 py-2 text-p-base text-ink-gray-6">“{{ noteLead }}”</p>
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
</template>
