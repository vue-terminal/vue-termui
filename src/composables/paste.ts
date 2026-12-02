import { onScopeDispose } from '@vue/runtime-core'
import { useRenderer } from '../renderer/index'
import type { PasteEvent } from '@opentui/core'
import type { RemoveListener } from '../utils/types'

export type { PasteEvent, PasteKind, PasteMetadata } from '@opentui/core'

/**
 * Runs `handler` whenever the user pastes, while the calling component is
 * mounted. The listener is removed automatically on unmount; the returned
 * function removes it early.
 *
 * This listens app-wide, so it fires no matter what has focus. To handle a paste
 * only while one element is focused, bind `@paste` on that component instead.
 *
 * Requires a terminal that supports bracketed paste; without it, a paste arrives
 * as ordinary keystrokes and no paste event is emitted.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { decodePasteBytes, onPaste, ref } from 'vue-termui'
 * const pasted = ref('')
 * onPaste((event) => {
 *   pasted.value = decodePasteBytes(event.bytes)
 * })
 * </script>
 * ```
 */
export function onPaste(handler: (event: PasteEvent) => void): RemoveListener {
  const { keyInput } = useRenderer()
  // `keyInput` is a typed emitter whose `paste` event delivers OpenTUI's
  // `PasteEvent`, assignable to our public mirror, so no cast is needed.
  keyInput.on('paste', handler)
  const remove: RemoveListener = () => keyInput.off('paste', handler)
  onScopeDispose(remove, true)
  return remove
}
