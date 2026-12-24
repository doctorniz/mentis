import { useMediaQuery } from './use-media-query'

/** The short side of the smallest tablets; phones are narrower. */
const TABLET_MIN_SIDE = 600

/**
 * Whether this is a tablet: worked by touch, on a screen larger than a phone's.
 * It says nothing about the layout, which follows the window's width
 * (`breakpoints.ts`): a small tablet held upright has the phone's.
 */
export function useIsTablet(): boolean {
  const touch = useMediaQuery('(pointer: coarse)')
  return touch && Math.min(window.screen.width, window.screen.height) >= TABLET_MIN_SIDE
}
