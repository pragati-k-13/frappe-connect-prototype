<template>
  <!-- Overlapping logos, each cut out of the one under it by a ring in the
       surface's colour (see `.fc-logo-stack` in index.css). Built on frappe-ui
       Avatar so the corners follow its square shape at every size. -->
  <span class="fc-logo-stack inline-flex shrink-0 items-center" :style="{ '--fc-stack-ring-w': ring }">
    <Avatar
      v-for="(logo, i) in shown"
      :key="logo.label"
      :size="size"
      shape="square"
      :image="logo.image ?? undefined"
      :label="logo.label"
      :class="i ? overlap : ''"
    />
    <span
      v-if="extra"
      class="inline-flex items-center justify-center font-medium text-ink-gray-7"
      :class="[SIZE[size], RADIUS[size], TEXT[size], overlap]"
    >+{{ extra }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { Avatar } from 'frappe-ui'

// ⚠️ ONE PLACE FOR THE RING. Stacked logos kept shipping without the outline
// that separates them; this component is the only way to draw a stack, so the
// ring, the overlap and the cap come with it.
//
//   logos   [{ image, label }]: label is the alt text and the fallback letter
//   size    frappe-ui Avatar size
//   max     how many logos before the rest collapse into "+N"
//   count   false hides the "+N" when a label beside the stack already counts
const props = defineProps({
  logos: { type: Array, default: () => [] },
  size: { type: String, default: 'xs' },
  max: { type: Number, default: 3 },
  count: { type: Boolean, default: true },
})

// Avatar's own size and corner per size, so "+N" matches the tiles beside it.
const SIZE = { xs: 'size-4', sm: 'size-5', md: 'size-6', lg: 'size-7', xl: 'size-8', '2xl': 'size-10', '3xl': 'size-11.5' }
const RADIUS = { xs: 'rounded-1', sm: 'rounded-2', md: 'rounded-2', lg: 'rounded-3', xl: 'rounded-3', '2xl': 'rounded-4', '3xl': 'rounded-5' }
const TEXT = { xs: 'text-2xs', sm: 'text-2xs', md: 'text-xs', lg: 'text-xs', xl: 'text-sm', '2xl': 'text-base', '3xl': 'text-base' }
// About a sixth of the tile tucks under the one before it.
const OVERLAP = { xs: '-ml-0.5', sm: '-ml-1', md: '-ml-1', lg: '-ml-1.5', xl: '-ml-1.5', '2xl': '-ml-2', '3xl': '-ml-2' }

const overlap = computed(() => OVERLAP[props.size] ?? '-ml-1')
const ring = computed(() => (['xs', 'sm'].includes(props.size) ? '1.5px' : '2px'))
const shown = computed(() => props.logos.slice(0, props.max))
const extra = computed(() => (props.count ? Math.max(0, props.logos.length - props.max) : 0))
</script>
