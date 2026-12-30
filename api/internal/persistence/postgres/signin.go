package postgres

import (
	"context"
	"errors"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// SignInWithWorkOS starts a session for the account that is who's, and answers
// false when none is. It never creates one: accounts are by invitation, and
// that must not rest on sign-up being switched off in the WorkOS dashboard.
//
// s.UserID is ignored; it is only known once the account is found.
func (r *Repo) SignInWithWorkOS(ctx context.Context, who workos.Identity, s account.Session) (account.User, bool, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return account.User{}, false, wrap("SignInWithWorkOS begin", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op

	u, found, err := accountFor(ctx, tx, who)
	if err != nil || !found {
		return account.User{}, false, err
	}
	// A set-password link sent before WorkOS would open the account to whoever
	// still holds it, and sign its owner out.
	if _, err := tx.Exec(ctx,
		`DELETE FROM account_tokens WHERE user_id = $1 AND used_at IS NULL`, u.ID); err != nil {
		return account.User{}, false, wrap("SignInWithWorkOS old links", err)
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO sessions (token_hash, user_id, expires_at, workos_session_id) VALUES ($1, $2, $3, $4)`,
		s.TokenHash, u.ID, s.ExpiresAt, who.SessionID); err != nil {
		return account.User{}, false, wrap("SignInWithWorkOS session", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return account.User{}, false, wrap("SignInWithWorkOS commit", err)
	}
	return u, true, nil
}

func accountFor(ctx context.Context, tx pgx.Tx, who workos.Identity) (account.User, bool, error) {
	// Locked, so disabling the account waits for this session to exist and
	// then deletes it with the rest.
	linked, found, err := scanUser(tx.QueryRow(ctx,
		`SELECT `+userColumns+` FROM users WHERE workos_user_id = $1 FOR UPDATE`, who.UserID))
	if err != nil {
		return account.User{}, false, err
	}
	if found {
		// A disabled account ends the search. Going on to match by email could
		// hand its owner another one.
		return linked, linked.DisabledAt == nil, nil
	}
	if !who.EmailVerified {
		return account.User{}, false, nil
	}
	// "OR workos_user_id = $1" is for two first sign-ins at once: the second
	// waits here for the first's link and finds the account already theirs.
	return scanUser(tx.QueryRow(ctx,
		`UPDATE users SET workos_user_id = $1, updated_at = now()
		 WHERE email = $2 AND (workos_user_id IS NULL OR workos_user_id = $1) AND disabled_at IS NULL
		 RETURNING `+userColumns, who.UserID, who.Email))
}

// GetWorkOSLink starts from the user, so a session that has just gone leaves
// SessionID empty rather than hiding that the account has WorkOS sessions.
func (r *Repo) GetWorkOSLink(ctx context.Context, userID, tokenHash string) (account.WorkOSLink, error) {
	var l account.WorkOSLink
	err := r.pool.QueryRow(ctx,
		`SELECT COALESCE(u.workos_user_id, ''), COALESCE(s.workos_session_id, '')
		 FROM users u LEFT JOIN sessions s ON s.user_id = u.id AND s.token_hash = $2
		 WHERE u.id = $1`, userID, tokenHash).Scan(&l.UserID, &l.SessionID)
	return l, wrap("GetWorkOSLink", err)
}

// SaveInvitee creates the account, or updates it while nobody has a way to
// sign in to it yet, and answers false for any other account with that email.
// One statement, so an invitation cannot rename or promote an account that is
// claimed as it runs. It ends any set-password link sent before WorkOS, which
// would otherwise open the account with whatever is_admin this gives it.
func (r *Repo) SaveInvitee(ctx context.Context, u account.User) (account.User, bool, error) {
	// password_hash '' is "no password yet": login rejects it outright (00002).
	return scanUser(r.pool.QueryRow(ctx,
		`WITH saved AS (
		   INSERT INTO users (id, email, name, is_admin, password_hash) VALUES ($1, $2, $3, $4, '')
		   ON CONFLICT (email) DO UPDATE
		     SET name = EXCLUDED.name, is_admin = EXCLUDED.is_admin, updated_at = now()
		     WHERE users.workos_user_id IS NULL AND users.password_hash = '' AND users.disabled_at IS NULL
		   RETURNING `+userColumns+`
		 ), old_links AS (
		   DELETE FROM account_tokens WHERE used_at IS NULL AND user_id IN (SELECT id FROM saved)
		 )
		 SELECT `+userColumns+` FROM saved`, u.ID, u.Email, u.Name, u.IsAdmin))
}

func (r *Repo) ListUnlinkedUsers(ctx context.Context) ([]account.Unlinked, error) {
	rows, err := r.pool.Query(ctx,
		`SELECT id, email, name, password_hash FROM users WHERE workos_user_id IS NULL ORDER BY created_at, id`)
	if err != nil {
		return nil, wrap("ListUnlinkedUsers", err)
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[account.Unlinked])
	return out, wrap("ListUnlinkedUsers rows", err)
}

// LinkWorkOSUser answers false, changing nothing, for an account that already
// has a link, which its owner may have made by signing in a moment ago, and for
// a WorkOS user that another account already has.
func (r *Repo) LinkWorkOSUser(ctx context.Context, userID, workosUserID string) (bool, error) {
	tag, err := r.pool.Exec(ctx,
		`UPDATE users SET workos_user_id = $2, updated_at = now() WHERE id = $1 AND workos_user_id IS NULL`,
		userID, workosUserID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.ConstraintName == "users_workos_user_id_idx" {
		return false, nil
	}
	return tag.RowsAffected() == 1, wrap("LinkWorkOSUser", err)
}
