import { SyntaxStyle, type StyleDefinitionInput } from '@opentui/core'
import {
  type MaybeRefOrGetter,
  nextTick,
  onScopeDispose,
  type ShallowRef,
  shallowRef,
  toValue,
  watch,
} from '@vue/runtime-core'
import { useRenderer } from '../renderer/index'

/**
 * Builds a {@link SyntaxStyle} for `<Markdown>` from a scope → style map. The
 * style belongs to the current app's renderer, is rebuilt when `styles`
 * changes, and is freed when the calling component unmounts.
 *
 * @example
 * ```ts
 * const syntaxStyle = useSyntaxStyle({ default: { fg: '#e6edf3' } })
 * // <Markdown content="# vue-termui" :syntax-style="syntaxStyle" />
 * ```
 */
export function useSyntaxStyle(
  styles: MaybeRefOrGetter<Record<string, StyleDefinitionInput>>,
): Readonly<ShallowRef<SyntaxStyle>> {
  const renderer = useRenderer()
  const build = (): SyntaxStyle => SyntaxStyle.fromStyles(toValue(styles), renderer.nativeScene)
  const style = shallowRef(build())

  watch(
    () => toValue(styles),
    () => {
      const previous = style.value
      style.value = build()
      // free it once the renderable has switched to the new one
      void nextTick(() => previous.destroy())
    },
    { deep: true },
  )

  onScopeDispose(() => style.value.destroy(), true)

  return style
}
