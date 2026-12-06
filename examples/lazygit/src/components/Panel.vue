<script setup lang="ts">
import { Box, computed, type Dimension, useAgentComponent, useTemplateRef } from 'vue-termui'

const props = defineProps<{
  id: string
  title: string
  active?: boolean
  height?: Dimension
  width?: Dimension
  /** What an AI agent can pick in the panel, in order. */
  items?: string[]
  selected?: number
}>()

const emit = defineEmits<{
  highlight: [index: number]
  activate: [index: number]
}>()

function pick(value = '', activate: boolean): string {
  const index = props.items?.indexOf(value) ?? -1
  if (index < 0) return `no item "${value}"`
  emit('highlight', index)
  changed('highlighted', value)
  if (activate) emit('activate', index)
  return ''
}

// The panel is a list for AI agents, as it is for a person's eyes.
const { changed } = useAgentComponent(useTemplateRef('box'), {
  component: 'list',
  label: () => props.title.replace(/^\d+ /, ''),
  state: () => ({
    highlighted: props.items?.[props.selected ?? 0] ?? '',
    active: props.active === true,
  }),
  items: () => (props.items ?? []).map((value) => ({ value, label: value })),
  actions: {
    highlight: ([value]) => pick(value, false),
    select: ([value]) => pick(value, true),
  },
})

const size = computed(() => ({
  ...(props.height === undefined ? {} : { height: props.height }),
  ...(props.width === undefined ? {} : { width: props.width }),
}))
</script>

<template>
  <Box
    ref="box"
    :id="id"
    v-bind="size"
    flexDirection="column"
    :border="true"
    borderStyle="rounded"
    :borderColor="active ? '#42b883' : '#46505a'"
    :title="` ${title} `"
    :titleColor="active ? '#7ee2a8' : '#9aa4af'"
    :paddingX="1"
    overflow="hidden"
  >
    <slot />
  </Box>
</template>
