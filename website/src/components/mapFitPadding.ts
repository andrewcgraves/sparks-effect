export interface FitPadding {
  top: number
  bottom: number
  left: number
  right: number
}

const SITE_PADDING: FitPadding = { top: 56, bottom: 112, left: 56, right: 56 }
const MIN_PADDING = 8
// Between what is fitted and whatever the page lays over the map.
const CLEAR_OF_COVER = 24

// The site's padding is a fixed size chosen for a map hundreds of pixels on a
// side. In a small frame it becomes a share of the frame instead, so the fit
// keeps most of it; the bottom keeps its larger share for what sits there.
//
// `covered` is how much of each side the page lays its own panels over.
export function mapFitPadding(width: number, height: number, covered: Partial<FitPadding> = {}): FitPadding {
  // Nothing can be fitted into a map with no size yet; the fit that follows
  // its first measurement is the one that counts.
  if (width <= 0 || height <= 0) return { ...SITE_PADDING }
  const { top = 0, bottom = 0, left = 0, right = 0 } = covered
  const share = (fixed: number, fraction: number, size: number) =>
    Math.max(MIN_PADDING, Math.min(fixed, Math.round(size * fraction)))
  const over = (padding: number, cover: number) => (cover > 0 ? Math.max(padding, cover + CLEAR_OF_COVER) : padding)
  const open = { width: Math.max(1, width - left - right), height }
  const padding = {
    top: over(share(SITE_PADDING.top, 0.1, open.height), top),
    bottom: over(share(SITE_PADDING.bottom, 0.2, open.height), bottom),
    left: left + share(SITE_PADDING.left, 0.15, open.width),
    right: right + share(SITE_PADDING.right, 0.15, open.width),
  }
  // MapLibre answers a padding that leaves no room by zooming right out.
  const cramped = padding.top + padding.bottom > height * 0.75 || padding.left + padding.right > width * 0.75
  return cramped && (top || bottom || left || right) ? mapFitPadding(width, height) : padding
}
