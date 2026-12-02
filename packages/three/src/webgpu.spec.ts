// @vitest-environment node
// @ts-expect-error untyped in @types/three
import { yieldToMain } from 'three/src/utils.js'
import { describe, expect, it } from 'vitest'
import { installBrowserGlobals } from './webgpu'

describe('installBrowserGlobals', () => {
  it("lets three's async builds yield without a global requestAnimationFrame", async () => {
    installBrowserGlobals()

    expect(typeof globalThis.requestAnimationFrame).toBe('undefined')
    await expect(yieldToMain()).resolves.toBeUndefined()
  })
})
