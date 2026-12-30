package workos_test

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos/fakeworkos"
)

const (
	callback = "https://site.example/auth/callback"
	verifier = "a-code-verifier-long-enough-to-be-one-0123456789"
)

var challenge = func() string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}()

func startFake(t *testing.T) (*fakeworkos.Server, workos.Config) {
	t.Helper()
	fake := fakeworkos.New(fakeworkos.Config{
		APIKey: "sk_test", ClientID: "client_test", RedirectURIs: []string{callback}, SignOutURI: "https://site.example/",
	})
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)
	return fake, workos.Config{APIKey: "sk_test", ClientID: "client_test", BaseURL: srv.URL}
}

func respondWith(t *testing.T, status int, body string) (*workos.Client, *atomic.Int32) {
	t.Helper()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("X-Request-Id", "req_123")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return workos.New(workos.Config{APIKey: "sk_test", ClientID: "client_test", BaseURL: srv.URL}), &calls
}

func signIn(t *testing.T, c *workos.Client, b *fakeworkos.Browser, email string) (code string) {
	t.Helper()
	back, err := b.SignIn(c.AuthorizationURL(workos.AuthorizationRequest{
		RedirectURI: callback, State: "the state & more", CodeChallenge: challenge,
	}), email)
	if err != nil {
		t.Fatalf("sign in at WorkOS: %v", err)
	}
	if got := back.Scheme + "://" + back.Host + back.Path; got != callback {
		t.Fatalf("WorkOS sent the browser to %s", back)
	}
	if got := back.Query().Get("state"); got != "the state & more" {
		t.Fatalf("state came back as %q", got)
	}
	return back.Query().Get("code")
}

func TestAuthenticateTurnsACodeIntoAnIdentityOnce(t *testing.T) {
	fake, cfg := startFake(t)
	user := fake.AddUser(fakeworkos.User{Email: "rider@example.com", EmailVerified: true})
	c := workos.New(cfg)
	code := signIn(t, c, fakeworkos.NewBrowser(), "rider@example.com")

	got, err := c.Authenticate(context.Background(), code, verifier)
	if err != nil {
		t.Fatalf("Authenticate: %v", err)
	}
	want := workos.Identity{
		UserID: user.ID, Email: "rider@example.com", EmailVerified: true, SessionID: fake.LiveSessions(user.ID)[0],
	}
	if got != want {
		t.Errorf("identity = %+v, want %+v", got, want)
	}

	if _, err := c.Authenticate(context.Background(), code, verifier); !errors.Is(err, workos.ErrCodeRefused) {
		t.Errorf("replayed code: %v, want ErrCodeRefused", err)
	}
}

func TestAuthenticateRefusesACodeWhoseVerifierIsWrong(t *testing.T) {
	fake, cfg := startFake(t)
	fake.AddUser(fakeworkos.User{Email: "rider@example.com", EmailVerified: true})
	c := workos.New(cfg)
	code := signIn(t, c, fakeworkos.NewBrowser(), "rider@example.com")

	if _, err := c.Authenticate(context.Background(), code, "someone-else's-verifier"); !errors.Is(err, workos.ErrCodeRefused) {
		t.Errorf("wrong verifier: %v, want ErrCodeRefused", err)
	}
}

// A misconfigured deployment must not read as every visitor's code being bad.
func TestABadAPIKeyIsAnOutageNotARefusedCode(t *testing.T) {
	fake, cfg := startFake(t)
	fake.AddUser(fakeworkos.User{Email: "rider@example.com", EmailVerified: true})
	code := signIn(t, workos.New(cfg), fakeworkos.NewBrowser(), "rider@example.com")

	cfg.APIKey = "sk_rotated"
	_, err := workos.New(cfg).Authenticate(context.Background(), code, verifier)
	if err == nil || errors.Is(err, workos.ErrCodeRefused) {
		t.Errorf("err = %v, want one that is not ErrCodeRefused", err)
	}
}

func TestAnAccessTokenWithNoSessionIsAnError(t *testing.T) {
	encode := base64.RawURLEncoding.EncodeToString
	for name, token := range map[string]string{
		"no sid":    encode([]byte(`{}`)) + "." + encode([]byte(`{"sub":"user_1"}`)) + ".sig",
		"not a JWT": "opaque",
	} {
		t.Run(name, func(t *testing.T) {
			c, _ := respondWith(t, http.StatusOK,
				`{"user":{"id":"user_1","email":"a@example.com","email_verified":true},"access_token":"`+token+`"}`)
			_, err := c.Authenticate(context.Background(), "code", verifier)
			if err == nil || errors.Is(err, workos.ErrCodeRefused) {
				t.Errorf("err = %v, want one that is not ErrCodeRefused", err)
			}
		})
	}
}

func TestErrorsNeverCarryWhatWorkOSSent(t *testing.T) {
	c, calls := respondWith(t, http.StatusForbidden,
		`{"code":"mfa_challenge","message":"for secret@example.com","pending_authentication_token":"pat_secret"}`)
	_, err := c.Authenticate(context.Background(), "code_secret", verifier)
	if err == nil {
		t.Fatal("no error")
	}
	for _, want := range []string{"403", "mfa_challenge", "req_123"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not say %q", err, want)
		}
	}
	if strings.Contains(err.Error(), "secret") {
		t.Errorf("error %q repeats what WorkOS sent", err)
	}
	if calls.Load() != 1 {
		t.Errorf("made %d calls, want 1", calls.Load())
	}

	unreachable := workos.New(workos.Config{APIKey: "sk", ClientID: "client", BaseURL: "http://127.0.0.1:1"})
	if _, err := unreachable.Invite(context.Background(), "secret@example.com"); err == nil || strings.Contains(err.Error(), "secret") {
		t.Errorf("unreachable: error = %v, want one without the address", err)
	}
}

func TestAuthenticateIsNeverRetried(t *testing.T) {
	c, calls := respondWith(t, http.StatusServiceUnavailable, `{}`)
	if _, err := c.Authenticate(context.Background(), "code", verifier); err == nil {
		t.Fatal("no error")
	}
	if calls.Load() != 1 {
		t.Errorf("a single-use code was sent %d times", calls.Load())
	}
}

func TestInvitingAgainResendsUntilTheInvitationLapses(t *testing.T) {
	fake, cfg := startFake(t)
	c := workos.New(cfg)
	invite := func() workos.Invitation {
		t.Helper()
		invitation, err := c.Invite(context.Background(), "new+rider@example.com")
		if err != nil {
			t.Fatalf("Invite: %v", err)
		}
		return invitation
	}

	first := invite()
	if left := time.Until(first.ExpiresAt); left < 6*24*time.Hour || left > 7*24*time.Hour {
		t.Errorf("the invitation lasts %v, want 7 days", left)
	}
	if again := invite(); again != first {
		t.Errorf("second invitation = %+v, want the pending one %+v", again, first)
	}
	if got := fake.InvitationSends("new+rider@example.com"); !slices.Equal(got, []int{2}) {
		t.Errorf("emails per invitation = %v, want one invitation sent twice", got)
	}

	fake.ExpireInvitations("new+rider@example.com")
	if renewed := invite(); renewed.URL == first.URL {
		t.Error("a lapsed invitation was reissued with its old link")
	}
}

func TestRevokeUserSessionsSparesOnlyTheNamedOne(t *testing.T) {
	fake, cfg := startFake(t)
	user := fake.AddUser(fakeworkos.User{Email: "rider@example.com", EmailVerified: true})
	other := fake.AddUser(fakeworkos.User{Email: "other@example.com", EmailVerified: true})
	c := workos.New(cfg)
	signIn(t, c, fakeworkos.NewBrowser(), "other@example.com")
	// More than one page of them.
	for range 105 {
		signIn(t, c, fakeworkos.NewBrowser(), "rider@example.com")
	}
	keep := fake.LiveSessions(user.ID)[50]

	if err := c.RevokeUserSessions(context.Background(), user.ID, keep); err != nil {
		t.Fatalf("RevokeUserSessions: %v", err)
	}
	if got := fake.LiveSessions(user.ID); !slices.Equal(got, []string{keep}) {
		t.Errorf("%d sessions live, want only %s", len(got), keep)
	}
	if got := fake.LiveSessions(other.ID); len(got) != 1 {
		t.Errorf("someone else has %d live sessions, want 1", len(got))
	}

	if err := c.RevokeUserSessions(context.Background(), "user_deleted_in_the_dashboard", ""); err != nil {
		t.Errorf("a user WorkOS no longer has: %v, want nothing to revoke", err)
	}
}
