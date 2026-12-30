import { apiRequest } from './authoring/client'
import type { CurrentUser } from './authoring/auth'
import type { Narrow, RequestBody, Schemas } from './spec'

export type AdminUser = Schemas['UserSummary']

export type UserChange = Narrow<RequestBody<'updateUser'>, { is_admin?: boolean; disabled?: boolean }>

export type InviteRequest = Narrow<RequestBody<'createInvite'>, { name: string; is_admin: boolean }>

export type Invite = Omit<Schemas['InviteResponse'], 'user'> & { user: CurrentUser }

// The answer doesn't carry the link's expiry; this is the lifetime the API asks
// WorkOS for (sparks-effect-api README, "Invites").
export const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000

export async function listUsers(): Promise<AdminUser[]> {
  return apiRequest<AdminUser[]>('/api/admin/users')
}

// The API refuses an admin demoting or disabling themselves with 409.
export async function updateUser(id: string, change: UserChange): Promise<CurrentUser> {
  return apiRequest<CurrentUser>(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(change),
  })
}

export async function createInvite(invite: InviteRequest): Promise<Invite> {
  return apiRequest<Invite>('/api/admin/invites', { method: 'POST', body: JSON.stringify(invite) })
}
