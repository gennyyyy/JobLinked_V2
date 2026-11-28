import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cropImage, fitWithin, validateImageFile } from '../images'

const img = (type, size) => ({ type, size })

describe('fitWithin', () => {
  it('downscales the long edge to the max and keeps the ratio', () => {
    expect(fitWithin(2048, 1024)).toEqual({ width: 512, height: 256 })
    expect(fitWithin(1024, 1024)).toEqual({ width: 512, height: 512 })
  })
  it('never upscales and never returns zero', () => {
    expect(fitWithin(200, 100)).toEqual({ width: 200, height: 100 })
    expect(fitWithin(1, 1000)).toEqual({ width: 1, height: 512 })
    // 512 / 10000 rounds to 0, so only the Math.max(1, ...) clamp keeps width.
    expect(fitWithin(1, 10000)).toEqual({ width: 1, height: 512 })
  })
})

describe('validateImageFile', () => {
  it('rejects missing, wrong-type, and oversized files with the existing copy', () => {
    expect(() => validateImageFile(null)).toThrow('Choose an image first.')
    expect(() => validateImageFile(img('image/gif', 10))).toThrow('Use a PNG, JPG, or WEBP image.')
    expect(() => validateImageFile(img('image/png', 10 * 1024 * 1024 + 1))).toThrow('That image is too large. Choose one under 10 MB.')
  })
  it('accepts a supported image under the limit', () => {
    expect(() => validateImageFile(img('image/png', 1024))).not.toThrow()
  })
  it('accepts a file of exactly 10 MB', () => {
    const max = 10 * 1024 * 1024
    expect(() => validateImageFile(img('image/png', max))).not.toThrow()
  })
})

describe('cropImage', () => {
  let bitmap
  let drawImage
  let fillRect
  let toBlob

  beforeEach(() => {
    bitmap = { width: 1000, height: 500, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
    drawImage = vi.fn()
    fillRect = vi.fn()
    // jsdom has no 2d context; stub it and record what the helper draws.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillStyle: '', fillRect, drawImage })
    toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
      callback(new Blob(['x'], { type: 'image/jpeg' }))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('draws the chosen area at the 512 px limit, names it .jpg, and closes the bitmap', async () => {
    const file = new File(['img'], 'photo.png', { type: 'image/png' })
    const out = await cropImage(file, { x: 10, y: 20, width: 1000, height: 500 })

    expect(drawImage).toHaveBeenCalledWith(bitmap, 10, 20, 1000, 500, 0, 0, 512, 256)
    expect(fillRect).toHaveBeenCalledWith(0, 0, 512, 256)
    expect(toBlob.mock.calls[0].slice(1)).toEqual(['image/jpeg', 0.85])
    expect(out.name).toBe('photo.jpg')
    expect(out.type).toBe('image/jpeg')
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('rejects with the existing copy when the canvas yields no blob', async () => {
    toBlob.mockImplementation(function (callback) {
      callback(null)
    })
    await expect(cropImage(new File(['img'], 'photo.png', { type: 'image/png' }), { x: 0, y: 0, width: 10, height: 10 }))
      .rejects.toThrow('Could not process that image.')
  })
})
