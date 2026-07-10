import {
  type BaseRenderable,
  BoxRenderable,
  ImageRenderable,
  InputRenderable,
  type MarkdownOptions,
  MarkdownRenderable,
  Renderable,
  type RenderContext,
  ScrollBoxRenderable,
  SelectRenderable,
  TabSelectRenderable,
  TextareaRenderable,
  TextNodeRenderable,
  TextRenderable,
  TextTableRenderable,
  type TextTableOptions,
} from '@opentui/core'
import type { RendererOptions } from '@vue/runtime-core'
import { installDomEventCompat } from './dom-events'
import { installDomNodeCompat, STAND_IN } from './dom-nodes'

/**
 * Simplified renderable used as an invisible anchor for comment nodes and text
 * nodes, needed by Vue.
 *
 * @internal
 */
class AnchorRenderable extends Renderable {
  constructor(ctx: RenderContext) {
    super(ctx, { visible: false })
  }
}

/**
 * Host element tags understood by the renderer. They live in the reserved
 * `tui-` namespace so generic names (`box`, `text`, `select`) stay free for user
 * components; public component names (`<Box>`, `<Text>`) are layered on top.
 */
export type TuiElementTag =
  | 'tui-box'
  | 'tui-text'
  | 'tui-input'
  | 'tui-textarea'
  | 'tui-select'
  | 'tui-tab-select'
  | 'tui-markdown'
  | 'tui-scroll-box'
  | 'tui-image'
  | 'tui-text-table'

/**
 * Builds the Vue {@link RendererOptions} that translate Vue tree mutations into
 * OpenTUI `Renderable` tree mutations. A fresh set is created per app because
 * every `Renderable` needs the app's `RenderContext` (the `CliRenderer`), which
 * only exists after the renderer is created.
 *
 * @param ctx - the OpenTUI render context (a `CliRenderer` instance)
 */
export function createNodeOps(ctx: RenderContext): RendererOptions<BaseRenderable, Renderable> {
  // Make OpenTUI's key/mouse events DOM-shaped so Vue's `v-on` modifier guards
  // (`@keyDown.ctrl.c`, `@mouseDown.right`, …) work against them directly.
  installDomEventCompat()
  installDomNodeCompat()

  const makeAnchor = (): AnchorRenderable => new AnchorRenderable(ctx)

  // Text nodes (`TextNodeRenderable`) are only valid inside a `<tui-text>`. Vue,
  // however, creates Fragment boundary anchors as empty text nodes and inserts
  // them into whatever container holds the fragment — so `v-for`, multi-root
  // components and `<RouterView>` routinely place text nodes inside a `<tui-box>`,
  // where `Box.add` rejects them (they have no layout node). For those, we keep
  // an invisible layout anchor as a stand-in and map between the two so all tree
  // operations stay consistent. Per-app maps (this closure) avoid cross-app leaks.
  const anchorForText = new WeakMap<object, AnchorRenderable>()
  const textForAnchor = new WeakMap<object, TextNodeRenderable>()

  // The renderable actually present in the OpenTUI tree for a given Vue node.
  const treeNode = (node: BaseRenderable): BaseRenderable => anchorForText.get(node) ?? node
  // The Vue node corresponding to a renderable in the tree (inverse of above).
  const vueNode = (node: BaseRenderable): BaseRenderable => textForAnchor.get(node) ?? node

  // Realize (once) the layout anchor standing in for a text node in a layout parent.
  const layoutStandIn = (text: TextNodeRenderable): AnchorRenderable => {
    let anchor = anchorForText.get(text)
    if (!anchor) {
      anchor = makeAnchor()
      anchorForText.set(text, anchor)
      textForAnchor.set(anchor, text)
      ;(text as { [STAND_IN]?: AnchorRenderable })[STAND_IN] = anchor
    }
    return anchor
  }

  return {
    createElement(tag, _namespace, _isCustomizedBuiltIn, props) {
      // props are set by the patchProp calls Vue makes right after
      switch (tag) {
        case 'tui-box':
          return new BoxRenderable(ctx, {})
        case 'tui-text':
          return new TextRenderable(ctx, {})
        case 'tui-input':
          return new InputRenderable(ctx, {})
        case 'tui-textarea':
          return new TextareaRenderable(ctx, {})
        case 'tui-select':
          return new SelectRenderable(ctx, {})
        case 'tui-tab-select':
          return new TabSelectRenderable(ctx, {})
        case 'tui-image':
          return new ImageRenderable(ctx, {})
        case 'tui-scroll-box':
          return new ScrollBoxRenderable(ctx, {})
        case 'tui-markdown':
          // typed as required, but `<Markdown>` patches `syntaxStyle` in
          return new MarkdownRenderable(ctx, {} as MarkdownOptions)
        case 'tui-text-table': {
          // constructor-only options (no setters): read them here, not in patchProp
          const options = props as TextTableOptions | null
          return new TextTableRenderable(ctx, {
            bg: options?.bg,
            backgroundColor: options?.backgroundColor,
            borderBackgroundColor: options?.borderBackgroundColor,
            attributes: options?.attributes,
            selectionBg: options?.selectionBg,
            selectionFg: options?.selectionFg,
          })
        }
        default:
          throw new Error(`[vue-termui] Unknown element type: <${tag}>`)
      }
    },

    // Inline text node (only used for array/interpolated text children and
    // Fragment anchors; a lone string child goes through `setElementText`).
    createText(text) {
      // not worth the optimization?
      // if (!text) return makeAnchor()
      return TextNodeRenderable.fromString(text)
    },

    // Comments act as invisible anchors for `v-if`/`v-for` placeholders.
    createComment() {
      return makeAnchor()
    },

    setText(node, text) {
      if (node instanceof TextNodeRenderable) {
        node.children = [text]
      } else {
        console.warn(`[vue-termui] setText called on non-text node: ${node.constructor.name}`)
      }
    },

    setElementText(el, text) {
      if (el instanceof TextRenderable) {
        el.content = text
      } else {
        console.warn(`[vue-termui] setElementText called on non-text node: ${el.constructor.name}`)
      }
    },

    insert(child, parent, anchor) {
      // detect nested Text to show a more comprehensive error
      if (
        process.env.NODE_ENV !== 'production' &&
        child instanceof TextRenderable &&
        parent instanceof TextRenderable
      ) {
        console.error(
          '[vue-termui] <Text> cannot be nested inside another <Text>; the nested one was ignored. ' +
            'Style part of a line with the `content` prop instead, e.g. ' +
            '`<Text :content="t`Press ${bold(\'q\')} to quit`" />`. ' +
            'See https://vue-termui.esm.dev/components/text',
        )
        return
      }

      // A text node inside a `<tui-text>` is real content; anywhere else it needs a
      // layout stand-in so OpenTUI can place it in the layout tree.
      const node =
        child instanceof TextNodeRenderable && !(parent instanceof TextRenderable)
          ? layoutStandIn(child)
          : child
      const before = anchor ? treeNode(anchor) : null
      // `<tui-text>` narrows these to text children; the stand-in above keeps
      // that invariant at runtime.
      if (before) {
        parent.insertBefore(node as Renderable, before as Renderable)
      } else {
        parent.add(node as Renderable)
      }
    },

    remove(child) {
      const node = treeNode(child)
      // remove is only called to the root component being destroyed
      // so we need to destroy the whole tree recursively
      node.destroyRecursively()
    },

    parentNode(node) {
      return (treeNode(node).parent as Renderable | null) ?? null
    },

    nextSibling(node) {
      const current = treeNode(node)
      const parent = current.parent
      if (!parent) return null
      const children = parent.getChildren()
      const index = children.indexOf(current as Renderable)
      if (index < 0) return null
      const next = children[index + 1]
      return next ? (vueNode(next) as Renderable) : null
    },

    // Layout, ANSI and rendering are owned by OpenTUI; real prop mapping
    // (colors, borders, flex props) lands with the Box/Text components.
    patchProp(el, key, _prevValue, nextValue) {
      // Several listeners for one event (e.g. multiple `@keyDown.*` bindings)
      // arrive as an array, but a renderable holds a single handler per event —
      // collapse them into one dispatcher that runs each, like Vue's DOM
      // "invokers" do.
      const value =
        Array.isArray(nextValue) && /^on[A-Z]/.test(key)
          ? (...args: unknown[]): void => {
              for (const handler of nextValue) {
                if (typeof handler === 'function') handler(...args)
              }
            }
          : nextValue
      ;(el as unknown as Record<string, unknown>)[key] = value
    },
  }
}
