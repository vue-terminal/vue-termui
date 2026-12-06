import type { Renderable } from '@opentui/core'
import type { PropType } from '@vue/runtime-core'

/**
 * A value an agent reads.
 */
export type AgentValue = string | number | boolean | readonly string[]

/**
 * What a component tells an agent: its state, its items, and the actions it
 * takes. An action returns `''` when it ran, or why it did not.
 */
export interface AgentDescription {
  state: Record<string, AgentValue>
  items: readonly { value: string; label: string }[]
  actions: Record<string, (args: readonly string[]) => string>
}

/**
 * Props of every component that reports to agents.
 */
export interface AgentProps {
  /**
   * What agents call the component, like `"Search"`. A step can use it in place
   * of the `id`.
   */
  label?: string

  /**
   * What agents see of the component: `'secret'` reads its values as
   * `"[redacted]"`, `'hidden'` leaves it out.
   */
  agent?: 'secret' | 'hidden'
}

/**
 * Runtime `props` for {@link AgentProps}, to spread into a component's `props`.
 *
 * @internal
 */
export const agentProps: {
  label: StringConstructor
  agent: PropType<'secret' | 'hidden'>
} = {
  label: String,
  agent: String as PropType<'secret' | 'hidden'>,
}

/**
 * What a component attaches to its renderable for `vue-termui/agent`.
 *
 * @internal
 */
export interface AgentReport {
  component: string
  props: AgentProps
  describe: () => AgentDescription
}

/**
 * @internal
 */
export const AGENT_REPORT: unique symbol = Symbol.for('vue-termui:agent')

/**
 * @internal
 */
export type AgentReporter = Renderable & { [AGENT_REPORT]?: AgentReport }

/**
 * A focus or blur callback held back while an agent step runs.
 *
 * @internal
 */
export interface HeldFocusEvent {
  el: Renderable
  type: 'focus' | 'blur'
  deliver: () => void
}

/**
 * What one agent step did, as the components heard it.
 *
 * @internal
 */
export interface AgentStepRecord {
  changes: { el: Renderable; key: string; value: AgentValue; privacy: AgentProps['agent'] }[]
  held: HeldFocusEvent[]
}

let current: AgentStepRecord | null = null

/**
 * Makes a component known to agents. Call it once the renderable exists.
 *
 * @internal
 */
export function reportToAgents(
  el: Renderable,
  component: string,
  props: AgentProps,
  describe: () => AgentDescription,
): void {
  ;(el as AgentReporter)[AGENT_REPORT] = { component, props, describe }
}

/**
 * A choice as an agent names it: its `value` when that is text or a number,
 * else its `name`.
 */
function choiceValue(option: { name: string; value?: unknown } | null | undefined): string {
  const value = option?.value
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : (option?.name ?? '')
}

interface ChoiceRenderable extends Renderable {
  options: { name: string; value?: unknown }[]
  getSelectedIndex(): number
  setSelectedIndex(index: number): void
  selectCurrent(): void
}

/**
 * {@link reportToAgents} for a list of choices (`Select`, `TabSelect`). Returns
 * what the component calls when the highlight or the committed choice changes.
 *
 * @internal
 */
export function reportChoices(
  el: ChoiceRenderable,
  component: string,
  props: AgentProps,
): (key: 'value' | 'highlighted', option: { name: string; value?: unknown } | null) => void {
  let committed = ''
  function pick(args: readonly string[], commit: boolean): string {
    const value = args[0] ?? ''
    const index = el.options.findIndex((option) => choiceValue(option) === value)
    if (index < 0) return `no item "${value}"`
    el.setSelectedIndex(index)
    if (commit) el.selectCurrent()
    return ''
  }
  reportToAgents(el, component, props, () => ({
    state: { value: committed, highlighted: choiceValue(el.options[el.getSelectedIndex()]) },
    items: el.options.map((option) => ({ value: choiceValue(option), label: option.name })),
    actions: {
      select: (args) => pick(args, true),
      highlight: (args) => pick(args, false),
    },
  }))
  return (key, option) => {
    const value = choiceValue(option)
    if (key === 'value') committed = value
    recordAgentChange(el, key, value)
  }
}

/**
 * What agents see of a renderable: its own `agent` prop and those of the
 * components it is in. The strictest wins.
 *
 * @internal
 */
export function agentPrivacy(el: Renderable): AgentProps['agent'] {
  let privacy: AgentProps['agent']
  for (let node = el as AgentReporter | null; node; node = node.parent as AgentReporter | null) {
    const own = node[AGENT_REPORT]?.props.agent
    if (own === 'hidden') return own
    if (own === 'secret') privacy = own
  }
  return privacy
}

/**
 * Notes a change for the agent whose step causes it. No-op otherwise.
 *
 * @internal
 */
export function recordAgentChange(el: Renderable, key: string, value: AgentValue): void {
  // Read now: the change can unmount the component before the step ends.
  current?.changes.push({ el, key, value, privacy: agentPrivacy(el) })
}

/**
 * Delivers a focus or blur callback, or holds it until the running agent step
 * knows that its policy allows it.
 *
 * @internal
 */
export function deliverFocusEvent(
  el: Renderable,
  type: HeldFocusEvent['type'],
  deliver: () => void,
): void {
  if (current) current.held.push({ el, type, deliver })
  else deliver()
}

/**
 * Whether an AI agent (through `vue-termui/agent`) causes the change that is
 * being reported. Read it inside a change callback (`@update:modelValue`,
 * `@select`, …) to tell an agent's change from a person's.
 *
 * @example
 * ```ts
 * function onQuery(value: string) {
 *   query.value = value
 *   by.value = isAgentChange() ? 'agent' : 'you'
 * }
 * ```
 */
export function isAgentChange(): boolean {
  return current !== null
}

/**
 * @internal
 */
export function beginAgentStep(): AgentStepRecord {
  current = { changes: [], held: [] }
  return current
}

/**
 * Ends the step and delivers what it still holds.
 *
 * @internal
 */
export function endAgentStep(): void {
  const held = current?.held ?? []
  current = null
  for (const event of held) event.deliver()
}
