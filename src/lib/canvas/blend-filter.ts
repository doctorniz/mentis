import { Filter, GlProgram, Texture, defaultFilterVert } from 'pixi.js'
import type { BlendMode } from '@/lib/canvas/constants'

/**
 * Layer blend modes, by the W3C compositing formulas.
 *
 * Pixi's own are not used: they assume an opaque backdrop, and layers are
 * mostly transparent (its `multiply` paints black where nothing is below).
 * Here ink with nothing below it keeps its own colour.
 */

/** Per mode, the blended colour `B(b, s)`: `b` is the backdrop, `s` the layer. */
const BLENDS: Record<Exclude<BlendMode, 'normal'>, string> = {
  multiply: 'b * s',
  screen: 'b + s - b * s',
  overlay: 'hardLight(s, b)',
  darken: 'min(b, s)',
  lighten: 'max(b, s)',
  'color-dodge': 'vec3(dodge(b.r, s.r), dodge(b.g, s.g), dodge(b.b, s.b))',
  'color-burn':
    '1.0 - vec3(dodge(1.0 - b.r, 1.0 - s.r), dodge(1.0 - b.g, 1.0 - s.g), dodge(1.0 - b.b, 1.0 - s.b))',
  'hard-light': 'hardLight(b, s)',
  'soft-light': 'softLight(b, s)',
  difference: 'abs(b - s)',
  exclusion: 'b + s - 2.0 * b * s',
  luminosity: 'setLum(b, lum(s))',
  color: 'setLum(s, lum(b))',
  saturation: 'setLum(setSat(b, sat(s)), lum(b))',
}

const FUNCTIONS = `
vec3 hardLight(vec3 b, vec3 s) {
  return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s));
}

float dodge(float b, float s) {
  if (b <= 0.0) return 0.0;
  if (s >= 1.0) return 1.0;
  return min(1.0, b / (1.0 - s));
}

vec3 softLight(vec3 b, vec3 s) {
  vec3 d = mix(((16.0 * b - 12.0) * b + 4.0) * b, sqrt(b), step(0.25, b));
  return mix(
    b - (1.0 - 2.0 * s) * b * (1.0 - b),
    b + (2.0 * s - 1.0) * (d - b),
    step(0.5, s)
  );
}

float lum(vec3 c) {
  return dot(c, vec3(0.3, 0.59, 0.11));
}

vec3 setLum(vec3 c, float l) {
  c += l - lum(c);
  float low = min(c.r, min(c.g, c.b));
  float high = max(c.r, max(c.g, c.b));
  if (low < 0.0) c = l + (c - l) * l / (l - low);
  if (high > 1.0) c = l + (c - l) * (1.0 - l) / (high - l);
  return c;
}

float sat(vec3 c) {
  return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
}

vec3 setSat(vec3 c, float s) {
  float range = sat(c);
  if (range <= 0.0) return vec3(0.0);
  return (c - min(c.r, min(c.g, c.b))) * s / range;
}
`

/** The filter for a stored blend mode, or null for `normal` and unknown names. */
export function createBlendFilter(mode: string): Filter | null {
  if (!Object.hasOwn(BLENDS, mode)) return null
  const blend = BLENDS[mode as keyof typeof BLENDS]
  return new Filter({
    glProgram: GlProgram.from({
      name: `layer-blend-${mode}`,
      vertex: defaultFilterVert,
      // Texture colours are premultiplied. The output goes on top of the
      // backdrop with normal blending, which adds the backdrop's own share.
      fragment: `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uBackTexture;
${FUNCTIONS}
void main() {
  vec4 front = texture(uTexture, vTextureCoord);
  vec4 back = texture(uBackTexture, vTextureCoord);
  if (front.a <= 0.0 || back.a <= 0.0) {
    finalColor = front;
    return;
  }
  vec3 s = min(front.rgb / front.a, 1.0);
  vec3 b = min(back.rgb / back.a, 1.0);
  vec3 blended = clamp(${blend}, 0.0, 1.0);
  finalColor = vec4(mix(s, blended, back.a) * front.a, front.a);
}
`,
    }),
    resources: { uBackTexture: Texture.EMPTY },
    blendRequired: true,
    resolution: 'inherit',
  })
}
