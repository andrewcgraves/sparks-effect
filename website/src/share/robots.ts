// Every private page in src/router/index.ts sits under one of these prefixes.
// /welcome and /set-password are the old invite links, which carry a one-time
// token; /auth/ is where WorkOS sends people back with a sign-in code. /api/ holds the functions behind
// /robots.txt and /sitemap.xml, which would otherwise be crawled as duplicates.
export const DISALLOWED_PATHS = ['/authoring', '/login', '/auth/', '/account', '/admin', '/welcome', '/set-password', '/api/']

// The Sitemap line has to be absolute, which is why this is served per request
// (api/robots.ts) rather than as a static file: the build cannot know which
// host will serve it, and production is a promotion of the staging build
// (docs/releases.md). The rules are the same on every host; staging and
// previews are kept out of the index by X-Robots-Tag (vercel.json), which a
// crawler only sees if robots.txt lets it fetch the page.
export function robotsTxt(origin: string): string {
  return [
    'User-agent: *',
    'Allow: /',
    ...DISALLOWED_PATHS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n')
}
