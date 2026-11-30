<script setup>
import { MultiSelect } from 'frappe-ui'
import { COUNTRY_OPTIONS, REGIONS } from '../data/quiz'

// Where a partner should be: every country under its region heading, with the
// region's partner count on the heading's right — the partner directory's
// picker, so this answer is picked the same way everywhere. The model is the
// ticked countries; `countriesOfGeo` / `geoOfCountries` convert.
defineOptions({ inheritAttrs: false })
const model = defineModel({ type: Array, default: () => [] })
const open = defineModel('open', { type: Boolean, default: false })
const countOf = (key) => REGIONS.find((r) => r.value === key)?.count
</script>

<template>
  <MultiSelect v-model="model" v-model:open="open" v-bind="$attrs" :options="COUNTRY_OPTIONS">
    <template #group-label="{ group }">
      <span class="min-w-0 flex-1 truncate">{{ group.group }}</span>
      <span class="tabular-nums">{{ countOf(group.key) }}</span>
    </template>
    <template #footer />
    <template v-if="$slots.trigger" #trigger="p"><slot name="trigger" v-bind="p" /></template>
    <template v-if="$slots.summary" #summary="p"><slot name="summary" v-bind="p" /></template>
  </MultiSelect>
</template>
