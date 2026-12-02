// End-to-end check of a 3D page: mounts the real page through the same app
// setup and built packages (`vue-termui`, `@vue-termui/three` resolve to their
// dist, like the app) into a test terminal, renders real GPU frames, and
// inspects the cells the 3D viewport painted. It guards against frames that
// render "something" but not the scene: garbage camera matrices fill the view
// with a few flat colors, a dead pipeline leaves only the clear color. Logged
// errors fail it too.
//
// One spec file per page: the app runs in a fresh process, and vitest isolates
// files, so a global one page installs (e.g. `self`, set once WebGPU boots)
// can't hide another page's dependency on it.
import type { Renderable } from '@opentui/core'
import { createTestRenderer, type TestRendererSetup } from '@opentui/core/testing'
import { ThreeRenderable } from '@vue-termui/three'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { createTuiApp, type Component } from 'vue-termui'
import { mockConsoleError, mockConsoleWarn } from '../../src/__tests__/mock-console'

type RGB = [number, number, number]

interface Cell {
  char: string
  fg: RGB
  bg: RGB
}

function findThree(node: Renderable): ThreeRenderable | null {
  if (node instanceof ThreeRenderable) return node
  for (const child of node.getChildren()) {
    const found = findThree(child)
    if (found) return found
  }
  return null
}

const to255 = ({ r, g, b }: { r: number; g: number; b: number }): RGB =>
  [r, g, b].map((channel) => Math.round(channel * 255)) as RGB

function viewportCells(test: TestRendererSetup, three: ThreeRenderable): Cell[] {
  const { lines } = test.captureSpans()
  const cells: Cell[] = []
  for (let y = three.y; y < three.y + three.height; y++) {
    let x = 0
    for (const span of lines[y]!.spans) {
      for (const char of span.text) {
        if (x >= three.x && x < three.x + three.width) {
          cells.push({ char, fg: to255(span.fg), bg: to255(span.bg) })
        }
        x++
      }
    }
  }
  return cells
}

function hexToRGB(hex: string): RGB {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as RGB
}

const near = (color: RGB, target: RGB) =>
  color.every((channel, i) => Math.abs(channel - target[i]!) < 12)

/** Share of cells that show only the clear color. */
function backgroundShare(cells: Cell[], background: RGB): number {
  const isBackground = ({ char, fg, bg }: Cell) =>
    char === '█'
      ? near(fg, background)
      : char === ' '
        ? near(bg, background)
        : near(fg, background) && near(bg, background)
  return cells.filter(isBackground).length / cells.length
}

/** Distinct foreground colors, quantized to 4 bits per channel. */
function colorCount(cells: Cell[]): number {
  return new Set(cells.map(({ fg }) => fg.map((channel) => channel >> 4).join())).size
}

export interface PageCase {
  name: string
  page: Component
  /** The page's renderer `backgroundColor`. */
  background: string
  /**
   * Healthy range of {@link backgroundShare}, measured on 120x40 frames (stable
   * within ±0.03). A broken uniform upload (the bun:ffi `ptr()` byteOffset bug)
   * leaves it and drops the viewport to a handful of colors.
   */
  backgroundShare: [min: number, max: number]
}

/**
 * Renders `page` and checks its 3D viewport looks like a scene. Import the page
 * statically in the spec: Rapier pages warm up their wasm at import time, which
 * must happen before the test terminal is created.
 */
export function describeThreePage({
  name,
  page,
  background,
  backgroundShare: [min, max],
}: PageCase): void {
  // Real GPU devices: local only, like the WGPURenderer specs.
  describe.skipIf(process.env.CI)(name, () => {
    mockConsoleError()
    mockConsoleWarn()

    it('draws the scene', { timeout: 60_000 }, async () => {
      const test = await createTestRenderer({ width: 120, height: 40 })
      const app = createTuiApp(test.renderer, page)
      app.mount()

      try {
        const three = findThree(test.renderer.root)
        expect(three).not.toBeNull()

        // the engine initializes lazily on the first frames
        await vi.waitFor(
          async () => {
            await test.renderOnce()
            expect(viewportCells(test, three!).some(({ char }) => char === '█')).toBe(true)
          },
          { timeout: 30_000, interval: 30 },
        )
        // let async content (Rapier, GLTF models, textures) land; frames are
        // sequential by nature
        for (let frame = 0; frame < 20; frame++) {
          // eslint-disable-next-line no-await-in-loop
          await test.renderOnce()
          // eslint-disable-next-line no-await-in-loop
          await sleep(30)
        }

        const cells = viewportCells(test, three!)
        expect(colorCount(cells)).toBeGreaterThanOrEqual(12)
        const share = backgroundShare(cells, hexToRGB(background))
        expect(share).toBeGreaterThanOrEqual(min)
        expect(share).toBeLessThanOrEqual(max)
      } finally {
        app.unmount()
        test.renderer.destroy()
      }
    })
  })
}
