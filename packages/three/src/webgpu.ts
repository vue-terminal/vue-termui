import { scheduler } from 'node:timers/promises'
import { registerBunFfiHooks } from './ffi/register'

/** The bun-webgpu module, loaded through the bun:ffi shim on Node. */
export type WebGPUModule = typeof import('bun-webgpu')

let webgpuModule: Promise<WebGPUModule> | undefined

/**
 * Loads bun-webgpu; on Node its `bun:ffi` imports and native-library lookup
 * resolve through the module hooks.
 */
export function loadWebGPU(): Promise<WebGPUModule> {
  if (!webgpuModule) {
    registerBunFfiHooks()
    webgpuModule = import('bun-webgpu')
  }
  return webgpuModule
}

/**
 * Installs the browser globals three/webgpu expects but Node lacks. Idempotent
 * (only fills globals that are still undefined) and free of native
 * dependencies, so it is safe to call before the GPU device exists.
 */
export function installBrowserGlobals(): void {
  const g = globalThis as Record<string, unknown>
  g.self ??= globalThis
  // three's async shader builds yield with `self.scheduler.yield()` and fall
  // back to a global `requestAnimationFrame`, which Node lacks
  g.scheduler ??= scheduler
  // NodeSampler.setupUV has an unguarded `instanceof ImageBitmap` (behind
  // `builder.isFlipY()`); ours never are, so the check resolves to false
  g.ImageBitmap ??= class ImageBitmap {}
}

/**
 * Puts `navigator.userAgent` back after the WebGPU shim replaced the global.
 *
 * bun-webgpu installs its adapter with `global.navigator = { ...navigator, gpu }`,
 * and Node exposes `userAgent` as a getter on `Navigator.prototype`, which a
 * spread does not copy — so the replacement has no `userAgent` at all. three's
 * loaders read it without guarding (`GLTFLoader` browser-sniffs with
 * `navigator.userAgent.match(…)` to pick an image decoder), so every GLTF load
 * would fail with "Cannot read properties of undefined (reading 'match')".
 *
 * No-op when the global still has one.
 */
export function keepNavigatorUserAgent(userAgent: string | undefined): void {
  const navigator = globalThis.navigator as { userAgent?: string } | undefined
  if (!navigator || userAgent === undefined || navigator.userAgent !== undefined) return
  Object.defineProperty(navigator, 'userAgent', {
    value: userAgent,
    writable: true,
    enumerable: true,
    configurable: true,
  })
}

let globalsReady: Promise<WebGPUModule> | undefined

/**
 * Installs `navigator.gpu` and the `GPU*` globals three/webgpu expects, then
 * resolves to the bun-webgpu module. Idempotent.
 *
 * @param libPath - optional override for the native Dawn library path
 */
export function setupWebGPU(libPath?: string): Promise<WebGPUModule> {
  return (globalsReady ??= loadWebGPU().then(async (webgpu) => {
    // Node exposes `navigator` as a getter-only global; bun-webgpu assigns to
    // it. Redefine it as a plain writable property first.
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    if (descriptor && !descriptor.writable && !descriptor.set) {
      Object.defineProperty(globalThis, 'navigator', {
        value: globalThis.navigator,
        writable: true,
        configurable: true,
      })
    }
    const userAgent = globalThis.navigator?.userAgent
    installBrowserGlobals()
    await webgpu.setupGlobals({ libPath })
    keepNavigatorUserAgent(userAgent)
    return webgpu
  }))
}

/**
 * Installs the `GPURenderBundleEncoder` global, which three/webgpu checks with
 * an unguarded `instanceof` on every draw. bun-webgpu does not install it, so
 * reach its class through a throwaway encoder. Idempotent.
 */
export function installRenderBundleEncoder(device: GPUDevice): void {
  const g = globalThis as Record<string, unknown>
  g.GPURenderBundleEncoder ??= device.createRenderBundleEncoder({
    colorFormats: ['rgba8unorm'],
  }).constructor
}
