/**
 * Turn RGBA pixels read from the GPU, whose colours are already multiplied by
 * their alpha, into the plain colours that canvases and PNGs hold.
 */
export function unpremultiply(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]
    if (alpha === 0 || alpha === 255) continue
    const scale = 255 / alpha
    pixels[i] *= scale
    pixels[i + 1] *= scale
    pixels[i + 2] *= scale
  }
}
