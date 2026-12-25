import { describe, expect, it } from 'vitest'
import { unpremultiply } from '@/lib/canvas/unpremultiply'

describe('unpremultiply', () => {
  it('restores colours, leaving solid and empty pixels alone', () => {
    const pixels = new Uint8ClampedArray([
      ...[110, 60, 30, 128], // half see-through
      ...[220, 120, 60, 255],
      ...[0, 0, 0, 0],
      ...[41, 40, 0, 40], // a colour rounded above its alpha
    ])
    unpremultiply(pixels)
    expect([...pixels]).toEqual([
      ...[219, 120, 60, 128],
      ...[220, 120, 60, 255],
      ...[0, 0, 0, 0],
      ...[255, 255, 0, 40],
    ])
  })
})
