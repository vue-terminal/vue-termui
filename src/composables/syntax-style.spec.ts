// @vitest-environment node
import { MarkdownRenderable, RGBA, type SyntaxStyle } from '@opentui/core'
import { createTestRenderer } from '@opentui/core/testing'
import { defineComponent, h, nextTick, ref } from '@vue/runtime-core'
import { describe, expect, it } from 'vitest'
import { Markdown } from '../components/Markdown'
import { createTuiApp } from '../renderer/index'
import { useSyntaxStyle } from './syntax-style'
import type { TestRendererSetup } from '@opentui/core/testing'
import type { StyleDefinitionInput } from '@opentui/core'

describe('useSyntaxStyle', () => {
  const mountMarkdown = async (styles: () => Record<string, StyleDefinitionInput>) => {
    const test: TestRendererSetup = await createTestRenderer({ width: 30, height: 6 })
    const app = createTuiApp(
      test.renderer,
      defineComponent({
        setup() {
          const syntaxStyle = useSyntaxStyle(styles)
          return () => h(Markdown, { content: '# Title', syntaxStyle: syntaxStyle.value })
        },
      }),
    )
    app.mount()
    await test.renderOnce()
    const markdown = (): MarkdownRenderable =>
      test.renderer.root.getChildren()[0] as MarkdownRenderable
    return { test, app, markdown }
  }

  it('builds a style the app can render Markdown with', async () => {
    const { test, app, markdown } = await mountMarkdown(() => ({ default: { fg: '#e6edf3' } }))

    expect(markdown()).toBeInstanceOf(MarkdownRenderable)
    expect(test.captureCharFrame()).toContain('Title')
    expect(markdown().syntaxStyle.getStyle('default')?.fg).toEqual(RGBA.fromHex('#e6edf3'))

    app.unmount()
    test.renderer.destroy()
  })

  it('rebuilds the style when the styles change and frees the old one', async () => {
    const fg = ref('#e6edf3')
    const { test, app, markdown } = await mountMarkdown(() => ({ default: { fg: fg.value } }))
    const first: SyntaxStyle = markdown().syntaxStyle

    fg.value = '#42b883'
    await nextTick()
    await test.renderOnce()

    expect(markdown().syntaxStyle).not.toBe(first)
    expect(markdown().syntaxStyle.getStyle('default')?.fg).toEqual(RGBA.fromHex('#42b883'))
    expect(test.captureCharFrame()).toContain('Title')
    await nextTick()
    expect(() => first.getStyle('default')).toThrow()

    app.unmount()
    test.renderer.destroy()
  })

  it('frees the style when the component unmounts', async () => {
    const { test, app, markdown } = await mountMarkdown(() => ({ default: { fg: '#e6edf3' } }))
    const style = markdown().syntaxStyle

    app.unmount()
    await nextTick()

    expect(() => style.getStyle('default')).toThrow()
    test.renderer.destroy()
  })
})
