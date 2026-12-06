import type { ScrollBoxOptions, ScrollBoxRenderable } from '@opentui/core'
import { defineComponent, h, onMounted, shallowRef, type VNode } from '@vue/runtime-core'
import { type AgentProps, agentProps, recordAgentChange, reportToAgents } from '../agent/report'
import {
  type ExtractEventsNames,
  optionalBooleanProps,
  type RenderableEventProps,
  renderableEmits,
  renderableProps,
  setupRenderableEvents,
  type TuiComponent,
} from './utils'

/**
 * Props accepted by {@link ScrollBox}. Extends OpenTUI's native
 * `ScrollBoxOptions` (all `Box` layout props plus `stickyScroll`,
 * `viewportCulling`, `scrollbarOptions`, …), which fall through to the
 * underlying renderable.
 */
export interface ScrollBoxProps extends ScrollBoxOptions, RenderableEventProps, AgentProps {}

/**
 * The terminal element behind {@link ScrollBox}, as exposed by template refs
 * and `$el`.
 */
export type ScrollBoxElement = ScrollBoxRenderable

/**
 * A scrollable container mapping to OpenTUI's `ScrollBoxRenderable`. Children
 * overflow into a scrollable content area with automatic scrollbars. Focus it
 * (it is focusable by default) to scroll with the keyboard: arrows/`hjkl` by
 * line, PageUp/PageDown by half page, Home/End to the edges; the mouse wheel
 * works too. Reach the scroll API (`scrollTo`, `scrollBy`,
 * `scrollChildIntoView`, `scrollTop`, …) through the instance's `$el`.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { ScrollBox, Text, useTemplateRef } from 'vue-termui'
 * const scroller = useTemplateRef('scroller')
 * function toTop() {
 *   scroller.value?.$el.scrollTo(0)
 * }
 * </script>
 * <template>
 *   <ScrollBox ref="scroller" :height="10" stickyScroll stickyStart="bottom">
 *     <Text v-for="line in lines" :key="line">{{ line }}</Text>
 *   </ScrollBox>
 * </template>
 * ```
 */
export const ScrollBox: TuiComponent<ScrollBoxProps, ScrollBoxElement> = defineComponent({
  name: 'ScrollBox',
  inheritAttrs: false,
  props: {
    ...renderableProps,
    ...agentProps,
    // not cast to boolean, kept optional so unset props preserve defaults
    scrollX: null,
    scrollY: null,
    stickyScroll: null,
    viewportCulling: null,
  },
  emits: {
    ...renderableEmits,
  } satisfies ExtractEventsNames<ScrollBoxProps, ScrollBoxOptions>,
  setup(props, { emit, attrs, slots }) {
    const scrollBox = shallowRef<ScrollBoxRenderable | null>(null)

    onMounted(() => {
      const el = scrollBox.value
      if (!el) return

      const scroll = (args: readonly string[], move: (rows: number) => void): string => {
        const rows = Number(args[0])
        if (!args[0] || !Number.isFinite(rows)) return `"${args[0] ?? ''}" is not a number`
        const before = el.scrollTop
        move(rows)
        if (el.scrollTop !== before) recordAgentChange(el, 'scrollTop', el.scrollTop)
        return ''
      }
      reportToAgents(el, 'scrollbox', props, () => ({
        state: {
          scrollTop: el.scrollTop,
          scrollHeight: el.scrollHeight,
          height: el.viewport.height,
        },
        items: [],
        actions: {
          scrollTo: (args) => scroll(args, (rows) => el.scrollTo(rows)),
          scrollBy: (args) => scroll(args, (rows) => el.scrollBy(rows)),
        },
      }))

      // Common Renderable events + autofocus on mount
      setupRenderableEvents(el, emit, props)
    })

    return (): VNode =>
      h(
        'tui-scroll-box',
        {
          // native options and listeners
          ...attrs,
          // Coerce and forward each optional boolean only when set, so an unset
          // prop keeps the renderable's own default (see `optionalBooleanProps`).
          ...optionalBooleanProps(props, [
            'scrollX',
            'scrollY',
            'stickyScroll',
            'viewportCulling',
            'focusable',
          ]),
          ref: scrollBox,
        },
        slots.default?.(),
      )
  },
})
