import { useMediaQuery } from './use-media-query'

/**
 * A phone's layout, or a screen with no pointer that hovers: buttons that
 * appear on hover never would, so an item has a ⋯ there instead.
 */
export const useNoHover = () => useMediaQuery('(max-width: 767px), (hover: none)')
