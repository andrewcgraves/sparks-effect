# ADR-0006: WorkOS AuthKit says who someone is; our own sessions say they are signed in

*Recorded 2026-12-29.*

## Status

Accepted.

## Context

The API kept its own passwords: bcrypt hashes, a policy, one-time invite and
reset links, and no email, so an admin had to pass every link on by hand and
nobody could reset a password alone. Verifying an address, a second factor or
"sign in with Google" would each have been more of the same to build and look
after.

What works is the other half. A session is an opaque token stored as a hash,
checked on every request, and gone as soon as it is deleted. Disabling an
account signs it out at once. The website, the authorization rules and the
isochrone jobs all hang off `users.id`.

## Decision

WorkOS AuthKit's hosted pages establish who someone is. The API then starts the
same session it always has.

- The website asks the API for an authorization URL, and hands the code that
  comes back to the API with its PKCE verifier. The API, which holds the secret
  key, exchanges it, finds the account and answers a token of its own. No WorkOS
  token is stored or reaches the browser.
- `users.workos_user_id` ties an account to a WorkOS user. A person is known by
  that id first. Only an account with no link yet is matched by address, only
  when WorkOS has verified the address, and once matched it is linked.
- Signing in never creates an account. Someone with no enabled account here gets
  one answer, `no_account`, whatever the reason. Sign-up is switched off in the
  WorkOS dashboard as well, but this does not rest on that setting.
- Signing in answers the WorkOS logout URL with the token, and the website keeps
  the two together. Only the browser can end its own WorkOS session, so it must
  not have to ask us how at the moment it signs out, when our session may have
  expired or this API may be down.
- `sessions.workos_session_id` remembers which WorkOS session ours came from.
  Signing out everywhere revokes every one but the caller's, which their browser
  is about to end.

## Consequences

- **The two sessions end separately.** Resetting a password at WorkOS, or
  deleting the user there, does not end a session here: it lasts until it is
  signed out, revoked or `SESSION_TTL_HOURS` old. To cut someone off now,
  disable their account here.
- **Signing in again may ask for nothing.** While a WorkOS session lives in the
  browser, AuthKit passes straight through. That is why signing out sends the
  browser on to WorkOS's logout URL, whether or not we managed to revoke our own
  session, and why a `no_account` refusal carries one: otherwise trying again
  would be the same person for ever. A session that simply expires here leaves
  WorkOS's alone.
- **WorkOS being down stops new sign-ins and invites**, with a 502
  `identity_provider_unavailable`. People already signed in notice nothing,
  because no other request asks WorkOS anything. Signing out everywhere is the
  exception: it fails rather than leave WorkOS sessions behind it.
- **Changing address at WorkOS does not change `users.email`.** The link is by
  id, so sign-in keeps working, and the address shown here goes stale.
- The password endpoints stay until the website that uses them is gone, so for
  that time an account can still be reached with its old password.

## Considered and rejected

- **AuthKit access tokens as the API's bearer**, checked against WorkOS's JWKS on
  every request. A signed token stays good until it expires, so disabling an
  account or revoking a session would need a second check against the database on
  each request, which is the lookup we have now. The browser would have to hold
  and rotate a refresh token. Every client, test and script would change at the
  same moment as sign-in, and WorkOS's token format would become part of this
  API's contract. In return it would save one indexed query.
- **WorkOS's API behind our own forms.** That keeps passwords passing through
  this API, and leaves us to build every step AuthKit's pages already have.
- **Creating an account at first sign-in.** Accounts are by invitation. One
  dashboard toggle would then decide who may use the site.
