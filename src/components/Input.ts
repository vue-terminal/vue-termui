import {
  type InputRenderable,
  InputRenderableEvents,
  type InputRenderableOptions,
} from '@opentui/core'
import {
  defineComponent,
  getCurrentInstance,
  h,
  onMounted,
  shallowRef,
  type VNode,
} from '@vue/runtime-core'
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
 * Props accepted by {@link Input}. Extends OpenTUI's native `InputRenderable`
 * options (`placeholder`, `maxLength`, `textColor`, …), which fall through to
 * the underlying renderable; the extra props below drive `v-model` and focus.
 */
export interface InputProps extends InputRenderableOptions, RenderableEventProps, AgentProps {
  /**
   * Current text value. Use with `v-model`.
   */
  modelValue?: string

  /**
   * Emitted when the user edits the text
   */
  'onUpdate:modelValue'?: (value: string) => void

  /**
   * Emitted after the input is blurred or enter is pressed and the value has
   * changed since the last `change` event.
   */
  onChange?: (value: string) => void

  /**
   * Emitted when the user presses Enter (Return) while the input is focused.
   */
  onEnter?: (value: string) => void

  /**
   * Emitted on every keystroke, including when the value is changed
   * programmatically like wiht copy/paste.
   */
  onInput?: (value: string) => void
}

/**
 * The terminal element behind {@link Input}, as exposed by template refs and
 * `$el`.
 */
export type InputElement = InputRenderable

/**
 * Single-line text input mapping to OpenTUI's `InputRenderable`. Supports
 * `v-model` for the text value.
 *
 * Pressing Enter emits `enter` with the value (only once it reaches
 * `minLength`). There is deliberately no `submit`: that is a form concept.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { Input, ref } from 'vue-termui'
 * const name = ref('')
 * </script>
 * <template>
 *   <Input v-model="name" placeholder="Your name" autofocus />
 * </template>
 * ```
 */
export const Input: TuiComponent<InputProps, InputElement> = defineComponent({
  name: 'Input',
  inheritAttrs: false,
  props: {
    modelValue: String,
    ...renderableProps,
    ...agentProps,
  },
  // for type safety and to avoid runtime warnings
  // but we rely on InputProps declaration as onUpdate:modelValue for component-usage type safety
  emits: {
    'update:modelValue': (value: string) => typeof value === 'string',
    change: (value: string) => typeof value === 'string',
    enter: (value: string) => typeof value === 'string',
    input: (value: string) => typeof value === 'string',
    ...renderableEmits,
  } satisfies ExtractEventsNames<InputProps, InputRenderableOptions>,
  setup(props, { emit, attrs }) {
    const input = shallowRef<InputRenderable | null>(null)
    const instance = getCurrentInstance()

    onMounted(() => {
      const el = input.value
      if (!el) return

      // Setup all InputRenderable events
      el.on(InputRenderableEvents.INPUT, () => {
        recordAgentChange(el, 'value', el.value)
        emit('input', el.value)
        if (el.value !== props.modelValue) emit('update:modelValue', el.value)
      })
      el.on(InputRenderableEvents.CHANGE, () => {
        emit('change', el.value)
      })
      el.on(InputRenderableEvents.ENTER, () => {
        emit('enter', el.value)
      })

      reportToAgents(el, 'input', props, () => ({
        state: { value: el.value, placeholder: String(el.placeholder ?? '') },
        items: [],
        actions: {
          setValue: (args) => {
            el.value = args[0] ?? ''
            return ''
          },
          submit: () => {
            if (!instance?.vnode.props?.onEnter) return 'it has no onEnter'
            return el.submit() ? '' : 'the value is shorter than minLength'
          },
        },
      }))

      // Common Renderable events + autofocus on mount
      setupRenderableEvents(el, emit, props)
    })

    return (): VNode =>
      h('tui-input', {
        // native options and listeners
        ...attrs,
        ...optionalBooleanProps(props, ['focusable']),
        // our overrides
        value: props.modelValue ?? attrs.value ?? '',
        ref: input,
      })
  },
})
