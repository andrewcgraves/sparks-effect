// What a run has left to do: controls nobody used and pages nobody opened.

// What each page offered and nobody used. A control on several pages, such as
// the site header's, is listed once, on the first page it was seen on.
export function untouched(seen: ReadonlyMap<string, ReadonlySet<string>>, touched: ReadonlySet<string>) {
  const listed = new Set(touched)
  return [...seen]
    .map(([path, all]) => {
      const left = [...all].filter((control) => !listed.has(control))
      left.forEach((control) => listed.add(control))
      return { path, left }
    })
    .filter(({ left }) => left.length > 0)
}

export const withoutQuery = (path: string) => path.split('?')[0]

function fits(pattern: string, path: string): boolean {
  const parts = path.split('/')
  const wanted = pattern.split('/')
  return parts.length === wanted.length && wanted.every((part, i) => part.startsWith(':') || part === parts[i])
}

// A visit counts for the one entry that names it most exactly, so a page with
// a query is not its plain self, nor /services/new a line whose slug is "new".
export function unvisited(pages: string[], visited: Iterable<string>): string[] {
  const reached = new Set([...visited].map((visit) => {
    const path = withoutQuery(visit)
    return [visit, path].find((exact) => pages.includes(exact)) ?? pages.find((entry) => fits(entry, path))
  }))
  return pages.filter((entry) => !reached.has(entry))
}
