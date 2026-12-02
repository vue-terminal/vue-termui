import { onScopeDispose } from '@vue/runtime-core'
import { useRenderer } from '../renderer/index'
import type { KeyEvent } from '@opentui/core'
import type { RemoveListener } from '../utils/types'

export type { KeyEvent } from '@opentui/core'

type KeyEventName = 'keypress' | 'keyrelease'

function onKey(eventName: KeyEventName, handler: (event: KeyEvent) => void): RemoveListener {
  const { keyInput } = useRenderer()
  keyInput.on(eventName, handler)
  const remove: RemoveListener = () => keyInput.off(eventName, handler)
  onScopeDispose(remove, true)
  return remove
}

/**
 * Runs `handler` on every key press while the calling component is mounted. The
 * listener is removed automatically on unmount; the returned function removes it
 * early.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { onKeyDown, useExit } from 'vue-termui'
 * const exit = useExit()
 * onKeyDown((key) => {
 *   if (key.name === 'q' || (key.ctrl && key.name === 'c')) exit()
 * })
 * </script>
 * ```
 */
export function onKeyDown(handler: (event: KeyEvent) => void): RemoveListener {
  return onKey('keypress', handler)
}

/**
 * Runs `handler` on every key release. Releases are only reported when the Kitty
 * keyboard protocol's event-type reporting is enabled (`useKittyKeyboard:
 * { events: true }` in the renderer config) *and* the terminal supports the
 * protocol; otherwise only presses are reported. Same lifetime/cleanup rules as
 * {@link onKeyDown}.
 */
export function onKeyUp(handler: (event: KeyEvent) => void): RemoveListener {
  return onKey('keyrelease', handler)
}
