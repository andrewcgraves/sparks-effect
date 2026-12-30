import type { Page } from 'playwright'

// Signs in the way a visitor does, through the hosted page that
// ../api/cmd/fakeworkos serves in WorkOS's place.
export async function signInAs(page: Page, site: string, email: string): Promise<void> {
  await page.goto(`${site}/login`, { waitUntil: 'load' })
  await page.getByTestId('sign-in').click()
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await signedIn(page, site)
}

export async function acceptInvitation(page: Page, site: string, link: string): Promise<void> {
  await page.goto(link, { waitUntil: 'load' })
  await page.getByRole('button').click()
  await signedIn(page, site)
}

async function signedIn(page: Page, site: string): Promise<void> {
  await page.waitForURL(
    (url) => url.origin === site && !['/login', '/auth/callback'].includes(url.pathname),
    { timeout: 15_000 },
  )
}

export async function sessionToken(page: Page): Promise<string> {
  const token = await page.evaluate<string | undefined>(
    `JSON.parse(window.localStorage.getItem('sparks-effect.auth') ?? '{}').token`,
  )
  if (!token) throw new Error('the site holds no session')
  return token
}
