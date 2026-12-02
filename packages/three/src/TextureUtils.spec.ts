// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Jimp } from 'jimp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TextureUtils } from './TextureUtils'

describe('TextureUtils.fromFile', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'vue-termui-texture-'))
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('loads a PNG as RGBA texture data flipped for the sampler', async () => {
    const path = join(dir, 'pixels.png') as `${string}.png`
    // 1x2: red on top, blue below
    const image = new Jimp({ width: 1, height: 2, color: 0xff_00_00_ff })
    image.setPixelColor(0x00_00_ff_ff, 0, 1)
    await image.write(path)

    const texture = await TextureUtils.fromFile(path)

    expect(texture?.image.width).toBe(1)
    expect(texture?.image.height).toBe(2)
    expect(Array.from(texture!.image.data!)).toEqual([0, 0, 255, 255, 255, 0, 0, 255])
  })
})
