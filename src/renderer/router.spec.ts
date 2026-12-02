// @vitest-environment node
import { createTestRenderer } from '@opentui/core/testing'
import { defineComponent, h } from '@vue/runtime-core'
import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { createTuiApp } from './index'
import type { TestRendererSetup } from '@opentui/core/testing'

describe('vue-router integration', () => {
  it('renders routes through <RouterView>', async () => {
    const test: TestRendererSetup = await createTestRenderer({ width: 20, height: 4 })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/',
          component: defineComponent({ render: () => h('tui-text', null, 'home page') }),
        },
        {
          path: '/about',
          component: defineComponent({ render: () => h('tui-text', null, 'about page') }),
        },
      ],
    })
    const errors: unknown[] = []
    const app = createTuiApp(
      test.renderer,
      defineComponent({ setup: () => () => h('tui-box', null, [h(RouterView)]) }),
    )
    app.config.errorHandler = (error) => errors.push(error)
    app.use(router)
    app.mount()

    await router.push('/')
    await test.renderOnce()
    expect(test.captureCharFrame()).toContain('home page')

    await router.push('/about')
    await test.renderOnce()
    expect(test.captureCharFrame()).toContain('about page')
    expect(errors).toEqual([])

    app.unmount()
    test.renderer.destroy()
  })
})
