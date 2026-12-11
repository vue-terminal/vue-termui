/* oxlint-disable no-await-in-loop -- steps and keys run in order */
import {
  type CliRenderer,
  CliRenderEvents,
  type ParsedKey,
  parseKeypress,
  type Renderable,
} from '@opentui/core'
import { inject, nextTick } from '@vue/runtime-core'
import { type App, rendererInjectionKey } from '../renderer/index'
import {
  AGENT_REPORT,
  type AgentProps,
  type AgentReporter,
  type AgentStepRecord,
  type AgentValue,
  agentPrivacy,
  beginAgentStep,
  endAgentStep,
} from './report'

export type { AgentValue }

/**
 * One component as an agent sees it.
 */
export interface AgentComponent {
  /**
   * What a step's `ref` takes: its `id`. Stable while the component is mounted.
   */
  ref: string

  /**
   * The component, like `"select"`.
   */
  component: string

  /**
   * Its `label` prop, or `""`.
   */
  label: string

  /**
   * Its values, like `value` and `highlighted`.
   */
  state: Record<string, AgentValue>

  /**
   * The items it takes, like the options of a select.
   */
  items: readonly { value: string; label: string }[]

  /**
   * The actions a step can run on it, besides `focus`, `press` and `type`.
   */
  actions: string[]

  /**
   * Whether it has the keys.
   */
  focused: boolean
}

/**
 * The app as an agent sees it: its components, and the screen as text.
 */
export interface AgentSnapshot {
  components: AgentComponent[]

  /**
   * The screen, line by line, without trailing spaces. The cells under a secret
   * component read as `#`, and the cells under a hidden one read as spaces.
   */
  screen: string[]
}

/**
 * One step for `act`: a component's ref or label, and an action with its
 * arguments. Every component takes `focus`, `press` with shortcuts like
 * `"enter"`, and `type` with text. A step with no ref presses or types into
 * whatever has the keys.
 */
export interface AgentStep {
  ref: string
  action: string
  args: readonly string[]
}

/**
 * A key as an `onKeyDown` handler gets it.
 */
export interface AgentKey {
  /**
   * The key without its modifiers, in lower case: `"q"`, `"return"`, `"up"`.
   */
  name: string
  ctrl: boolean
  shift: boolean
  meta: boolean
  option: boolean
}

/**
 * A step resolved to its component, for `allow` to decide.
 */
export interface AgentAction {
  ref: string
  component: string
  label: string
  action: string
  args: readonly string[]

  /**
   * The keys a `press` or `type` step sends, as `onKeyDown` handlers get them.
   * Empty for other actions. Read it to refuse a key however the step spells it.
   */
  keys: readonly AgentKey[]
}

/**
 * A change an agent's step made, as the component's change callback heard it.
 */
export interface AgentChange {
  /**
   * The component's ref: its `id`.
   */
  ref: string

  /**
   * Which of its values: `value`, `highlighted`, …
   */
  key: string

  value: AgentValue
}

/**
 * What `act` did: whether every step ran, the changes they made, and the app
 * after.
 */
export interface AgentResult {
  ok: boolean

  /**
   * Why the step that failed did not run, or `""`. Steps after it do not run.
   */
  error: string

  /**
   * The changes the steps made, as the components' change callbacks heard them.
   */
  changes: AgentChange[]

  snapshot: AgentSnapshot
}

/**
 * Options of {@link createAgent}.
 */
export interface AgentOptions {
  /**
   * Decides each step before it runs.
   */
  allow?: (action: AgentAction) => boolean
}

/**
 * What {@link createAgent} returns: the two tools, as methods.
 */
export interface Agent {
  snapshot(): Promise<AgentSnapshot>
  act(input: { steps: readonly AgentStep[] }): Promise<AgentResult>
}

const REDACTED = '[redacted]'
const MASK = '#'
const BUILT_IN = ['focus', 'press', 'type']
// How many focus callbacks that move the focus again one step follows.
const REDIRECTS = 8
// A frame that never comes (a suspended renderer) must not hold the answer.
const FRAME_TIMEOUT = 500

type Privacy = AgentProps['agent']

function strictest(a: Privacy, b: Privacy): Privacy {
  return a === 'hidden' || b === 'hidden' ? 'hidden' : a || b
}

interface Entry {
  el: Renderable
  ref: string
  component: string
  label: string
  // Its own, or that of a component it is in: the strictest.
  privacy: Privacy
  describe: () => ReturnType<NonNullable<AgentReporter[typeof AGENT_REPORT]>['describe']>
}

const KEYS: Record<string, string> = {
  enter: '\r',
  return: '\r',
  escape: '\u001B',
  esc: '\u001B',
  tab: '\t',
  space: ' ',
  backspace: '\u007F',
  delete: '\u001B[3~',
  insert: '\u001B[2~',
  up: '\u001B[A',
  down: '\u001B[B',
  right: '\u001B[C',
  left: '\u001B[D',
  home: '\u001B[H',
  end: '\u001B[F',
  pageup: '\u001B[5~',
  pagedown: '\u001B[6~',
  f1: '\u001BOP',
  f2: '\u001BOQ',
  f3: '\u001BOR',
  f4: '\u001BOS',
  f5: '\u001B[15~',
  f6: '\u001B[17~',
  f7: '\u001B[18~',
  f8: '\u001B[19~',
  f9: '\u001B[20~',
  f10: '\u001B[21~',
  f11: '\u001B[23~',
  f12: '\u001B[24~',
}

// The Kitty keyboard protocol's modifier bits.
const MODIFIERS: Record<string, number> = {
  shift: 1,
  alt: 2,
  option: 2,
  meta: 2,
  ctrl: 4,
  control: 4,
  super: 8,
  cmd: 8,
  command: 8,
}

/**
 * The bytes a terminal sends for a shortcut like `ctrl+k`, or `""` for one it
 * does not know. Keys with modifiers use the Kitty keyboard protocol, which
 * has an encoding for every combination.
 */
function sequenceOf(shortcut: string): string {
  const parts = shortcut.endsWith('+')
    ? [...shortcut.slice(0, -1).split('+').filter(Boolean), '+']
    : shortcut.split('+')
  const name = parts.pop() ?? ''
  let bits = 0
  for (const modifier of parts) {
    const bit = MODIFIERS[modifier.toLowerCase()]
    if (!bit) return ''
    bits |= bit
  }
  const base = KEYS[name.toLowerCase()] ?? ([...name].length === 1 ? name : '')
  if (!base || !bits) return base
  const csi = /^\u001B(?:\[|O)(\d*)([A-Z~])$/.exec(base)
  if (csi) {
    return csi[2] === '~' ? `\u001B[${csi[1]};${bits + 1}~` : `\u001B[1;${bits + 1}${csi[2]}`
  }
  return `\u001B[${base.toLowerCase().codePointAt(0)};${bits + 1}u`
}

function keyOf(sequence: string): ParsedKey {
  return (
    parseKeypress(sequence, { useKittyKeyboard: true }) ?? {
      name: sequence,
      ctrl: false,
      meta: false,
      shift: false,
      option: false,
      sequence,
      number: false,
      raw: sequence,
      eventType: 'press',
      source: 'raw',
    }
  )
}

function redact(state: Record<string, AgentValue>): Record<string, AgentValue> {
  const out: Record<string, AgentValue> = {}
  for (const name of Object.keys(state)) {
    out[name] = REDACTED
  }
  return out
}

const segmenter = new Intl.Segmenter()
const decoder = new TextDecoder()

/**
 * The text of each cell of one row. A wide character is in its first cell, and
 * the cells it continues into are `""`.
 */
function cellsOf(line: string, chars: Uint32Array, start: number, columns: number): string[] {
  // The two top bits of a cell mark a grapheme: 0b10 where it starts, 0b11 where it continues.
  const continues = (at: number): boolean => chars[at]! >>> 30 === 3
  const graphemes = Array.from(segmenter.segment(line), (part) => part.segment)
  let count = 0
  for (let x = 0; x < columns; x++) {
    if (!continues(start + x)) count++
  }
  const aligned = count === graphemes.length
  const cells: string[] = []
  let next = 0
  for (let x = 0; x < columns; x++) {
    const char = chars[start + x]!
    if (continues(start + x)) {
      cells.push('')
    } else if (aligned) {
      cells.push(graphemes[next++]!)
    } else {
      // The line doesn't split as the cells do: keep what a cell says of itself.
      cells.push(char >>> 31 ? '�' : char ? String.fromCodePoint(char) : ' ')
    }
  }
  return cells
}

/**
 * The screen as text, with the cells under a secret component masked and the
 * cells under a hidden one blanked. Only the snapshot is changed; the app's own
 * screen keeps what it draws.
 */
function screenFor(renderer: CliRenderer, entries: readonly Entry[]): string[] {
  const buffer = renderer.currentRenderBuffer
  const columns = buffer.width
  const rows = buffer.height
  const text = decoder.decode(buffer.getRealCharBytes(true)).split('\n')
  const lines = Array.from({ length: rows }, (_, y) => (text[y] ?? '').trimEnd())
  let privacy: Uint8Array | undefined
  const privateRows = new Set<number>()
  for (const { el, privacy: kind } of entries) {
    if (!kind) continue
    privacy ??= new Uint8Array(columns * rows)
    const level = kind === 'hidden' ? 2 : 1
    const left = Math.max(0, Math.floor(el.screenX))
    const top = Math.max(0, Math.floor(el.screenY))
    const right = Math.min(columns, Math.ceil(el.screenX + el.width))
    const bottom = Math.min(rows, Math.ceil(el.screenY + el.height))
    for (let y = top; y < bottom; y++) {
      privateRows.add(y)
      for (let x = left; x < right; x++) {
        const at = y * columns + x
        if (level > privacy[at]!) privacy[at] = level
      }
    }
  }
  // Most rows have nothing private and are the text as is: only the others are read cell by cell.
  if (!privacy) return lines
  const chars = buffer.withBuffers((cells) => Uint32Array.from(cells.char))
  for (const y of privateRows) {
    const row = y * columns
    const cells = cellsOf(text[y] ?? '', chars, row, columns)
    let line = ''
    for (let x = 0; x < columns; x++) {
      if (cells[x] === '') continue
      // A wide character is one glyph over several cells: any private cell under it covers it whole.
      let width = 1
      let level = privacy[row + x]!
      while (x + width < columns && cells[x + width] === '') {
        level = Math.max(level, privacy[row + x + width]!)
        width++
      }
      line += level === 2 ? ' '.repeat(width) : level === 1 ? MASK.repeat(width) : cells[x]
    }
    lines[y] = line.trimEnd()
  }
  return lines
}

/**
 * The app's components for an AI agent, as two methods that are also its tools,
 * with the same names, input and output as {@link agentTools}: `snapshot` lists
 * what is drawn with its state, and `act` runs steps through each component's
 * own actions or its keys. While a step runs, `isAgentChange()` is true in the
 * components' change callbacks, so the app can tell, and `allow` can refuse a
 * step before it runs. Components with `agent="hidden"` are not listed, and the
 * values of ones with `agent="secret"` read `"[redacted]"`; both apply to the
 * components inside too.
 *
 * @param app - what `createApp` or `createTuiApp` returns
 *
 * @example
 * ```ts
 * const agent = createAgent(app)
 * ;(await agent.snapshot()).components // [{ ref: 'files', component: 'select', … }]
 * await agent.act({ steps: [{ ref: 'files', action: 'select', args: ['README.md'] }] })
 * ```
 */
export function createAgent(app: App<Renderable>, options: AgentOptions = {}): Agent {
  const found = app.runWithContext(() => inject(rendererInjectionKey))
  if (!found) {
    throw new Error('[vue-termui] createAgent() takes an app made by createApp or createTuiApp.')
  }
  const renderer: CliRenderer = found

  /**
   * Lets Vue flush and OpenTUI lay out and draw, so that the components and the
   * screen are what a person sees.
   */
  async function settle(): Promise<void> {
    // A frame can report changes (a Textarea's edits) that the app answers: draw until it is quiet.
    for (let pass = 0; pass < 3; pass++) {
      await nextTick()
      if (renderer.isDestroyed) return
      const { isRunning, hasScheduledRender } = renderer.getSchedulerState()
      if (pass > 0 && !hasScheduledRender) return
      let timer: ReturnType<typeof setTimeout> | undefined
      let onFrame: (() => void) | undefined
      let frame: Promise<void>
      if (isRunning) {
        // A live loop is never idle: its next frame has the changes.
        frame = new Promise<void>((resolve) => {
          onFrame = resolve
          renderer.once(CliRenderEvents.FRAME, resolve)
        })
      } else {
        renderer.requestRender()
        frame = renderer.idle()
      }
      await Promise.race([
        frame,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, FRAME_TIMEOUT)
        }),
      ])
      clearTimeout(timer)
      if (onFrame) renderer.off(CliRenderEvents.FRAME, onFrame)
    }
    await nextTick()
  }

  /** Every mounted, visible component that reports, in tree order. Hidden ones too. */
  function entries(): Entry[] {
    const list: Entry[] = []
    function walk(node: Renderable, inherited: Privacy): void {
      for (const child of node.getChildren() as AgentReporter[]) {
        if (!child.visible || child.isDestroyed) continue
        const report = child[AGENT_REPORT]
        const privacy = strictest(inherited, report?.props.agent)
        if (report) {
          list.push({
            el: child,
            ref: child.id,
            component: report.component,
            label: report.props.label ?? '',
            privacy,
            describe: report.describe,
          })
        }
        walk(child, privacy)
      }
    }
    walk(renderer.root, undefined)
    return list
  }

  function listed(): Entry[] {
    return entries().filter((entry) => entry.privacy !== 'hidden')
  }

  /** The ref of the component a renderable belongs to, or its own id. */
  function refOf(el: Renderable | null): string {
    for (let node = el as AgentReporter | null; node; node = node.parent as AgentReporter | null) {
      if (node[AGENT_REPORT]) return node.id
    }
    return el ? el.id : ''
  }

  function focusedRef(): string {
    return refOf(renderer.currentFocusedRenderable)
  }

  function read(): AgentSnapshot {
    const all = entries()
    const focused = focusedRef()
    return {
      components: all
        .filter((entry) => entry.privacy !== 'hidden')
        .map((entry) => {
          const description = entry.describe()
          const secret = entry.privacy === 'secret'
          return {
            ref: entry.ref,
            component: entry.component,
            label: entry.label,
            state: secret ? redact(description.state) : description.state,
            items: secret ? [] : description.items,
            actions: Object.keys(description.actions),
            focused: entry.ref === focused,
          }
        }),
      screen: screenFor(renderer, all),
    }
  }

  /**
   * The component a step names, by its ref or label. "ambiguous" when a ref and
   * a label, or two labels, name different components.
   */
  function resolve(ref: string): Entry | 'ambiguous' | null {
    const list = listed()
    const exact = list.filter((entry) => entry.ref === ref)
    const labels = list.filter((entry) => entry.label === ref)
    if (exact.length > 1 || labels.length > 1) {
      return 'ambiguous'
    }
    const byRef = exact[0]
    if (byRef) {
      return labels.some((entry) => entry.el !== byRef.el) ? 'ambiguous' : byRef
    }
    return labels[0] ?? null
  }

  /**
   * Whether the component that has the keys may receive an allowed step's keys:
   * the policy, with each component's answer kept so it is asked once. One the
   * agent doesn't list, like a hidden component, has an empty component and
   * label for `allow`, which must allow it by ref.
   */
  function approver(asked: AgentAction): (ref: string) => boolean {
    const { allow } = options
    if (!allow) return () => true
    const decided = new Map([[asked.ref, true]])
    return (ref) => {
      let allowed = decided.get(ref)
      if (allowed === undefined) {
        const known = listed().find((entry) => entry.ref === ref)
        allowed = allow({
          ...asked,
          ref,
          component: known ? known.component : '',
          label: known ? known.label : '',
        })
        decided.set(ref, allowed)
      }
      return allowed
    }
  }

  /** Delivers a step's keys one at a time, judging the component that takes each one. */
  async function deliver(
    step: AgentStep,
    keys: readonly ParsedKey[],
    mayTake: (ref: string) => boolean,
  ): Promise<string> {
    for (const key of keys) {
      if (!mayTake(focusedRef())) return 'refused'
      // Where the renderer hands every key it parses: global handlers first, then the focused component.
      renderer.keyInput.processParsedKey(key)
      // A character needs Vue only; a shortcut can depend on the layout (scrolling, wrapped lines).
      await (step.action === 'type' ? nextTick() : settle())
    }
    return ''
  }

  async function runHeld(
    step: AgentStep,
    keys: readonly ParsedKey[],
    entry: Entry | null,
    mayTake: (ref: string) => boolean,
  ): Promise<string> {
    if (!entry) {
      return step.action === 'press' || step.action === 'type'
        ? deliver(step, keys, mayTake)
        : `"${step.action}" needs a ref`
    }
    if (BUILT_IN.includes(step.action)) {
      if (!entry.el.focusable) return `${entry.ref} takes no keys`
      entry.el.focus()
      await nextTick()
      return step.action === 'focus' ? '' : deliver(step, keys, mayTake)
    }
    const actions = entry.describe().actions
    const call = actions[step.action]
    if (!call) {
      return `${entry.component} has no action "${step.action}"; it has ${[...Object.keys(actions), ...BUILT_IN].join(', ')}`
    }
    return call(step.args)
  }

  /**
   * Ends a step's focus transaction: delivers the focus and blur callbacks it
   * held when the policy allows their components, and puts the focus back when
   * it ended on a component the policy refuses.
   */
  async function release(
    record: AgentStepRecord,
    before: Renderable | null,
    mayTake: (ref: string) => boolean,
  ): Promise<boolean> {
    const blurred = new Set<Renderable>()
    for (let round = 0; ; round++) {
      await settle()
      const held = record.held.splice(0)
      const now = renderer.currentFocusedRenderable
      if (now !== before && !mayTake(refOf(now))) break
      if (!held.length) return true
      // A callback can move the focus again, which this checks the next time around.
      if (round === REDIRECTS) break
      for (const event of held) {
        if (!mayTake(refOf(event.el))) continue
        if (event.type === 'blur') blurred.add(event.el)
        event.deliver()
      }
    }
    const now = renderer.currentFocusedRenderable
    if (now !== before) {
      if (before && !before.isDestroyed) before.focus()
      else now?.blur()
    }
    await settle()
    // Nothing of the refused move is told, but a component that heard its blur hears its focus.
    for (const event of record.held.splice(0)) {
      if (event.el === before && event.type === 'focus' && blurred.has(event.el)) event.deliver()
    }
    return false
  }

  async function run(step: AgentStep, record: AgentStepRecord): Promise<string> {
    let entry: Entry | null = null
    if (step.ref) {
      const named = resolve(step.ref)
      if (named === 'ambiguous') return `ambiguous "${step.ref}"`
      if (!named) return `no component "${step.ref}"`
      entry = named
    }
    // Parsed once: the policy judges the very keys that go out.
    const keys: ParsedKey[] = []
    if (step.action === 'press' || step.action === 'type') {
      const typing = step.action === 'type'
      for (const key of typing ? [...step.args.join('')] : step.args) {
        const sequence = typing ? key : sequenceOf(key)
        if (!sequence) return `unknown key "${key}"`
        keys.push(keyOf(sequence))
      }
    }
    const asked: AgentAction = {
      ref: entry ? entry.ref : '',
      component: entry ? entry.component : '',
      label: entry ? entry.label : '',
      action: step.action,
      args: step.args,
      keys: keys.map(({ name, ctrl, shift, meta, option }) => ({
        name,
        ctrl,
        shift,
        meta,
        option,
      })),
    }
    if (options.allow && !options.allow(asked)) return 'refused'
    const mayTake = approver(asked)
    const before = renderer.currentFocusedRenderable
    let error = ''
    let kept = false
    try {
      error = await runHeld(step, keys, entry, mayTake)
    } finally {
      kept = await release(record, before, mayTake)
    }
    return kept ? error : 'refused'
  }

  async function act(input: { steps: readonly AgentStep[] }): Promise<AgentResult> {
    const changes: AgentChange[] = []
    let error = ''
    await settle()
    for (const step of input.steps) {
      const record = beginAgentStep()
      let failure = ''
      try {
        failure = await run(step, record)
      } finally {
        endAgentStep()
      }
      for (const change of record.changes) {
        // As it was when the change came and as it is now: the component can be gone, or private since.
        const privacy = strictest(change.privacy, agentPrivacy(change.el))
        // A hidden component's changes aren't the agent's to read.
        if (privacy === 'hidden') continue
        changes.push({
          ref: change.el.id,
          key: change.key,
          value: privacy === 'secret' ? REDACTED : change.value,
        })
      }
      if (failure) {
        error = `${step.ref || 'keys'} ${step.action}: ${failure}`
        break
      }
    }
    await settle()
    return { ok: error === '', error, changes, snapshot: read() }
  }

  // One call at a time: a step waits for frames, and two agents must not interleave.
  let queue: Promise<unknown> = Promise.resolve()
  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }

  return {
    snapshot: () =>
      inTurn(async () => {
        await settle()
        return read()
      }),
    act: (input) => inTurn(() => act(input)),
  }
}

/**
 * `snapshot` and `act` as tools for a model: names, descriptions and input
 * schemas. Run a call with the agent's method of the same name.
 */
export const agentTools: { name: string; description: string; inputSchema: object }[] = [
  {
    name: 'snapshot',
    description:
      "Lists the terminal app's components with their state, items and actions, and the screen as text.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'act',
    description:
      'Runs steps in order, each on a component by its ref or label: one of its actions, or focus, press (shortcuts like enter, down, ctrl+k) or type (text). A step with no ref presses or types into whatever has the keys. Stops at the first step that fails, and returns the changes and a new snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ref: { type: 'string' },
              action: { type: 'string' },
              args: { type: 'array', items: { type: 'string' } },
            },
            required: ['ref', 'action', 'args'],
            additionalProperties: false,
          },
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
]
