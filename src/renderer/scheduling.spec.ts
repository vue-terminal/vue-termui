// @vitest-environment node
import { createTestRenderer } from '@opentui/core/testing'
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  watch,
} from '@vue/runtime-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNodeOps } from './nodeOps'
import { createTuiApp } from './index'
import { onKeyDown } from '../composables/keyboard'
import { useCurrentFocusedElement } from '../composables/focus'
import type { Renderable } from '@opentui/core'
import type { TestRendererSetup } from '@opentui/core/testing'

// Mutations must repaint in the same tick, including when a key handler also
// calls an imperative `focus()` (the Sidebar arrow-nav case). OpenTUI < 0.6
// swallowed renders here; its native scene renderer no longer does. The test
// renderer never reproduced that bug, so a pty check of the Sidebar is the
// real guard.
describe('render scheduling', () => {
  let test: TestRendererSetup

  beforeEach(async () => {
    test = await createTestRenderer({ width: 24, height: 8 })
  })

  afterEach(() => {
    test.renderer.destroy()
  })

  it('repaints a reactive text change without a manual render', async () => {
    const { render } = createRenderer(createNodeOps(test.renderer))
    const label = ref('first')
    const App = defineComponent({
      setup() {
        return () => h('tui-box', null, [h('tui-text', null, label.value)])
      },
    })
    render(h(App), test.renderer.root)
    await test.flush()
    expect(test.captureCharFrame()).toContain('first')

    // No manual `renderOnce()` here: the mutation itself must drive the render.
    label.value = 'second'
    await nextTick()
    await test.flush()

    const frame = test.captureCharFrame()
    expect(frame).toContain('second')
    expect(frame).not.toContain('first')
  })

  it('reflects a focus-driven reactive change in the same keystroke', async () => {
    // Mirrors the Sidebar arrow-nav case: a key handler that both calls an
    // imperative `focus()` (which synchronously requests a render) and triggers
    // a reactive `focused` change consumed by the rendered output.
    const app = createTuiApp(
      test.renderer,
      defineComponent({
        setup() {
          const aEl = shallowRef<Renderable | null>(null)
          const bEl = shallowRef<Renderable | null>(null)
          const currentFocused = useCurrentFocusedElement()
          const aFocused = computed(() => !!aEl.value && currentFocused.value === aEl.value)
          const bFocused = computed(() => !!bEl.value && currentFocused.value === bEl.value)
          // Mark focusable, and autoFocus `a`, once each element mounts.
          watch(aEl, (el) => {
            if (!el) return
            el.focusable = true
            el.focus()
          })
          watch(bEl, (el) => {
            if (el) el.focusable = true
          })
          onKeyDown((key) => {
            if (key.name === 'x') bEl.value?.focus()
          })
          return () =>
            h('tui-box', null, [
              h(
                'tui-box',
                {
                  ref: (c: unknown) => {
                    aEl.value = (c as Renderable | null) ?? null
                  },
                },
                [h('tui-text', null, aFocused.value ? 'A:on' : 'A:off')],
              ),
              h(
                'tui-box',
                {
                  ref: (c: unknown) => {
                    bEl.value = (c as Renderable | null) ?? null
                  },
                },
                [h('tui-text', null, bFocused.value ? 'B:on' : 'B:off')],
              ),
            ])
        },
      }),
    )
    app.mount()
    await nextTick()
    await test.flush()
    expect(test.captureCharFrame()).toContain('A:on')

    test.mockInput.pressKey('x')
    await test.flush()

    const frame = test.captureCharFrame()
    expect(frame).toContain('B:on')
    expect(frame).toContain('A:off')
  })
})
