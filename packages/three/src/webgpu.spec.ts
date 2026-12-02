// @vitest-environment node
// @ts-expect-error untyped in @types/three
import { yieldToMain } from 'three/src/utils.js'
import { afterEach, describe, expect, it } from 'vitest'
import { installBrowserGlobals, keepNavigatorUserAgent } from './webgpu'

describe('installBrowserGlobals', () => {
  it("lets three's async builds yield without a global requestAnimationFrame", async () => {
    installBrowserGlobals()

    expect(typeof globalThis.requestAnimationFrame).toBe('undefined')
    await expect(yieldToMain()).resolves.toBeUndefined()
  })
})

describe('keepNavigatorUserAgent', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
  })

  /** What bun-webgpu's `setupGlobals` does to the global. */
  function installGpuNavigator(): void {
    Object.defineProperty(globalThis, 'navigator', {
      value: { ...globalThis.navigator, gpu: {} },
      writable: true,
      configurable: true,
    })
  }

  it('re-attaches the userAgent the WebGPU shim drops', () => {
    // bun-webgpu replaces the global with `{ ...navigator, gpu }`, and Node
    // exposes `userAgent` as a prototype getter — which a spread does not copy.
    // three's loaders read it unguarded (GLTFLoader: `userAgent.match(...)`),
    // so losing it turns every GLTF/texture load into a TypeError.
    const userAgent = globalThis.navigator.userAgent
    expect(userAgent).toBeTypeOf('string')

    installGpuNavigator()
    expect((globalThis.navigator as { userAgent?: string }).userAgent).toBeUndefined()

    keepNavigatorUserAgent(userAgent)
    expect(globalThis.navigator.userAgent).toBe(userAgent)
  })

  it('leaves a navigator that kept its userAgent alone', () => {
    keepNavigatorUserAgent('ignored')
    expect(globalThis.navigator.userAgent).not.toBe('ignored')
  })
})
