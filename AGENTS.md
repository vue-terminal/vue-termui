# vue-termui

Build terminal apps with Vue 3, rendered via [OpenTUI](https://opentui.com/).

Ground-up rewrite. The old implementation (custom renderer + yoga) lives in
`old/` and is being stripped out progressively.

## Commands

```bash
pnpm build                                 # build core with tsdown
pnpm test                                  # full suite: build + coverage + typecheck
pnpm test:cov                              # vitest with coverage
pnpm exec vitest run src/renderer/nodeOps.spec.ts  # single test file
pnpm lint                                  # oxlint
pnpm lint:fix                              # oxlint with auto-fix
pnpm test:types                            # tsc type checking
pnpm --filter playground dev               # run the playground (OpenTUI)
pnpm --filter playground play              # build + run; pass a route: node dist/main.js /demos/fractal
NODE_OPTIONS=--experimental-ffi pnpm exec vitest run --project playground  # 3D page e2e (local GPU)
```

## Runtime

OpenTUI's native renderer is loaded over FFI. Creating a renderer
(`createCliRenderer`) requires **Node.js >= 26.3.0** with `--experimental-ffi`.
Plain imports of `@opentui/core` do not need FFI. The playground `dev` script
already passes `--experimental-ffi`.

Tests that build a renderer (e.g. `@opentui/core/testing`'s `createTestRenderer`)
also need FFI, so `test:cov` / `dev` set `NODE_OPTIONS=--experimental-ffi`
(vitest's `poolOptions.forks.execArgv` did **not** propagate the flag to workers;
`NODE_OPTIONS` does). The suite runs under the `node` environment (root
`vitest.config.ts`, which inline projects extend).

## Important

Always keep this file up to date when project commands, structure, or tooling change.

Doc comments: say what a thing is _for_, not how it works — short and stable over exhaustive and quick to go stale. Let the code/types carry the detail.

## Agent skills

- `skills/vue-termui/SKILL.md` covers layout and common components directly, with focused references for specialized components, advanced behavior, recipes, and component development.

## Architecture

- Root package `vue-termui` is the core library. `src/index.ts` re-exports from
  `src/*.ts`. Tests co-located as `*.spec.ts`; type tests as `*.test-d.ts`.
- `packages/three/` is `@vue-termui/three`: three.js WebGPU scenes rendered
  into the terminal (see its section below).
- `examples/` contains standalone workspace apps. Run the lazygit-inspired
  example with `pnpm --filter @vue-termui/example-lazygit dev`; other examples
  follow the same `@vue-termui/example-*` naming convention.
- `playground/` is a workspace package depending on the core via `workspace:*`.
  It imports **only** from `vue-termui` (no direct `@opentui/core` or `vue`);
  3D pages may also import `@vue-termui/three`, `three` and `@tresjs/core`
  (see the TresJS bullet in the three section).
- `playground/e2e/` holds end-to-end specs of the 3D pages (project
  `playground`, config `playground/vitest.config.ts`, which reuses the app's
  vite config). Each mounts a real page with `createTuiApp` into an
  `@opentui/core/testing` renderer — through the **built** `vue-termui` /
  `@vue-termui/three` dist, like the app, so rebuild them first — renders real
  GPU frames and checks the viewport cells (color count + background share), and
  fails on any logged error. One file per page: vitest isolates files, and a
  shared worker would leak globals (`self`) between pages. Skipped on CI.
- `old/` holds the previous monorepo, kept for reference while migrating.

### Custom renderer (`src/renderer/`)

- `vue-termui` is a Vue custom renderer (`@vue/runtime-core`'s `createRenderer`)
  over OpenTUI. `nodeOps.ts` maps Vue tree mutations to OpenTUI `Renderable`
  mutations; `index.ts` exposes `createApp` (async — it awaits `createCliRenderer`,
  then mounts the Vue root into `renderer.root`).
- Host element tags are lowercase and internal: `box` → `BoxRenderable`,
  `text` → `TextRenderable`, `input` → `InputRenderable`, `select` →
  `SelectRenderable`. A lone string child of `<text>` goes through the
  `setElementText` fast path (`.content =`); array/interpolated text uses
  `TextNodeRenderable`. Comments are invisible `Renderable` anchors.
- **Text nodes only belong inside `<text>`.** OpenTUI's `add()`/`insertBefore()`
  accept only a `Renderable`, which `TextNodeRenderable` is not. But Vue creates
  Fragment boundary anchors as empty text nodes and inserts them into the
  container — so `v-for`, multi-root components and `<RouterView>` put text nodes
  inside a `<box>`. `nodeOps` therefore substitutes an invisible
  `Renderable` anchor for any text node placed in a non-`<text>` parent, and
  maps between the text node and its stand-in (per-app `WeakMap`s) for
  `insert`/`remove`/`parentNode`/`nextSibling`, and `getRootNode()` (DOM compat,
  vue-router's `RouterView` calls it).
- Mutations need no extra `requestRender()`: OpenTUI ≥ 0.6 repaints them in the
  same tick, including after an imperative `focus()` in a key handler (0.5
  swallowed that render; pty-check the playground Sidebar arrow nav if this
  regresses — the test renderer never reproduced it).
- `@opentui/core` is a private dependency — never re-exported.
- `vue-termui` **re-exports `@vue/runtime-core`** so apps get `h`,
  `defineComponent`, `ref`, etc. from the _same_ runtime-core instance the
  renderer is built on. Import these from `vue-termui`, never from `vue`
  (a second runtime-core copy breaks vnode/instance interop).

### Components (`src/components/`)

- Public components are **unprefixed**: `Box`, `Text`, `Newline` (the old
  `Tui`-prefix is dropped — no DOM clash in a terminal). They are thin wrappers
  over the `box`/`text` host tags. The lowercase host tags still work directly
  in templates (the vite plugin registers them as custom elements).
- `Box` is a passthrough functional component: OpenTUI's `BoxRenderable` owns
  layout/border/padding/margin natively, so {@link BoxProps} forward unchanged.
- `Text` folds its boolean style props (`bold`, `italic`, `underline`, `dim`,
  `strikethrough`, `inverse`, `blink`) into OpenTUI's single `attributes`
  bitmask; `fg`/`bg`/`wrap` map to `fg`/`bg`/`wrapMode`. Content is the slot.
  Defaults `flexShrink: 0` (overridable): a flex-squeezed `TextRenderable`
  still paints every wrapped row, drawing over the sibling below it — in a
  height-constrained column, wrapped Texts corrupted their neighbors (chars
  showing through spaces) before this default.

#### Adding a new native component (research recipe)

Wrapping an OpenTUI renderable (e.g. `TabSelect`, done as the template). Don't re-research — follow this:

1. **Find the renderable's API.** List exports:
   `node --input-type=module -e "import * as c from '@opentui/core'; console.log(Object.keys(c).filter(k => /Foo/i.test(k)))"`.
   Read the types in `node_modules/.pnpm/@opentui+core@*/node_modules/@opentui/core/renderables/<Name>.d.ts`
   — it has the `*RenderableOptions`, the option type (`{ name, description, value? }`), and the
   `*RenderableEvents` enum. The **implementation is bundled** in that package's `index.js` (no
   per-renderable `.js`); `grep -n "setSelectedIndex\|this.emit\|selectCurrent" index.js` to read behavior.
2. **Decide how the model syncs in.** Check whether the renderable exposes a **property setter**
   (like `SelectRenderable.selectedIndex`, silent) → ride the prop path, no `watch`. If it only has
   **`setX()` methods** (like `TabSelectRenderable.setSelectedIndex()`, and there's no `selectedIndex`
   option/setter) → seed on `onMounted` and drive changes with a `watch` on the prop. Confirm the setter
   that fires events (`setSelectedIndex` emits `selectionChanged`) vs. the silent one, and guard the
   listener (`if (index !== props.modelValue)`) so it can't loop.
3. **Copy the closest sibling.** `Select` is the template for list/`v-model`+`select` widgets. Mirror its
   `props`/`emits`/`onMounted` shape; narrow `options` to a local option type; `Omit` native options you
   manage (`options`, and `selectedIndex` if the prop path doesn't apply).
4. **Files to touch (all of them):** `src/components/<Name>.ts` + co-located `.spec.ts` (tests **first**,
   watch them fail); host tag in **both** `nodeOps.createElement`'s switch + `TuiElementTag` (the vite
   plugin needs nothing — it reserves the whole `tui-` prefix); export component + types from
   `src/index.ts`; a `playground/src/pages/<name>.vue` page + a `Sidebar.vue` nav entry (routes are
   file-based via `vue-router/auto-routes`).
5. **Sizing (fixed-width renderables like `TabSelect`):** a native renderable given a **numeric**
   `width` ≥ its container overflows the border (its inner fills/underline bleed past). Use a
   **percentage/flex width** (`width="100%"`) — it resolves against the box _interior_ (border + padding
   aware, e.g. a `width:60` `padding:1` bordered box → `56`), so the renderable clamps to it and never
   overflows, at any terminal size. Percentages work because `Box` is real flexbox (`Select` uses `40%`).
6. **Run:** `NODE_OPTIONS='--experimental-ffi --disable-warning=ExperimentalWarning' pnpm exec vitest run src/components/<Name>.spec.ts`,
   then `pnpm test:types` + `pnpm lint`. In specs, `test.mockInput.pressArrow('left'|'right'|'up'|'down')`
   / `pressEnter()` drive keyboard nav; check the renderable's default keybindings in `index.js`
   (`defaultTabSelectKeybindings`) for which keys move it.

#### Building a component

- **Default to stateful `defineComponent`s.** Only a stateful component has a
  public instance, so consumers can grab it with `useTemplateRef` and reach
  `$el` (the backing OpenTUI renderable) and any exposed methods — a functional
  component exposes none of that. (`Input` is the template; `Textarea`/`Select`
  follow it.) Shape: `setup` + `shallowRef` for the renderable + `onMounted` to
  wire events/focus; a `name`; a runtime `props` decl (only the non-native
  props: `modelValue`, `autofocus`, …); and an `emits` object of runtime
  validators ending in `satisfies ExtractEventsNames<Props, RenderableOptions>`
  (compile-time check that every event is declared). Type the export
  `TuiComponent<Props, Renderable>` so `$el` is the concrete renderable, extend
  `RenderableEventProps` in the Props, spread `...renderableEmits`, and call
  `setupRenderableEvents(el, emit)` for the common focus/blur/destroyed. Read
  event payloads/values off `el` at emit time.
- **Reach for `FunctionalComponent<Props, Emits>` only for pure passthroughs**
  no one needs a handle to (`Text`, `Box`, `Newline`): no lifecycle, just `h()`
  — but also no instance, so no `useTemplateRef`/`$el`/exposed methods. The
  explicit `const` type satisfies `isolatedDeclarations`; add `.displayName` and
  runtime `.props` (Boolean coercion + extracts real props from `attrs`).
- **Fallthrough for native options**: spread `...attrs` so only _set_ props reach
  the renderable. **Never forward `undefined`** — it clobbers renderable defaults
  (e.g. `Input.maxLength` defaults to 1000; `undefined` drops all typed input).
- **`v-model` / outside→renderable sync rides the prop path** — pass the mapped
  prop explicitly (`value: modelValue`, `selectedIndex: modelValue`). `patchProp`
  assigns `el[key]` only when it changes (Vue skips unchanged props) and the
  OpenTUI setter is idempotent, so **no `watch` is needed**. Verify the setter is
  silent/guarded (e.g. `selectedIndex` setter doesn't emit, unlike
  `setSelectedIndex()`) or you'll loop.
- **Mount-shaped side effects** (listeners, initial `focus`): stateful
  components use `onMounted` reading the `shallowRef`; functional ones use a
  function `ref` deduped with a module `WeakSet<Renderable>` so re-invocation on
  updates doesn't double-wire.
- **Consume the event payload**, don't re-query — OpenTUI emits it
  (`selectionChanged`/`itemSelected` → `(index, option)`).
- **`Omit` OpenTUI options you don't honor**: leaked/dead ones and ones you
  manage yourself (`Select` omits `options`/`selectedIndex`). Don't invent
  semantics — `Input` has **no** submit event (a form concept); it re-emits
  OpenTUI's native `enter` (gated by `minLength`).
- `Textarea` (`TextareaRenderable`) is a multi-line editor: `modelValue` **seeds**
  the buffer via the renderable's one-time `initialValue` setter (so it rides the
  prop path yet never clobbers cursor/undo on reassignment — an editor owns its
  text), and edits emit `update:modelValue` via the `onContentChange` handler
  (read `plainText`; `ContentChangeEvent` is empty). Unlike `Input`, submit **is**
  real here: Enter → newline, Meta/Cmd+Enter → `submit` (OpenTUI's default
  keybinding); the component owns `onSubmit` and re-emits it as `submit` with the
  text. To reset the editor, remount it with a `:key`.
- `ProgressBar` is a `Box`+`Text` composite (OpenTUI has no native progress bar).
- `Image` (`ImageRenderable`) draws PNG/JPEG/WebP/GIF from a path, URL, bytes or a
  `NativeImage` (re-exported, so apps can generate/resize sources). Its `onLoad`/
  `onError` are **native options**, not emitter events, so `@load`/`@error` need no
  wiring — they fall through with the other attrs. Forwarding `undefined` is safe
  for `source`/`fit`/`protocol` (their setters map it to the default, and an unset
  `source` deliberately blanks the image). Like every renderable it has **no
  intrinsic size**: without `width`/`height` or a flex rule it paints nothing.
  GIFs show their first frame only.
- `Link` / `TextTransform` are NOT ported yet. `TextNodeRenderable` has a
  `link` since OpenTUI 0.9, which unblocks `Link`. Tracked in `todos.json`
  (phase 7).

### Agent server (`src/agent/`, entry `src/agent.ts` → `vue-termui/agent`)

A port of the `tui` library's agent server, with the same wire protocol (MCP
tools `snapshot` + `act`, Unix socket in `<tmpdir>/vue-termui-agent-<uid>/<name>/<pid>.sock`).

- **Core side stays tiny** (`src/agent/report.ts`, part of the core bundle):
  components attach an `AgentReport` to their renderable under the
  `AGENT_REPORT` symbol (`reportToAgents`, `reportChoices`), note changes with
  `recordAgentChange`, and pass focus/blur emits through `deliverFocusEvent`.
  `isAgentChange()` and `useAgentComponent()` (`src/composables/agent.ts`) are
  the public parts. Everything else (`agent.ts`, `serve.ts`) is only in the
  `vue-termui/agent` entry.
- **No registry**: `createAgent` walks the renderable tree from `renderer.root`
  and reads the reports, so order is tree order and unmount needs no cleanup.
  The ref is the renderable's `id` (the `id` prop, else OpenTUI's own).
- **Keys** go in at `renderer.keyInput.processParsedKey()`, the call the
  renderer makes for every parsed key (global handlers, then the focused
  renderable). Shortcuts become terminal bytes (Kitty encoding when they have
  modifiers) and go through `parseKeypress`, so events equal real ones. A
  `press`/`type` step is parsed once: `allow` gets the result as
  `AgentAction.keys` (our own `AgentKey`, not OpenTUI's type) and the same
  parsed keys are delivered. An unknown key fails the step before `allow` runs.
- **Privacy is inherited**: `agent="hidden"`/`"secret"` applies to the
  reporting components inside (strictest wins; `entries()` passes it down).
  `recordAgentChange` stores the privacy at the time of the change, because
  the change can unmount the component before the step ends.
- **`act` is async**: after each step it awaits `nextTick` and a frame
  (`requestRender()` + `idle()`; on a live loop `idle()` never resolves, so it
  waits for the next `frame` event). A `Textarea` reports content changes
  during the frame, which is why the agent step (and `isAgentChange()`) spans
  the awaits.
- **Screen text** reads `currentRenderBuffer`: `getRealCharBytes(true)` for the
  text and `withBuffers().char` for the cell layout (top bits `0b10` start a
  grapheme, `0b11` continue a wide one).
- **Focus transaction**: during a step, focus/blur emits of components are
  held (`deliverFocusEvent`) and delivered at the end only for components the
  policy allows; a step that ends on a refused component restores the focus.
- `createApp(…, { agent })`: `agent.serve()` runs before `createCliRenderer`;
  when it returns `true` (`argv[2] === 'mcp'`) `createApp` never resolves and
  `serveMcp` exits the process when stdin ends. `agent.listen(app)` runs on
  `mount()`. To add a reporting component, call `reportToAgents` in
  `onMounted` and spread `agentProps` into `props`.

### Composables (`src/composables/`)

Thin reactive wrappers over the renderer; all clean up via `onScopeDispose`.

- `onKeyDown`/`onKeyUp` over `renderer.keyInput` (`keypress`/`keyrelease`). The
  `KeyEvent`/`PasteEvent` are OpenTUI's types, re-exported. Mouse has no global stream: use per-element
  `onMouse*` props (forwarded natively by `Box`).
- `onResize`/`useTerminalSize` (dims read live off `renderer.width/height`),
  `useTitle` (`setTerminalTitle`, reset on unmount).
- `useInterval`/`useTimeout` — pure timers with scope cleanup.
- `useAgentComponent` — makes an app's own component known to AI agents (see
  the agent server section).
- `useFocus` / `useFocusManager`. OpenTUI has **no** global Tab cycling — apps
  manage their own ordered list and call `focus()`. `useFocus().ref` is a
  **function ref**, not a ref object: `<script setup>` unwraps a destructured
  composable ref used in `:ref="x"` (compiles to `ref: x.value` → `null`), so a
  plain ref never binds. A function passes through untouched and forwards through
  component wrappers (`<Box :ref>`) in both SFCs and render fns. Read the element
  via the separate `element` ref if needed.

### @vue-termui/three (`packages/three/`)

Three.js WebGPU scenes rendered into the terminal — a Node port of
`@opentui/three` (which is Bun-only). Bun still works: the hooks no-op there
and bun-webgpu runs natively over the real `bun:ffi` (`bun dist/main.js` runs a
built app; never import `node:module`'s `registerHooks` as a named import —
Bun lacks it and fails ESM validation at load time).

- **How it runs on Node**: `bun-webgpu` (Dawn over `bun:ffi`) is loaded through
  `node:module` `registerHooks` (`src/ffi/register.ts`) that rewrite its
  `bun:ffi` imports to a `node:ffi` shim (`src/ffi/bun-ffi.ts`, needs
  `--experimental-ffi`) and resolve its platform package's `.ts` entry (which
  Node refuses to load from node_modules) to the native dylib path. Pointer
  model: Bun pointers are numbers, node:ffi's are bigints — the shim converts
  at every boundary. Mirror Bun's signatures exactly: three ≥ 0.184 uploads
  uniform ranges via `writeBuffer(…, dataOffset, size)`, which reaches
  `ptr(buffer, byteOffset)` — an ignored offset garbles every camera/material
  uniform. `setupWebGPU()` installs `navigator.gpu` and the `GPU*`
  constructors. Three's internal `Animation` loop is bound to the
  `CliRenderer`'s `requestAnimationFrame` (as upstream does), so there is no
  global rAF polyfill; three's async shader builds yield through Node's native
  `scheduler` (`node:timers/promises`), exposed as `self.scheduler`.
- **Ports** (keep close to upstream for diffability): `canvas.ts` (CLICanvas +
  supersampling, WGSL inlined as a TS template), `WGPURenderer.ts`
  (ThreeCliRenderer), `ThreeRenderable.ts`, `TextureUtils`/`SpriteUtils`/
  `SpriteResourceManager`/`animation/*` (sprites & particles; pure three/jimp).
  `jimp` is externalized by file URL in app builds like `bun-webgpu` — vite's
  client resolver would pick its browser build.
- **Vue layer**: `Three` component (a `tui-box` filled with a `ThreeRenderable`
  via `useRenderer()`; props `scene`/`camera`/`rendererOptions`/`autoAspect`)
  and `onFrame(cb)` (per-frame callback with effect-scope cleanup). Both import
  Vue APIs from `vue-termui` (peer dep) — never from `vue`.
- **`autoAspect` re-syncs every frame** (epsilon-guarded): the terminal answers
  OpenTUI's pixel-size query asynchronously after setup/resize, so
  `cliRenderer.resolution` (real cell metrics) is null at mount and the aspect
  falls back to assuming 1:2 cells — a one-shot computation stays subtly
  stretched (~8% in Ghostty).
- **One render mode prop** (`src/render-mode.ts`): `rendererOptions.mode` is
  either a name (`'none' | 'cpu' | 'gpu' | 'ascii'`, default `'gpu'` — the WGSL
  compute shader packing 2×2 px per cell as quadrant glyphs) or
  `{ name, options }` with the options that only that mode reads (`ascii`:
  `chars`/`style`/`contrast`, `gpu`: `algorithm`). `resolveRenderMode()` merges
  them over the current state, so a partial update keeps the rest and every
  mode's options survive `renderer.cycleMode()` (NONE→CPU→GPU→ASCII; the
  texture + tres demos bind it to `U`/`M`). `cellSizeFor()` is the single
  source of render px per cell (4×8 for ascii `'shape'`, else 2×2, 1×1 for
  `'none'`) — the renderer resizes the target when a switch changes it.
- **Build/bundling invariant**: in app builds the 3D stack is **bundled** (so
  it shares the bundle's single `@vue/runtime-core` and `three`); only
  `bun-webgpu` stays external, resolved to an **absolute file URL** at build
  time by the `vue-termui:native-externals` plugin in `src/vite.ts` (a bare
  external would be unresolvable from the app under pnpm's isolated
  node_modules). Externalizing `@vue-termui/three` instead loads a second
  runtime-core and breaks provide/inject (`useRenderer() must be called…`).
- Tests need the FFI env var like the core suite; the WGPU specs create real
  GPU devices (Metal/Vulkan required). Root `vitest.config.ts` includes
  `packages/three/src`.
- **TresJS works in the terminal, unpatched** (`/demos/tres`, adapter:
  `playground/src/components/TresTerminal.vue`). `<TresCanvasContext>` (from
  `@tresjs/core`) runs Tres's custom Vue renderer over the slot to build the
  scene graph; `<Three>` draws it. Tres only touches its `canvas` prop for
  sizing (`parentElement.offsetWidth/Height`, read once on mount by
  `useElementSize`) and pointer listeners/capture, so a stub object suffices;
  its `renderer` prop is a factory, replaced by a no-op shell whose
  `domElement` must have nonzero `width`/`height` (gates the `ready` event →
  slot mount) and which must carry `shadowMap` (the Boolean `shadows` prop
  coerces to `false`, not `undefined`, and is written unconditionally). Camera
  and scene flow out of the `ready` context (`context.camera.activeCamera` is
  reactive — but **`toRaw` it**: Tres keeps cameras in a deep ref, so the
  value is a reactive proxy, and autoAspect's per-frame `camera.aspect` write
  through it re-triggers Tres's camera watcher, which writes its stub-derived
  aspect back — a per-frame ping-pong the terminal loses. The stub also
  reports `offsetWidth: 0` so Tres's aspect management disables itself
  (`aspectRatio` falsy) while nonzero `offsetHeight` avoids the "canvas has no
  area" warning. Requires the single
  `@vue/runtime-core` instance (Tres imports `vue`, which shares the same
  runtime-core in dev-external and bundled builds — slot vnodes cross renderer
  boundaries). No `window` (OpenTUI ≥ 0.6 installs none) → `@vueuse`
  `useRafFn` never starts, so `TresTerminal` drives Tres's `useLoop` hooks
  (and `@tresjs/rapier`'s `<Physics>`) from `onFrame`, and registers a
  stand-in camera so Tres never builds its `window`-sized default one;
  pointer events never fire. Rapier needs no warmup on OpenTUI 0.9 (the
  `world.step()` trap after `createCliRenderer` on 0.5 no longer reproduces). Tres tags compile as custom elements via the playground
  vite config's `isCustomElement` (whitelist real components: `TresCanvas`,
  `TresCanvasContext`, `TresTerminal`). Don't grab Tres objects with
  `useTemplateRef` — its dev-only readonly proxy blocks per-frame mutation
  (silently in prod); use a plain `shallowRef` + string ref.

### Authoring & DX tooling

- SFCs (`.vue`) are compiled by `vue-termui/vite` (`src/vite.ts`); render-function
  components (`.ts` with `h()`) work with no build at all.
- **No auto-import / component resolver.** Import components and composables
  explicitly from `vue-termui` — clearer, fully typed, and avoids maintaining
  unplugin magic against the dev server's runnable-`ssr` module runner. (Decision
  for phase 8; revisit only if the explicit-import friction becomes real.)
- New host tags are added in `nodeOps.createElement` and the `TuiElementTag` union
  only: the vite plugin treats the whole `tui-` prefix as custom elements, so it
  needs no per-tag list.

Built with tsdown (`tsdown.config.ts`), outputs ESM to `dist/`. oxc toolchain:
oxlint for linting, oxfmt for formatting.

## Docs deploy (Vercel)

Docs are a workspace package (`docs/package.json`, no `engines`) because Vercel
reads the nearest `package.json` above the project Root Directory and hard-fails
on `engines.node >=26.3.0` (max supported: 24.x) before install/build commands
run. Vercel project Root Directory MUST be `docs`; build settings pinned in
`docs/vercel.json`. Keep `engines` out of `docs/package.json`.
