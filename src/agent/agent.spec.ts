// @vitest-environment node
import { createTestRenderer } from '@opentui/core/testing'
import { type Component, computed, defineComponent, h, ref } from '@vue/runtime-core'
import { afterEach, describe, expect, it } from 'vitest'
import { Box } from '../components/Box'
import { Input } from '../components/Input'
import { ScrollBox } from '../components/ScrollBox'
import { Select } from '../components/Select'
import { TabSelect } from '../components/TabSelect'
import { Text } from '../components/Text'
import { Textarea } from '../components/Textarea'
import { useAgentComponent } from '../composables/agent'
import { onKeyDown } from '../composables/keyboard'
import { createTuiApp } from '../renderer/index'
import { type AgentOptions, agentTools, createAgent } from './agent'
import { isAgentChange } from './report'

const files = [
  { name: 'README.md', description: '', value: 'readme' },
  { name: 'LICENSE', description: '', value: 'license' },
  { name: 'package.json', description: '', value: 'package' },
]

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function mount(root: Component, options?: AgentOptions, width = 30, height = 8) {
  const test = await createTestRenderer({ width, height })
  cleanups.push(() => test.renderer.destroy())
  const app = createTuiApp(test.renderer, root)
  app.mount()
  const realScreen = () =>
    test
      .captureCharFrame()
      .split('\n')
      .map((line) => line.trimEnd())
  return { agent: createAgent(app, options), renderer: test.renderer, test, realScreen }
}

function setup(options?: AgentOptions) {
  const state = { query: ref(''), file: ref(''), index: ref(0), token: ref('secret-value') }
  const sources: boolean[] = []
  const root = defineComponent(() => {
    const shown = computed(() =>
      files.filter((file) => file.name.toLowerCase().includes(state.query.value)),
    )
    return () =>
      h(Box, { flexDirection: 'column', width: 30, height: 8 }, () => [
        h(Input, {
          id: 'search',
          label: 'Search',
          autofocus: true,
          placeholder: 'Filter',
          modelValue: state.query.value,
          'onUpdate:modelValue': (value: string) => {
            state.query.value = value
            sources.push(isAgentChange())
          },
        }),
        h(Select, {
          id: 'files',
          label: 'Files',
          height: 3,
          showDescription: false,
          options: shown.value,
          modelValue: state.index.value,
          'onUpdate:modelValue': (index: number) => {
            state.index.value = index
            sources.push(isAgentChange())
          },
          onSelect: (option) => {
            state.file.value = String(option?.value ?? '')
            sources.push(isAgentChange())
          },
        }),
        h(Input, {
          id: 'token',
          agent: 'secret',
          placeholder: 'Token',
          modelValue: state.token.value,
          'onUpdate:modelValue': (value: string) => (state.token.value = value),
        }),
        h(Input, { id: 'internal', agent: 'hidden', modelValue: 'gone' }),
      ])
  })
  return mount(root, options).then((mounted) => ({ ...mounted, state, sources }))
}

/** Inputs in a column, each with its own value and callbacks. */
function fields(
  specs: Record<
    string,
    {
      label?: string
      agent?: 'secret' | 'hidden'
      autofocus?: boolean
      onFocus?: (focus: (id: string) => void) => void
      onBlur?: () => void
      onValue?: (value: string, focus: (id: string) => void) => void
    }
  >,
  options?: AgentOptions,
  onKey?: (name: string, focus: (id: string) => void) => void,
) {
  const values: Record<string, string> = {}
  const root = defineComponent(() => {
    const model = ref<Record<string, string>>({})
    const inputs: Record<string, { $el: { focus(): void } } | null> = {}
    const focus = (id: string) => inputs[id]?.$el.focus()
    onKeyDown((key) => onKey?.(key.name, focus))
    return () =>
      h(Box, { flexDirection: 'column' }, () =>
        Object.entries(specs).map(([id, spec]) =>
          h(Input, {
            id,
            key: id,
            ref: (instance: unknown) => {
              inputs[id] = instance as (typeof inputs)[string]
            },
            label: spec.label,
            agent: spec.agent,
            autofocus: spec.autofocus,
            modelValue: model.value[id] ?? '',
            'onUpdate:modelValue': (value: string) => {
              model.value = { ...model.value, [id]: value }
              values[id] = value
              spec.onValue?.(value, focus)
            },
            onFocus: () => spec.onFocus?.(focus),
            onBlur: () => spec.onBlur?.(),
          }),
        ),
      )
  })
  return mount(root, options, 20, 12).then((mounted) => ({
    ...mounted,
    values,
    focused: () => mounted.renderer.currentFocusedRenderable?.id ?? '',
  }))
}

describe('createAgent', () => {
  it('lists the components with their state, items and actions', async () => {
    const { agent } = await setup()
    const { components, screen } = await agent.snapshot()
    // a hidden component is left out
    expect(components.map((component) => component.ref)).toEqual(['search', 'files', 'token'])
    expect(components[0]).toEqual({
      ref: 'search',
      component: 'input',
      label: 'Search',
      state: { value: '', placeholder: 'Filter' },
      items: [],
      actions: ['setValue', 'submit'],
      focused: true,
    })
    const list = components[1]!
    expect(list.component).toBe('select')
    expect(list.label).toBe('Files')
    expect(list.state).toEqual({ value: '', highlighted: 'readme' })
    expect(list.items).toEqual([
      { value: 'readme', label: 'README.md' },
      { value: 'license', label: 'LICENSE' },
      { value: 'package', label: 'package.json' },
    ])
    expect(list.actions).toEqual(['select', 'highlight'])
    expect(list.focused).toBe(false)
    expect(screen).toHaveLength(8)
    expect(screen[0]).toBe('Filter')
    expect(screen[1]).toContain('README.md')
  })

  it('gives a component without an id a ref that stays the same', async () => {
    const { agent } = await mount(defineComponent(() => () => h(Input, { modelValue: '' })))
    const first = (await agent.snapshot()).components[0]!.ref
    expect(first).not.toBe('')
    const result = await agent.act({ steps: [{ ref: first, action: 'setValue', args: ['x'] }] })
    expect(result.ok).toBe(true)
    expect(result.snapshot.components[0]!.ref).toBe(first)
  })

  it("reads a secret component's values redacted", async () => {
    const { agent, state } = await setup()
    const token = (await agent.snapshot()).components[2]!
    expect(token.state).toEqual({ value: '[redacted]', placeholder: '[redacted]' })
    const result = await agent.act({
      steps: [{ ref: 'token', action: 'setValue', args: ['other'] }],
    })
    expect(result.ok).toBe(true)
    expect(state.token.value).toBe('other')
    expect(result.changes).toEqual([{ ref: 'token', key: 'value', value: '[redacted]' }])
  })

  it('masks secret text and blanks hidden text, while the screen keeps it', async () => {
    const { agent, realScreen } = await mount(
      defineComponent(
        () => () =>
          h(Box, { flexDirection: 'column' }, () => [
            h(Input, { id: 'public', modelValue: 'public' }),
            h(Box, { border: true, width: 12 }, () =>
              h(Input, { id: 'secret', agent: 'secret', modelValue: 's3cret', width: 8 }),
            ),
            h(Input, { id: 'hidden', agent: 'hidden', modelValue: 'gone', width: 6 }),
          ]),
      ),
      undefined,
      20,
      6,
    )
    const { screen } = await agent.snapshot()
    expect(screen[0]).toBe('public')
    // only the cells of the component, inside the border around it
    expect(screen[2]).toBe('│########  │')
    expect(screen[4]).toBe('')
    expect(JSON.stringify(screen)).not.toContain('s3cret')
    expect(JSON.stringify(screen)).not.toContain('gone')
    const real = realScreen()
    expect(real[0]).toBe('public')
    expect(real[2]).toBe('│s3cret    │')
    expect(real[4]).toBe('gone')
  })

  it('masks or blanks the whole of a wide character beside a private cell', async () => {
    const overlay = (agent: 'secret' | 'hidden', top: number) =>
      h(Input, { agent, modelValue: '', position: 'absolute', left: 1, top, width: 1, zIndex: -1 })
    const { agent, realScreen } = await mount(
      defineComponent(
        () => () =>
          h(Box, { flexDirection: 'column', width: 10, height: 2 }, () => [
            overlay('hidden', 0),
            overlay('secret', 1),
            h(Text, () => '漢x'),
            h(Text, () => '漢x'),
          ]),
      ),
      undefined,
      10,
      2,
    )
    const { screen } = await agent.snapshot()
    expect(realScreen().slice(0, 2)).toEqual(['漢x', '漢x'])
    expect(screen[0]).toBe('  x')
    expect(screen[1]).toBe('##x')
  })

  it('keeps wide characters and emoji whole in the screen text', async () => {
    const { agent } = await mount(
      defineComponent(() => () => h(Text, () => '漢字 👍 ok')),
      undefined,
      20,
      2,
    )
    expect((await agent.snapshot()).screen[0]).toBe('漢字 👍 ok')
  })

  it('runs steps through actions and keys, and its changes report the agent', async () => {
    const { agent, state, sources } = await setup()
    const result = await agent.act({
      steps: [
        { ref: 'Search', action: 'type', args: ['e'] },
        { ref: 'files', action: 'press', args: ['down', 'enter'] },
      ],
    })
    expect(result.error).toBe('')
    expect(result.ok).toBe(true)
    expect(state.query.value).toBe('e')
    // "e" keeps README.md, LICENSE and package.json; down moves to LICENSE
    expect(state.file.value).toBe('license')
    expect(result.changes).toEqual([
      { ref: 'search', key: 'value', value: 'e' },
      { ref: 'files', key: 'highlighted', value: 'license' },
      { ref: 'files', key: 'value', value: 'license' },
    ])
    expect(sources).toEqual([true, true, true])
    expect(result.snapshot.components.find((c) => c.ref === 'files')?.focused).toBe(true)
    expect(result.snapshot.components[1]!.state).toEqual({
      value: 'license',
      highlighted: 'license',
    })
  })

  it("does not report the agent for a person's change", async () => {
    const { agent, sources, test, state } = await setup()
    await agent.act({ steps: [{ ref: 'search', action: 'type', args: ['a'] }] })
    await test.mockInput.typeText('b')
    expect(state.query.value).toBe('ab')
    expect(sources).toEqual([true, false])
  })

  it('says why a step cannot run, and does not run the steps after it', async () => {
    const { agent, state } = await setup()
    const result = await agent.act({
      steps: [
        { ref: 'files', action: 'select', args: ['nothing'] },
        { ref: 'files', action: 'select', args: ['license'] },
      ],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('files select: no item "nothing"')
    expect(state.file.value).toBe('')
    expect(
      (await agent.act({ steps: [{ ref: 'files', action: 'explode', args: [] }] })).error,
    ).toBe(
      'files explode: select has no action "explode"; it has select, highlight, focus, press, type',
    )
    expect(
      (await agent.act({ steps: [{ ref: 'nowhere', action: 'focus', args: [] }] })).error,
    ).toBe('nowhere focus: no component "nowhere"')
    expect((await agent.act({ steps: [{ ref: '', action: 'focus', args: [] }] })).error).toBe(
      'keys focus: "focus" needs a ref',
    )
    expect(
      (await agent.act({ steps: [{ ref: 'search', action: 'press', args: ['nokey'] }] })).error,
    ).toBe('search press: unknown key "nokey"')
    // a hidden component has no ref for the agent
    expect(
      (await agent.act({ steps: [{ ref: 'internal', action: 'setValue', args: ['x'] }] })).error,
    ).toBe('internal setValue: no component "internal"')
  })

  it('selects and highlights by action', async () => {
    const { agent, state } = await setup()
    const highlighted = await agent.act({
      steps: [{ ref: 'Files', action: 'highlight', args: ['package'] }],
    })
    expect(highlighted.changes).toEqual([{ ref: 'files', key: 'highlighted', value: 'package' }])
    expect(state.index.value).toBe(2)
    expect(state.file.value).toBe('')
    const selected = await agent.act({
      steps: [{ ref: 'Files', action: 'select', args: ['license'] }],
    })
    expect(selected.ok).toBe(true)
    expect(state.file.value).toBe('license')
    expect(state.index.value).toBe(1)
  })

  it('refuses a step that allow refuses, before it runs', async () => {
    const asked: unknown[] = []
    const { agent, state } = await setup({
      allow: (action) => {
        asked.push(action)
        return action.component !== 'select'
      },
    })
    const result = await agent.act({
      steps: [{ ref: 'Files', action: 'select', args: ['license'] }],
    })
    expect(result.error).toBe('Files select: refused')
    expect(state.file.value).toBe('')
    expect(asked).toEqual([
      {
        ref: 'files',
        component: 'select',
        label: 'Files',
        action: 'select',
        args: ['license'],
        keys: [],
      },
    ])
  })

  it('submits an input like Enter does, when the app listens', async () => {
    const entered: string[] = []
    const { agent } = await mount(
      defineComponent(
        () => () =>
          h(Box, { flexDirection: 'column' }, () => [
            h(Input, { id: 'with', modelValue: 'go', onEnter: (value) => entered.push(value) }),
            h(Input, { id: 'without', modelValue: '' }),
          ]),
      ),
    )
    expect((await agent.act({ steps: [{ ref: 'with', action: 'submit', args: [] }] })).ok).toBe(
      true,
    )
    expect(entered).toEqual(['go'])
    expect(
      (await agent.act({ steps: [{ ref: 'without', action: 'submit', args: [] }] })).error,
    ).toBe('without submit: it has no onEnter')
  })

  it('presses keys the way a person does: global handlers, modifiers, the focused part', async () => {
    const keys: string[] = []
    const { agent } = await mount(
      defineComponent(() => {
        onKeyDown((key) => {
          keys.push(
            [key.ctrl && 'ctrl', key.meta && 'alt', key.shift && 'shift', key.name]
              .filter(Boolean)
              .join('+'),
          )
        })
        return () => h(Input, { id: 'field', modelValue: '' })
      }),
    )
    const result = await agent.act({
      steps: [
        { ref: '', action: 'press', args: ['ctrl+k', 'escape', 'shift+tab', 'alt+enter', 'f5'] },
        { ref: '', action: 'press', args: ['ctrl+shift+up', 'pagedown', 'x', 'space'] },
      ],
    })
    expect(result.error).toBe('')
    expect(keys).toEqual([
      'ctrl+k',
      'escape',
      'shift+tab',
      'alt+return',
      'f5',
      'ctrl+shift+up',
      'pagedown',
      'x',
      'space',
    ])
    // nothing has the focus, so no component took the keys
    expect(result.changes).toEqual([])
  })

  it('edits a textarea, and reports its changes', async () => {
    const value = ref('')
    const submitted: string[] = []
    const { agent } = await mount(
      defineComponent(
        () => () =>
          h(Textarea, {
            id: 'notes',
            label: 'Notes',
            height: 3,
            width: 20,
            modelValue: value.value,
            'onUpdate:modelValue': (text: string) => (value.value = text),
            onSubmit: (text: string) => submitted.push(text),
          }),
      ),
    )
    const result = await agent.act({
      steps: [
        { ref: 'Notes', action: 'type', args: ['hi'] },
        { ref: 'Notes', action: 'press', args: ['enter'] },
        { ref: 'Notes', action: 'type', args: ['you'] },
        { ref: 'Notes', action: 'submit', args: [] },
      ],
    })
    expect(result.error).toBe('')
    expect(value.value).toBe('hi\nyou')
    expect(submitted).toEqual(['hi\nyou'])
    expect(result.changes.at(-1)).toEqual({ ref: 'notes', key: 'value', value: 'hi\nyou' })
    expect(result.snapshot.components[0]!.state.value).toBe('hi\nyou')
    expect(result.snapshot.screen.slice(0, 2)).toEqual(['hi', 'you'])

    const replaced = await agent.act({
      steps: [{ ref: 'notes', action: 'setValue', args: ['new'] }],
    })
    expect(value.value).toBe('new')
    expect(replaced.changes).toEqual([{ ref: 'notes', key: 'value', value: 'new' }])
  })

  it('selects a tab', async () => {
    const index = ref(0)
    const picked: number[] = []
    const { agent } = await mount(
      defineComponent(
        () => () =>
          h(TabSelect, {
            id: 'tabs',
            width: '100%',
            options: [
              { name: 'Home', description: 'home' },
              { name: 'Files', description: 'files' },
            ],
            modelValue: index.value,
            'onUpdate:modelValue': (value: number) => (index.value = value),
            onSelected: (_option, at) => picked.push(at),
          }),
      ),
    )
    const tabs = (await agent.snapshot()).components[0]!
    expect(tabs.component).toBe('tabs')
    expect(tabs.items).toEqual([
      { value: 'Home', label: 'Home' },
      { value: 'Files', label: 'Files' },
    ])
    const result = await agent.act({ steps: [{ ref: 'tabs', action: 'select', args: ['Files'] }] })
    expect(result.ok).toBe(true)
    expect(index.value).toBe(1)
    expect(picked).toEqual([1])
    expect(result.changes).toEqual([
      { ref: 'tabs', key: 'highlighted', value: 'Files' },
      { ref: 'tabs', key: 'value', value: 'Files' },
    ])
    const back = await agent.act({ steps: [{ ref: 'tabs', action: 'press', args: ['left'] }] })
    expect(back.ok).toBe(true)
    expect(index.value).toBe(0)
  })

  it('scrolls a scroll box', async () => {
    const { agent } = await mount(
      defineComponent(
        () => () =>
          h(ScrollBox, { id: 'log', height: 4, width: 20 }, () =>
            Array.from({ length: 12 }, (_, line) => h(Text, { key: line }, () => `line ${line}`)),
          ),
      ),
    )
    const before = await agent.snapshot()
    expect(before.components[0]!.component).toBe('scrollbox')
    expect(before.components[0]!.state).toMatchObject({ scrollTop: 0, scrollHeight: 12 })
    expect(before.screen[0]).toContain('line 0')
    const result = await agent.act({ steps: [{ ref: 'log', action: 'scrollTo', args: ['5'] }] })
    expect(result.error).toBe('')
    expect(result.changes).toEqual([{ ref: 'log', key: 'scrollTop', value: 5 }])
    expect(result.snapshot.screen[0]).toContain('line 5')
    expect(
      (await agent.act({ steps: [{ ref: 'log', action: 'scrollBy', args: ['up'] }] })).error,
    ).toBe('log scrollBy: "up" is not a number')
  })

  it("lists an app's own component, and runs its actions", async () => {
    const open = ref(false)
    const { agent, renderer } = await mount(
      defineComponent(() => {
        const box = ref<{ $el: never } | null>(null)
        const { changed } = useAgentComponent(box, {
          component: 'dialog',
          label: 'Confirm',
          state: () => ({ open: open.value }),
          actions: {
            open: () => {
              if (open.value) return 'it is open'
              open.value = true
              changed('open', true)
            },
          },
        })
        return () =>
          h(Box, { ref: box, id: 'confirm', border: true, width: 12, height: 3 }, () =>
            open.value ? h(Text, () => 'Delete?') : null,
          )
      }),
    )
    expect((await agent.snapshot()).components).toEqual([
      {
        ref: 'confirm',
        component: 'dialog',
        label: 'Confirm',
        state: { open: false },
        items: [],
        actions: ['open'],
        focused: false,
      },
    ])
    const step = { ref: 'Confirm', action: 'open', args: [] }
    const result = await agent.act({ steps: [step] })
    expect(result.changes).toEqual([{ ref: 'confirm', key: 'open', value: true }])
    expect(result.snapshot.screen[1]).toBe('│Delete?   │')
    expect((await agent.act({ steps: [step] })).error).toBe('Confirm open: it is open')
    expect((await agent.act({ steps: [{ ...step, action: 'focus' }] })).error).toBe(
      'Confirm focus: confirm takes no keys',
    )
    expect(renderer.currentFocusedRenderable).toBe(null)
  })

  it("hides a region with an app's own component", async () => {
    const { agent } = await mount(
      defineComponent(() => {
        const box = ref(null)
        useAgentComponent(box, { component: 'balance', agent: 'hidden' })
        return () =>
          h(Box, { flexDirection: 'column' }, () => [
            h(Text, () => 'Balance'),
            h(Box, { ref: box }, () => h(Text, () => '1,000,000')),
          ])
      }),
    )
    const { components, screen } = await agent.snapshot()
    expect(components).toEqual([])
    expect(screen.slice(0, 2)).toEqual(['Balance', ''])
  })

  it('has the tools snapshot and act', () => {
    expect(agentTools.map((tool) => tool.name)).toEqual(['snapshot', 'act'])
  })

  it('rejects a name that matches two components', async () => {
    const { agent, values } = await fields({
      one: { label: 'Field' },
      two: { label: 'Field' },
      three: { label: 'one' },
    })
    const result = await agent.act({ steps: [{ ref: 'Field', action: 'type', args: ['x'] }] })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('Field type: ambiguous "Field"')
    // a ref and a label that name different components
    expect((await agent.act({ steps: [{ ref: 'one', action: 'type', args: ['x'] }] })).error).toBe(
      'one type: ambiguous "one"',
    )
    expect(values).toEqual({})
  })

  it('checks the receiving component before each character', async () => {
    const { agent, values } = await fields(
      {
        allowed: { label: 'Allowed', onValue: (value, focus) => value && focus('denied') },
        denied: {},
      },
      { allow: (action) => action.ref !== 'denied' },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'type', args: ['ab'] }] })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('allowed type: refused')
    expect(values).toEqual({ allowed: 'a' })
  })

  it('checks the receiving component before each shortcut', async () => {
    const { agent, values, focused } = await fields(
      { allowed: { autofocus: true }, denied: {} },
      { allow: (action) => action.ref !== 'denied' },
      // the app moves the focus on Tab, as a focus manager does
      (key, focus) => key === 'tab' && focus('denied'),
    )
    const result = await agent.act({
      steps: [{ ref: 'allowed', action: 'press', args: ['tab', 'x'] }],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('allowed press: refused')
    expect(values).toEqual({})
    expect(focused()).toBe('allowed')
  })

  it('denies a hidden component that takes the keys unless the policy allows it', async () => {
    const calls: string[] = []
    const { agent, values } = await fields(
      {
        start: { autofocus: true },
        allowed: { onValue: (_value, focus) => focus('denied') },
        denied: { agent: 'hidden' },
      },
      {
        allow: (action) => {
          calls.push(`${action.ref}:${action.component}`)
          return action.ref !== 'denied'
        },
      },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'type', args: ['xy'] }] })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('allowed type: refused')
    expect(values).toEqual({ allowed: 'x' })
    // the step, then the hidden component by its ref, with no component name
    expect(calls).toEqual(['allowed:input', 'denied:'])
  })

  it('lets a hidden component take the keys when the policy allows its ref', async () => {
    const { agent, values } = await fields(
      {
        allowed: { onValue: (_value, focus) => focus('internal') },
        internal: { agent: 'hidden' },
      },
      { allow: () => true },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'type', args: ['xy'] }] })
    expect(result.ok).toBe(true)
    expect(values).toEqual({ allowed: 'x', internal: 'y' })
    // what a hidden component hears is not the agent's to read
    expect(result.changes).toEqual([{ ref: 'allowed', key: 'value', value: 'x' }])
  })

  it('checks the receiver before each key of a step with no ref', async () => {
    const calls: string[] = []
    const { agent, values } = await fields(
      {
        allowed: { autofocus: true, onValue: (value, focus) => value && focus('denied') },
        denied: {},
      },
      {
        allow: (action) => {
          calls.push(action.ref)
          return action.ref !== 'denied'
        },
      },
    )
    const result = await agent.act({ steps: [{ ref: '', action: 'type', args: ['ab'] }] })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('keys type: refused')
    expect(values).toEqual({ allowed: 'a' })
    expect(calls).toEqual(['', 'allowed', 'denied'])
  })

  for (const hidden of [false, true]) {
    const kind = hidden ? 'hidden' : 'visible'

    it(`refuses a focus step whose onFocus redirects to a denied component (${kind})`, async () => {
      let deniedFocus = 0
      const { agent, focused } = await fields(
        {
          start: { autofocus: true },
          allowed: { onFocus: (focus) => focus('denied') },
          denied: { agent: hidden ? 'hidden' : undefined, onFocus: () => deniedFocus++ },
        },
        { allow: (action) => action.ref !== 'denied' },
      )
      expect(focused()).toBe('start')
      const result = await agent.act({ steps: [{ ref: 'allowed', action: 'focus', args: [] }] })
      expect(result.ok).toBe(false)
      expect(result.error).toBe('allowed focus: refused')
      expect(deniedFocus).toBe(0)
      expect(focused()).toBe('start')
    })

    it(`refuses a type step that moves the focus to a denied component (${kind})`, async () => {
      let deniedFocus = 0
      const { agent, focused, values } = await fields(
        {
          allowed: { autofocus: true, onValue: (value, focus) => value && focus('denied') },
          denied: { agent: hidden ? 'hidden' : undefined, onFocus: () => deniedFocus++ },
        },
        { allow: (action) => action.ref !== 'denied' },
      )
      const result = await agent.act({ steps: [{ ref: 'allowed', action: 'type', args: ['ab'] }] })
      expect(result.error).toBe('allowed type: refused')
      expect(values).toEqual({ allowed: 'a' })
      expect(deniedFocus).toBe(0)
      expect(focused()).toBe('allowed')
    })
  }

  it('follows a two-hop redirect and refuses the denied end', async () => {
    let middleFocus = 0
    let deniedFocus = 0
    const { agent, focused } = await fields(
      {
        start: { autofocus: true },
        allowed: { onFocus: (focus) => focus('middle') },
        middle: {
          onFocus: (focus) => {
            middleFocus++
            focus('denied')
          },
        },
        denied: { onFocus: () => deniedFocus++ },
      },
      { allow: (action) => action.ref !== 'denied' },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'focus', args: [] }] })
    expect(result.error).toBe('allowed focus: refused')
    expect(middleFocus).toBe(1)
    expect(deniedFocus).toBe(0)
    expect(focused()).toBe('start')
  })

  it('follows exactly eight redirect callbacks', async () => {
    const counts = Array.from({ length: 10 }, () => 0)
    let lastFocus = 0
    const specs: Parameters<typeof fields>[0] = { start: { autofocus: true } }
    for (let index = 0; index < 10; index++) {
      specs[`a${index}`] = {
        onFocus: (focus) => {
          counts[index]!++
          focus(index < 9 ? `a${index + 1}` : 'last')
        },
      }
    }
    specs.last = { onFocus: () => lastFocus++ }
    const { agent, focused } = await fields(specs)
    const result = await agent.act({ steps: [{ ref: 'a0', action: 'focus', args: [] }] })
    expect(result.error).toBe('a0 focus: refused')
    expect(counts).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0])
    expect(lastFocus).toBe(0)
    expect(focused()).toBe('start')
  })

  it('does not fire the onFocus of a restored component again', async () => {
    let startFocus = 0
    let startBlur = 0
    const { agent, focused } = await fields(
      {
        start: { autofocus: true, onFocus: () => startFocus++, onBlur: () => startBlur++ },
        allowed: {},
        denied: {},
      },
      { allow: (action) => action.ref !== 'denied' },
    )
    expect(startFocus).toBe(1)
    const result = await agent.act({ steps: [{ ref: 'denied', action: 'focus', args: [] }] })
    expect(result.error).toBe('denied focus: refused')
    expect([startFocus, startBlur]).toEqual([1, 0])
    expect(focused()).toBe('start')
  })

  it('runs an allowed action when an unrelated denied component keeps the focus', async () => {
    const { agent, focused, values } = await fields(
      { denied: { autofocus: true }, allowed: {} },
      { allow: (action) => action.ref !== 'denied' },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'setValue', args: ['x'] }] })
    expect(result.error).toBe('')
    expect(values).toEqual({ allowed: 'x' })
    expect(focused()).toBe('denied')
  })

  it('does not deliver the onBlur of a denied component the focus moves off', async () => {
    let deniedBlur = 0
    let allowedFocus = 0
    const { agent, focused } = await fields(
      {
        denied: { autofocus: true, onBlur: () => deniedBlur++ },
        allowed: { onFocus: () => allowedFocus++ },
      },
      { allow: (action) => action.ref !== 'denied' },
    )
    const result = await agent.act({ steps: [{ ref: 'allowed', action: 'focus', args: [] }] })
    expect(result.error).toBe('')
    expect(deniedBlur).toBe(0)
    expect(allowedFocus).toBe(1)
    expect(focused()).toBe('allowed')
  })

  it('delivers focus and blur callbacks of an allowed move once', async () => {
    const events: string[] = []
    const { agent } = await fields({
      first: { autofocus: true, onBlur: () => events.push('blur first') },
      second: { onFocus: () => events.push('focus second') },
    })
    const result = await agent.act({ steps: [{ ref: 'second', action: 'focus', args: [] }] })
    expect(result.ok).toBe(true)
    expect(events).toEqual(['blur first', 'focus second'])
  })

  for (const privacy of ['secret', 'hidden'] as const) {
    it(`keeps the changes of a ${privacy} component that its own change removes`, async () => {
      const pin = ref('')
      const { agent } = await mount(
        defineComponent(
          () => () =>
            h(Box, { flexDirection: 'column' }, () => [
              pin.value.length < 4
                ? h(Input, {
                    id: 'pin',
                    agent: privacy,
                    autofocus: true,
                    modelValue: pin.value,
                    'onUpdate:modelValue': (value: string) => (pin.value = value),
                  })
                : h(Text, () => 'Done'),
            ]),
        ),
      )
      // a hidden component has no ref: it takes the keys through the focus
      const result = await agent.act({
        steps: [{ ref: privacy === 'secret' ? 'pin' : '', action: 'type', args: ['1234'] }],
      })
      expect(result.error).toBe('')
      expect(pin.value).toBe('1234')
      expect(result.snapshot.components).toEqual([])
      expect(result.changes).toEqual(
        privacy === 'secret'
          ? Array.from({ length: 4 }, () => ({ ref: 'pin', key: 'value', value: '[redacted]' }))
          : [],
      )
    })
  }

  /** An input and a select inside a box that reports to agents with a privacy. */
  function region(privacy: 'secret' | 'hidden', options?: AgentOptions) {
    const state = { iban: ref(''), account: ref('') }
    const root = defineComponent(() => {
      const box = ref(null)
      useAgentComponent(box, {
        component: 'balance',
        agent: privacy,
        state: () => ({ total: 1000 }),
      })
      return () =>
        h(Box, { flexDirection: 'column' }, () => [
          h(Input, { id: 'public', modelValue: '' }),
          h(Box, { ref: box, id: 'region', flexDirection: 'column' }, () => [
            h(Box, () =>
              h(Input, {
                id: 'iban',
                label: 'IBAN',
                autofocus: true,
                width: 10,
                modelValue: state.iban.value,
                'onUpdate:modelValue': (value: string) => (state.iban.value = value),
              }),
            ),
            h(Select, {
              id: 'accounts',
              height: 2,
              showDescription: false,
              options: [
                { name: 'Savings', description: '', value: 'savings' },
                { name: 'Checking', description: '', value: 'checking' },
              ],
              onSelect: (option) => (state.account.value = String(option?.value ?? '')),
            }),
          ]),
        ])
    })
    return mount(root, options).then((mounted) => ({ ...mounted, state }))
  }

  it('leaves out the components inside a hidden one', async () => {
    const { agent, state } = await region('hidden')
    const { components } = await agent.snapshot()
    expect(components.map((component) => component.ref)).toEqual(['public'])
    const byRef = await agent.act({ steps: [{ ref: 'iban', action: 'setValue', args: ['x'] }] })
    expect(byRef.error).toBe('iban setValue: no component "iban"')
    const byLabel = await agent.act({ steps: [{ ref: 'IBAN', action: 'type', args: ['x'] }] })
    expect(byLabel.error).toBe('IBAN type: no component "IBAN"')
    expect(
      (await agent.act({ steps: [{ ref: 'accounts', action: 'select', args: ['checking'] }] }))
        .error,
    ).toBe('accounts select: no component "accounts"')
    expect(state.iban.value).toBe('')
    expect(state.account.value).toBe('')
    // it has the focus, and no policy refuses it: its changes are still not the agent's to read
    const typed = await agent.act({ steps: [{ ref: '', action: 'type', args: ['zz'] }] })
    expect(typed.error).toBe('')
    expect(state.iban.value).toBe('zz')
    expect(typed.changes).toEqual([])
    expect(JSON.stringify(typed.snapshot)).not.toContain('zz')
  })

  it('asks the policy by ref for a component inside a hidden one that takes the keys', async () => {
    const calls: string[] = []
    const { agent, state } = await region('hidden', {
      allow: (action) => {
        calls.push(`${action.ref}:${action.component}`)
        return action.ref !== 'iban'
      },
    })
    const result = await agent.act({ steps: [{ ref: '', action: 'type', args: ['x'] }] })
    expect(result.error).toBe('keys type: refused')
    expect(state.iban.value).toBe('')
    expect(calls).toEqual([':', 'iban:'])
  })

  it('redacts the components inside a secret one, and their changes', async () => {
    const { agent, state } = await region('secret')
    const { components } = await agent.snapshot()
    expect(components.map((component) => component.ref)).toEqual([
      'public',
      'region',
      'iban',
      'accounts',
    ])
    expect(components[1]!.state).toEqual({ total: '[redacted]' })
    expect(components[2]!.state).toEqual({ value: '[redacted]', placeholder: '[redacted]' })
    expect(components[3]!.state).toEqual({ value: '[redacted]', highlighted: '[redacted]' })
    expect(components[3]!.items).toEqual([])
    const result = await agent.act({
      steps: [
        { ref: 'iban', action: 'setValue', args: ['DE89'] },
        { ref: 'accounts', action: 'select', args: ['checking'] },
      ],
    })
    expect(result.error).toBe('')
    expect(state.iban.value).toBe('DE89')
    expect(state.account.value).toBe('checking')
    expect(result.changes).toEqual([
      { ref: 'iban', key: 'value', value: '[redacted]' },
      { ref: 'accounts', key: 'highlighted', value: '[redacted]' },
      { ref: 'accounts', key: 'value', value: '[redacted]' },
    ])
    expect(JSON.stringify(result)).not.toContain('DE89')
    expect(JSON.stringify(result)).not.toContain('hecking')
  })

  describe('a policy that refuses a key', () => {
    function quitting() {
      const heard: string[] = []
      return fields(
        { field: { autofocus: true }, other: {} },
        { allow: (step) => !step.keys.some((key) => key.name === 'q') },
        (name) => heard.push(name),
      ).then((mounted) => ({ ...mounted, heard }))
    }

    for (const step of [
      { ref: '', action: 'press', args: ['q'] },
      { ref: '', action: 'press', args: ['Q'] },
      { ref: '', action: 'press', args: ['shift+q'] },
      { ref: '', action: 'press', args: ['down', 'q'] },
      { ref: '', action: 'type', args: ['q'] },
      { ref: 'other', action: 'type', args: ['aqua'] },
      { ref: 'other', action: 'press', args: ['q'] },
    ]) {
      it(`refuses ${step.action} ${JSON.stringify(step.args)} on "${step.ref}"`, async () => {
        const { agent, heard, values, focused } = await quitting()
        const result = await agent.act({ steps: [step] })
        expect(result.ok).toBe(false)
        expect(result.error).toBe(`${step.ref || 'keys'} ${step.action}: refused`)
        expect(heard).toEqual([])
        expect(values).toEqual({})
        expect(focused()).toBe('field')
      })
    }

    it('lets the other keys through', async () => {
      const { agent, heard, values } = await quitting()
      const result = await agent.act({
        steps: [
          { ref: '', action: 'type', args: ['ab'] },
          { ref: 'other', action: 'press', args: ['x', 'ctrl+k'] },
          { ref: 'other', action: 'setValue', args: ['quit'] },
        ],
      })
      expect(result.error).toBe('')
      expect(heard).toEqual(['a', 'b', 'x', 'k'])
      expect(values).toEqual({ field: 'ab', other: 'quit' })
    })
  })

  it('gives allow the keys of a step as handlers get them', async () => {
    const asked: unknown[] = []
    const { agent } = await fields(
      { field: { autofocus: true } },
      {
        allow: (action) => {
          asked.push(action.keys)
          return false
        },
      },
    )
    await agent.act({ steps: [{ ref: '', action: 'press', args: ['ctrl+k', 'Q', 'alt+enter'] }] })
    await agent.act({ steps: [{ ref: 'field', action: 'type', args: ['a', 'B'] }] })
    await agent.act({ steps: [{ ref: 'field', action: 'setValue', args: ['q'] }] })
    const key = (name: string, on: Record<string, boolean> = {}) => ({
      name,
      ctrl: false,
      shift: false,
      meta: false,
      option: false,
      ...on,
    })
    expect(asked).toEqual([
      [
        key('k', { ctrl: true }),
        key('q', { shift: true }),
        key('return', { meta: true, option: true }),
      ],
      [key('a'), key('b', { shift: true })],
      [],
    ])
  })

  it('fails on an unknown key before any key of the step goes out', async () => {
    const heard: string[] = []
    const { agent } = await fields({ field: { autofocus: true } }, undefined, (name) =>
      heard.push(name),
    )
    const result = await agent.act({ steps: [{ ref: '', action: 'press', args: ['x', 'nokey'] }] })
    expect(result.error).toBe('keys press: unknown key "nokey"')
    expect(heard).toEqual([])
  })
})
