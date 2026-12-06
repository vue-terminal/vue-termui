export const version = '0.0.0'

// Re-export the Vue runtime so apps import `h`, `defineComponent`, `ref`, etc.
// from a single runtime-core instance — the same one this custom renderer is
// built on. Importing these from `vue` instead would load a second copy of
// runtime-core and break vnode/instance interop.
export * from '@vue/runtime-core'

export { useFocusManager, useCurrentFocusedElement } from './composables/focus'
export type { UseFocusManagerReturn } from './composables/focus'
export { onKeyDown, onKeyUp } from './composables/keyboard'
export type { KeyEvent } from './composables/keyboard'
export { onPaste } from './composables/paste'
export type { PasteEvent, PasteKind, PasteMetadata } from './composables/paste'
export { onResize, useTerminalSize, useTitle } from './composables/screen'
export type { TerminalSize } from './composables/screen'
export { useInterval, useTimeout } from './composables/timing'
export { useSyntaxStyle } from './composables/syntax-style'
export type { RemoveListener } from './utils/types'

export { Box } from './components/Box'
export type { BoxElement, BoxProps } from './components/Box'
export { Text } from './components/Text'
export type { TextElement, TextProps } from './components/Text'
export { Newline } from './components/Newline'
export type { NewlineProps } from './components/Newline'
export { Input } from './components/Input'
export type { InputElement, InputProps } from './components/Input'
export { Textarea } from './components/Textarea'
export type { TextareaElement, TextareaProps } from './components/Textarea'
export { Select } from './components/Select'
export type { SelectElement, SelectOption, SelectProps } from './components/Select'
export { TabSelect } from './components/TabSelect'
export type { TabSelectElement, TabSelectOption, TabSelectProps } from './components/TabSelect'
export { ScrollBox } from './components/ScrollBox'
export type { ScrollBoxElement, ScrollBoxProps } from './components/ScrollBox'
export { ProgressBar } from './components/ProgressBar'
export type { ProgressBarProps } from './components/ProgressBar'
export { TextTable, TableRow, TableCell } from './components/TextTable'
export type {
  TextTableProps,
  TableRowProps,
  TableCellProps,
  TableStyleProps,
} from './components/TextTable'
export { Markdown, SyntaxStyle } from './components/Markdown'
export type { MarkdownElement, MarkdownProps, StyleDefinitionInput } from './components/Markdown'
export { Image, ImageLoadError, NativeImage } from './components/Image'
export type {
  ImageElement,
  ImageFit,
  ImageProps,
  ImageProtocol,
  ImageSource,
} from './components/Image'
export type {
  Align,
  BorderStyle,
  ColorInput,
  Dimension,
  FlexDirection,
  Justify,
  MouseEvent,
  Overflow,
  Position,
  TuiElement,
} from './components/types'

// Styled-text helpers for building inline multi-color/attribute runs within a
// single `<Text>` (nesting `<Text>` inside `<Text>` is not supported). Use with
// the `content` prop: `<Text :content="t`${fg('#42b883')('vue')}-termui`" />`.
export {
  t,
  fg,
  bg,
  bold,
  dim,
  italic,
  underline,
  blink,
  reverse,
  strikethrough,
  StyledText,
} from '@opentui/core'
export type { TextChunk } from '@opentui/core'

// A paste carries raw bytes (it can be binary); this turns them into a string.
// Re-exported so apps reach the pasted text without importing `@opentui/core`.
export { decodePasteBytes } from '@opentui/core'

export {
  createApp,
  createNodeOps,
  createTuiApp,
  exitInjectionKey,
  rendererInjectionKey,
  useExit,
  useRenderer,
} from './renderer/index'
export type { App, AppAgent, TuiAppOptions, TuiElementTag } from './renderer/index'

export { isAgentChange } from './agent/report'
export type { AgentDescription, AgentProps, AgentValue } from './agent/report'
export { useAgentComponent } from './composables/agent'
export type { AgentComponentOptions, UseAgentComponentReturn } from './composables/agent'
