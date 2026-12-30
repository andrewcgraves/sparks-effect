export const THEME_TOKEN_FALLBACKS = {
  '--color-data-origin': '#e1665b',
  '--color-data-egress': '#e1665b',
  '--color-ink': '#111113',
  '--color-ink-muted': '#5b5b63',
  '--color-ink-faint': '#a1a1aa',
  '--color-coral': '#e1665b',
  '--color-error': '#b8473d',
} as const

export type ThemeTokenName = keyof typeof THEME_TOKEN_FALLBACKS

export function readThemeToken(name: ThemeTokenName): string {
  const fallback = THEME_TOKEN_FALLBACKS[name]
  if (typeof getComputedStyle !== 'function') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}
