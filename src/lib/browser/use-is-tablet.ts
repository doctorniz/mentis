import { useMediaQuery } from './use-media-query'

/**
 * Touch, and a screen (not a window) at least 600px on its short side, which
 * phones are not. A query, so a foldable opening or closing is noticed.
 */
const TABLET = '(pointer: coarse) and (min-device-width: 600px) and (min-device-height: 600px)'

/**
 * Whether this is a tablet: worked by touch, on a screen larger than a phone's.
 * It says nothing about the layout, which follows the window's width
 * (`breakpoints.ts`): a small tablet held upright has the phone's.
 */
export function useIsTablet(): boolean {
  return useMediaQuery(TABLET)
}
