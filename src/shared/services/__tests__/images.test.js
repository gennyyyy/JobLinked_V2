import { describe, expect, it } from 'vitest'
import { fitWithin, validateImageFile } from '../images'

const img = (type, size) => ({ type, size })

describe('fitWithin', () => {
  it('downscales the long edge to the max and keeps the ratio', () => {
    expect(fitWithin(2048, 1024)).toEqual({ width: 512, height: 256 })
    expect(fitWithin(1024, 1024)).toEqual({ width: 512, height: 512 })
  })
  it('never upscales and never returns zero', () => {
    expect(fitWithin(200, 100)).toEqual({ width: 200, height: 100 })
    expect(fitWithin(1, 1000)).toEqual({ width: 1, height: 512 })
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
})
