import { BaseRenderable } from '@opentui/core'

/**
 * Links a text node to the layout anchor standing in for it in a non-text
 * parent, so tree queries follow the stand-in.
 *
 * @internal
 */
export const STAND_IN: unique symbol = Symbol('vue-termui:stand-in')

interface WithStandIn {
  [STAND_IN]?: BaseRenderable
}

let installed = false

/**
 * Adds the DOM `Node.getRootNode()` that Vue libraries call on `vnode.el`
 * (vue-router's `<RouterView>` compares it with the app container's). Returns
 * the topmost ancestor. Idempotent.
 *
 * @internal
 */
export function installDomNodeCompat(): void {
  if (installed) return
  installed = true

  Object.defineProperty(BaseRenderable.prototype, 'getRootNode', {
    configurable: true,
    writable: true,
    value(this: BaseRenderable): BaseRenderable {
      let node: BaseRenderable = (this as WithStandIn)[STAND_IN] ?? this
      while (node.parent) node = node.parent
      return node
    },
  })
}
