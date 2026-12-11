import type { Renderable } from '@opentui/core'
import { type MaybeRefOrGetter, onScopeDispose, toValue, watch } from '@vue/runtime-core'
import {
  AGENT_REPORT,
  type AgentReporter,
  type AgentValue,
  recordAgentChange,
  reportToAgents,
} from '../agent/report'

/**
 * Options of {@link useAgentComponent}.
 */
export interface AgentComponentOptions {
  /**
   * The kind of component, like `"dialog"`. Agents and `allow` read it.
   */
  component: string

  /**
   * What agents call it, like `"Confirm"`. A step can use it in place of the
   * element's `id`.
   */
  label?: MaybeRefOrGetter<string | undefined>

  /**
   * What agents see of it: `'secret'` reads its values as `"[redacted]"` and
   * masks its cells in the screen text, `'hidden'` leaves it out and blanks
   * its cells.
   */
  agent?: MaybeRefOrGetter<'secret' | 'hidden' | undefined>

  /**
   * Its values, read each time an agent looks.
   */
  state?: () => Record<string, AgentValue>

  /**
   * The items it takes, like the rows of a list.
   */
  items?: () => readonly { value: string; label: string }[]

  /**
   * What an agent can do with it, besides `focus`, `press` and `type`. An
   * action returns why it did not run, or nothing when it did.
   */
  actions?: Record<string, (args: readonly string[]) => string | void>
}

/**
 * Return value of {@link useAgentComponent}.
 */
export interface UseAgentComponentReturn {
  /**
   * Tells the agent whose step runs that a value changed. No-op when the
   * change is a person's.
   */
  changed(key: string, value: AgentValue): void
}

/**
 * Makes a component of your own known to AI agents (`vue-termui/agent`), the
 * way `Input` and `Select` are: listed in snapshots with its state, and driven
 * through its actions.
 *
 * @param target - the element that is the component on screen: a template ref
 * to an element or to a component (its `$el`)
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { Box, ref, useAgentComponent, useTemplateRef } from 'vue-termui'
 * const open = ref(false)
 * const { changed } = useAgentComponent(useTemplateRef('dialog'), {
 *   component: 'dialog',
 *   label: 'Confirm',
 *   state: () => ({ open: open.value }),
 *   actions: {
 *     close: () => {
 *       open.value = false
 *       changed('open', false)
 *     },
 *   },
 * })
 * </script>
 * <template>
 *   <Box ref="dialog" id="confirm" border>…</Box>
 * </template>
 * ```
 */
export function useAgentComponent(
  target: MaybeRefOrGetter<Renderable | { $el: Renderable } | null | undefined>,
  options: AgentComponentOptions,
): UseAgentComponentReturn {
  let el: AgentReporter | null = null
  const props = {
    get label() {
      return toValue(options.label)
    },
    get agent() {
      return toValue(options.agent)
    },
  }
  const actions: Record<string, (args: readonly string[]) => string> = {}
  for (const [name, action] of Object.entries(options.actions ?? {})) {
    actions[name] = (args) => action(args) || ''
  }

  function detach(): void {
    if (el) delete el[AGENT_REPORT]
    el = null
  }

  watch(
    () => {
      const value = toValue(target)
      return value && '$el' in value ? value.$el : value
    },
    (next) => {
      detach()
      el = next ?? null
      if (!el) return
      reportToAgents(el, options.component, props, () => ({
        state: options.state?.() ?? {},
        items: options.items?.() ?? [],
        actions,
      }))
    },
    { immediate: true, flush: 'post' },
  )
  onScopeDispose(detach, true)

  return {
    changed(key, value) {
      if (el) recordAgentChange(el, key, value)
    },
  }
}
