// @vitest-environment node
import { OptimizedBuffer, RGBA } from '@opentui/core'
import { createTestRenderer, type TestRendererSetup } from '@opentui/core/testing'
import {
  BoxGeometry,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
} from 'three'
import { describe, expect, it } from 'vitest'
import { ThreeCliRenderer } from './WGPURenderer'

// OptimizedBuffer fg/bg hold 4 entries per cell with 0-255 channel values
const RED = RGBA.fromValues(1, 0, 0, 1)

// drawing into the renderer's own buffers needs an active frame
const ownedBuffer = ({ renderer }: TestRendererSetup): OptimizedBuffer =>
  OptimizedBuffer.create(renderer.width, renderer.height, renderer.widthMethod, {
    owner: renderer.nativeScene,
  })

const cells = (buffer: OptimizedBuffer) =>
  buffer.withBuffers(({ char, fg, bg }) => ({ char: char.slice(), fg: fg.slice(), bg: bg.slice() }))

// GPU-less CI runners are unreliable for real device creation: Dawn falls
// back past Vulkan (VK_ERROR_INCOMPATIBLE_DRIVER) and node:ffi's experimental
// internals can then abort the whole worker (abseil raw_hash_set assertion) —
// a native crash no try/catch can contain. Keep these as local integration
// tests; the FFI shim itself stays covered on CI by bun-ffi.spec.ts.
// Crash example: https://github.com/vue-terminal/vue-termui/actions/runs/29015437754
describe.skipIf(process.env.CI)('ThreeCliRenderer', () => {
  it(
    'draws the clear color into the buffer without supersampling',
    { timeout: 30_000 },
    async () => {
      const test = await createTestRenderer({ width: 16, height: 8 })
      const engine = new ThreeCliRenderer(test.renderer, {
        width: 16,
        height: 8,
        mode: 'none',
        backgroundColor: RED,
      })
      await engine.init()

      const buffer = ownedBuffer(test)
      await engine.drawScene(new Scene(), buffer, 0)

      const { char, fg } = cells(buffer)
      expect(String.fromCodePoint(char[0]!)).toBe('█')
      expect(fg[0]!).toBeGreaterThan(230)
      expect(fg[1]!).toBeLessThan(25)

      engine.destroy()
      test.renderer.destroy()
    },
  )

  it('draws a mesh over the clear color', { timeout: 30_000 }, async () => {
    const test = await createTestRenderer({ width: 16, height: 8 })
    const engine = new ThreeCliRenderer(test.renderer, {
      width: 16,
      height: 8,
      mode: 'none',
      backgroundColor: RED,
    })
    await engine.init()
    const camera = new PerspectiveCamera(60, 2, 0.1, 100)
    camera.position.set(0, 0, 3)
    engine.setActiveCamera(camera)
    const scene = new Scene()
    // fills the view
    scene.add(new Mesh(new BoxGeometry(8, 8, 1), new MeshBasicMaterial({ color: 0x00_00_ff })))

    const buffer = ownedBuffer(test)
    await engine.drawScene(scene, buffer, 0)

    const { fg } = cells(buffer)
    const center = (4 * 16 + 8) * 4
    expect(fg[center]!).toBeLessThan(25)
    expect(fg[center + 2]!).toBeGreaterThan(230)

    engine.destroy()
    test.renderer.destroy()
  })

  it('projects a mesh through the camera', { timeout: 30_000 }, async () => {
    const test = await createTestRenderer({ width: 32, height: 16 })
    const engine = new ThreeCliRenderer(test.renderer, {
      width: 32,
      height: 16,
      mode: 'none',
      backgroundColor: RED,
    })
    await engine.init()
    const camera = new PerspectiveCamera(60, 2, 0.1, 100)
    camera.position.set(0, 0, 10)
    engine.setActiveCamera(camera)
    const scene = new Scene()
    scene.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: 0x00_00_ff })))

    const buffer = ownedBuffer(test)
    await engine.drawScene(scene, buffer, 0)

    const { fg } = cells(buffer)
    const blueCells = Array.from({ length: 32 * 16 }, (_, i) => fg[i * 4 + 2]!).filter(
      (blue) => blue > 230,
    )
    // 1 unit at distance 9.5 spans ~1/11 of the view height: ~3 of 512 cells
    expect(blueCells.length).toBeGreaterThan(0)
    expect(blueCells.length).toBeLessThan(16)
    const center = (8 * 32 + 16) * 4
    expect(fg[center + 2]!).toBeGreaterThan(230)

    engine.destroy()
    test.renderer.destroy()
  })

  it('draws a textured mesh', { timeout: 30_000 }, async () => {
    const test = await createTestRenderer({ width: 16, height: 8 })
    const engine = new ThreeCliRenderer(test.renderer, {
      width: 16,
      height: 8,
      mode: 'none',
      backgroundColor: RED,
    })
    await engine.init()
    const camera = new PerspectiveCamera(60, 2, 0.1, 100)
    camera.position.set(0, 0, 3)
    engine.setActiveCamera(camera)
    const map = new DataTexture(new Uint8Array([0, 255, 0, 255]), 1, 1, RGBAFormat)
    map.needsUpdate = true
    const scene = new Scene()
    scene.add(new Mesh(new BoxGeometry(8, 8, 1), new MeshBasicMaterial({ map })))

    const buffer = ownedBuffer(test)
    await engine.drawScene(scene, buffer, 0)

    const { fg } = cells(buffer)
    const center = (4 * 16 + 8) * 4
    expect(fg[center]!).toBeLessThan(25)
    expect(fg[center + 1]!).toBeGreaterThan(230)

    engine.destroy()
    test.renderer.destroy()
  })

  it(
    'renders through the GPU supersampling compute path by default',
    { timeout: 30_000 },
    async () => {
      const test = await createTestRenderer({ width: 16, height: 8 })
      const engine = new ThreeCliRenderer(test.renderer, {
        width: 16,
        height: 8,
        backgroundColor: RED,
      })
      await engine.init()

      const buffer = ownedBuffer(test)
      await engine.drawScene(new Scene(), buffer, 0)

      const { bg } = cells(buffer)
      expect(bg[0]!).toBeGreaterThan(230)
      expect(bg[1]!).toBeLessThan(25)

      engine.destroy()
      test.renderer.destroy()
    },
  )

  it(
    'renders through the ASCII compute path with luminance-mapped glyphs',
    { timeout: 30_000 },
    async () => {
      const test = await createTestRenderer({ width: 16, height: 8 })
      const engine = new ThreeCliRenderer(test.renderer, {
        width: 16,
        height: 8,
        mode: { name: 'ascii', options: { style: 'ramp' } },
        backgroundColor: RED,
      })
      await engine.init()

      const buffer = ownedBuffer(test)
      await engine.drawScene(new Scene(), buffer, 0)

      const { char, fg, bg } = cells(buffer)
      // red clear: luminance 0.2126 lands on index 2 of the default ramp
      expect(String.fromCodePoint(char[0]!)).toBe(':')
      // hue is brightness-normalized into fg; density comes from the glyph
      expect(fg[0]!).toBeGreaterThan(230)
      expect(fg[1]!).toBeLessThan(25)
      expect(bg[0]!).toBeLessThan(25)

      // full cycle returns to ascii and still renders (the quadrant and ascii
      // pipelines swap without rebuilding buffers), with the 'ramp' style kept
      for (const expected of ['none', 'cpu', 'gpu', 'ascii']) {
        engine.cycleMode()
        expect(engine.getMode().name).toBe(expected)
      }
      expect(engine.getMode().ascii.style).toBe('ramp')
      await engine.drawScene(new Scene(), buffer, 0)
      expect(String.fromCodePoint(char[0]!)).toBe(':')

      engine.destroy()
      test.renderer.destroy()
    },
  )

  it('renders through the shape-vector ASCII path by default', { timeout: 30_000 }, async () => {
    const test = await createTestRenderer({ width: 16, height: 8 })
    const engine = new ThreeCliRenderer(test.renderer, {
      width: 16,
      height: 8,
      mode: 'ascii',
      backgroundColor: RED,
    })
    await engine.init()
    expect(engine.getMode().ascii.style).toBe('shape')

    const buffer = ownedBuffer(test)
    await engine.drawScene(new Scene(), buffer, 0)

    const { char, fg, bg } = cells(buffer)
    // a uniform red clear has the same sampling vector in every cell, so
    // every cell picks the same printable ASCII glyph (which one depends on
    // the coverage table), with the hue normalized into fg
    const glyph = char[0]!
    expect(glyph).toBeGreaterThan(0x20)
    expect(glyph).toBeLessThan(0x7f)
    expect(char[1]).toBe(glyph)
    expect(fg[0]!).toBeGreaterThan(230)
    expect(fg[1]!).toBeLessThan(25)
    expect(bg[0]!).toBeLessThan(25)

    // switching styles resizes the render target (4x8 -> 2x2 per cell) and
    // swaps pipelines without breaking the next frame
    engine.setMode({ name: 'ascii', options: { style: 'ramp' } })
    await engine.drawScene(new Scene(), buffer, 0)
    expect(String.fromCodePoint(char[0]!)).toBe(':')

    engine.destroy()
    test.renderer.destroy()
  })

  it(
    'survives toggling supersampling while a readback map is in flight',
    { timeout: 30_000 },
    async () => {
      const test = await createTestRenderer({ width: 16, height: 8 })
      const engine = new ThreeCliRenderer(test.renderer, {
        width: 16,
        height: 8,
        mode: 'none',
        backgroundColor: RED,
      })
      await engine.init()
      const buffer = ownedBuffer(test)
      // three acquires the canvas context (and our readback buffer) lazily
      await engine.drawScene(new Scene(), buffer, 0)

      // keypress-style toggle lands while mapAsync is pending; it must not
      // destroy the buffer under the mapping (WGPU aborts the map otherwise)
      const canvas = (engine as unknown as { canvas: { readbackBuffer: GPUBuffer } }).canvas
      const readback = canvas.readbackBuffer
      const originalMapAsync = readback.mapAsync.bind(readback)
      readback.mapAsync = (...args: Parameters<GPUBuffer['mapAsync']>) => {
        const pending = originalMapAsync(...args)
        engine.cycleMode()
        return pending
      }

      await expect(engine.drawScene(new Scene(), buffer, 0)).resolves.toBeUndefined()
      // next frame renders through the new mode with the replacement buffer
      await engine.drawScene(new Scene(), buffer, 0)

      engine.destroy()
      test.renderer.destroy()
    },
  )

  it('resizes the render target with the output size', { timeout: 30_000 }, async () => {
    const test = await createTestRenderer({ width: 16, height: 8 })
    const engine = new ThreeCliRenderer(test.renderer, { width: 16, height: 8 })
    await engine.init()

    engine.setSize(24, 12)
    const buffer = ownedBuffer(test)
    await engine.drawScene(new Scene(), buffer, 0)

    engine.destroy()
    test.renderer.destroy()
  })

  it.each(['absent', 'readonly'] as const)(
    'drives the three animation loop through the CLI renderer with %s browser globals',
    { timeout: 30_000 },
    async (globals) => {
      const names = ['requestAnimationFrame', 'cancelAnimationFrame'] as const
      const original = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))
      const test = await createTestRenderer({ width: 8, height: 4 })
      try {
        for (const name of names) {
          if (globals === 'absent') {
            Reflect.deleteProperty(globalThis, name)
          } else {
            Object.defineProperty(globalThis, name, {
              configurable: true,
              writable: false,
              value: () => expect.fail(`three must not call global ${name}`),
            })
          }
        }
        const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))

        const engine = new ThreeCliRenderer(test.renderer, { width: 8, height: 4, mode: 'none' })
        await engine.init()
        await test.renderOnce()
        engine.destroy()

        expect(names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))).toEqual(
          descriptors,
        )
      } finally {
        for (const [index, name] of names.entries()) {
          const descriptor = original[index]
          if (descriptor) Object.defineProperty(globalThis, name, descriptor)
          else Reflect.deleteProperty(globalThis, name)
        }
        test.renderer.destroy()
      }
    },
  )
})
