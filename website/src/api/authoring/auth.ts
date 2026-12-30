import type { RequestBody, Schemas } from '../spec'
import { apiRequest } from './client'

// The API always answers the whole record, but only the id is required here, so
// the auth store can hold a session whose user it has not fetched yet.
export type CurrentUser = Pick<Schemas['User'], 'id'> & Partial<Pick<Schemas['User'], 'email' | 'name' | 'is_admin'>>

export type LoginResponse = Omit<Schemas['LoginResponse'], 'user'> & { user: CurrentUser }

export type StartSignIn = RequestBody<'startSignIn'>

export type CompleteSignIn = RequestBody<'completeSignIn'>

export async function startSignIn(request: StartSignIn): Promise<string> {
  const { url } = await apiRequest<Schemas['SignInResponse']>('/api/auth/sign-in', {
    method: 'POST',
    body: JSON.stringify(request),
  })
  return url
}

export async function completeSignIn(request: CompleteSignIn): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/api/auth/sign-in/complete', {
    method: 'POST',
    body: JSON.stringify(request),
  })
}

// An explicit token marks the request as not riding on the ambient session, so
// a 401 from an already-dead token is not mistaken for the session expiring.
export async function logout(token?: string): Promise<string | null> {
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined
  const ended = await apiRequest<Schemas['LogoutResponse']>('/api/auth/logout', { method: 'POST', headers })
  return ended.logout_url
}

export async function fetchCurrentUser(): Promise<CurrentUser> {
  return apiRequest<CurrentUser>('/api/auth/me')
}

export async function updateMe(name: string): Promise<CurrentUser> {
  return apiRequest<CurrentUser>('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
}

// Mirrors the API's own limit, for wording it; the API enforces it.
export const NAME_MAX_LENGTH = 80

export async function revokeAllSessions(): Promise<string | null> {
  const ended = await apiRequest<Schemas['LogoutResponse']>('/api/auth/sessions/revoke-all', { method: 'POST' })
  return ended.logout_url
}
