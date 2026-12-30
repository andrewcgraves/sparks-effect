package postgres_test

import (
	"context"
	"testing"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
	"github.com/jackc/pgx/v5"
)

// Two tabs finish a person's first sign-in together. The one that links the
// account second must still get in.
func TestAFirstSignInSucceedsWhenAnotherLinksTheAccountMeanwhile(t *testing.T) {
	ctx := context.Background()
	repo, url := freshRepo(t)
	u := account.User{ID: ownerAID, Email: "owner@example.com"}
	mustCreateUser(t, repo, u, "pw")

	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer func() { _ = conn.Close(ctx) }()
	other, err := conn.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := other.Exec(ctx, `UPDATE users SET workos_user_id = 'user_1' WHERE id = $1`, u.ID); err != nil {
		t.Fatalf("link in the other tab: %v", err)
	}

	type result struct {
		user account.User
		ok   bool
		err  error
	}
	done := make(chan result, 1)
	go func() {
		got, ok, err := repo.SignInWithWorkOS(ctx,
			workos.Identity{UserID: "user_1", Email: u.Email, EmailVerified: true, SessionID: "session_1"},
			account.Session{TokenHash: "hash", ExpiresAt: time.Now().Add(time.Hour)})
		done <- result{got, ok, err}
	}()
	for deadline := time.Now().Add(10 * time.Second); queryInt(t, url,
		`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) == 0; {
		if time.Now().After(deadline) {
			t.Fatal("the sign-in never waited for the other tab's link")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := other.Commit(ctx); err != nil {
		t.Fatalf("commit: %v", err)
	}

	if got := <-done; got.err != nil || !got.ok || got.user.ID != u.ID {
		t.Errorf("signed in to %q, ok %v, err %v; want %s", got.user.ID, got.ok, got.err, u.ID)
	}
}
