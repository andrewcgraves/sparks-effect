package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/auth"
	"github.com/andrewcgraves/sparks-effect-api/internal/config"
	"github.com/andrewcgraves/sparks-effect-api/internal/persistence/postgres"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos/fakeworkos"
	"github.com/jackc/pgx/v5"
)

const (
	siteCallback = "https://site.example/auth/callback"
	siteHome     = "https://site.example/"
	codeVerifier = "a-code-verifier-long-enough-to-be-one-0123456789"
)

type signInServer struct {
	http.Handler
	repo        *postgres.Repo
	databaseURL string
	fake        *fakeworkos.Server
	// down makes every WorkOS API call fail with what a real outage might
	// carry. The hosted pages stay up.
	down atomic.Bool
}

const outageBody = `{"code":"mfa_challenge","message":"about secret@example.com","pending_authentication_token":"secret"}`

func newSignInServer(t *testing.T) *signInServer {
	t.Helper()
	s := &signInServer{fake: fakeworkos.New(fakeworkos.Config{
		APIKey: "sk_test", ClientID: "client_test", RedirectURIs: []string{siteCallback}, SignOutURI: siteHome,
	})}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.down.Load() && (r.Header.Get("Authorization") != "" || r.URL.Path == "/user_management/authenticate") {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(outageBody))
			return
		}
		s.fake.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	s.Handler, s.repo = integrationServerWith(t, func(cfg *config.Config) {
		cfg.WorkOS = workos.Config{APIKey: "sk_test", ClientID: "client_test", BaseURL: srv.URL}
		s.databaseURL = cfg.DatabaseURL
	})
	return s
}

func decodeBody[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body, err)
	}
	return v
}

// codeFor goes through the hosted page as the website sends people there.
func (s *signInServer) codeFor(t *testing.T, b *fakeworkos.Browser, email string) string {
	t.Helper()
	sum := sha256.Sum256([]byte(codeVerifier))
	body, _ := json.Marshal(map[string]string{
		"redirect_uri": siteCallback, "state": "the-state",
		"code_challenge": base64.RawURLEncoding.EncodeToString(sum[:]),
	})
	rec := request(t, s, http.MethodPost, "/api/auth/sign-in", "", string(body))
	if rec.Code != http.StatusOK {
		t.Fatalf("start sign-in: status %d, body %s", rec.Code, rec.Body)
	}
	back, err := b.SignIn(decodeBody[struct{ URL string }](t, rec).URL, email)
	if err != nil {
		t.Fatalf("WorkOS sign-in: %v", err)
	}
	if back.Query().Get("state") != "the-state" {
		t.Fatalf("WorkOS sent the browser to %s, without its state", back)
	}
	return back.Query().Get("code")
}

func (s *signInServer) complete(t *testing.T, code, verifier string) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"code": code, "code_verifier": verifier})
	return request(t, s, http.MethodPost, "/api/auth/sign-in/complete", "", string(body))
}

type signedIn struct {
	Token     string       `json:"token"`
	User      account.User `json:"user"`
	LogoutURL string       `json:"logout_url"`
}

func (s *signInServer) signIn(t *testing.T, b *fakeworkos.Browser, email string) signedIn {
	t.Helper()
	rec := s.complete(t, s.codeFor(t, b, email), codeVerifier)
	if rec.Code != http.StatusOK {
		t.Fatalf("sign in as %s: status %d, body %s", email, rec.Code, rec.Body)
	}
	return decodeBody[signedIn](t, rec)
}

func (s *signInServer) signInAs(t *testing.T, email string) signedIn {
	t.Helper()
	return s.signIn(t, fakeworkos.NewBrowser(), email)
}

func wantCode(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if got := decodeBody[struct{ Code string }](t, rec).Code; rec.Code != status || got != code {
		t.Errorf("status %d code %q, want %d %q; body %s", rec.Code, got, status, code, rec.Body)
	}
}

// member is an account from before WorkOS, and the person at WorkOS who owns
// its address.
func (s *signInServer) member(t *testing.T, email string) (accountID string, who fakeworkos.User) {
	t.Helper()
	return provisionAdmin(t, s.repo, email, "admin-password"),
		s.fake.AddUser(fakeworkos.User{Email: email, EmailVerified: true})
}

func (s *signInServer) invite(t *testing.T, adminToken, body string) *httptest.ResponseRecorder {
	t.Helper()
	return request(t, s, http.MethodPost, "/api/admin/invites", adminToken, body)
}

func (s *signInServer) wantSignedOut(t *testing.T, path, token string) {
	t.Helper()
	if rec := request(t, s, http.MethodPost, path, token); rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Errorf("%s: status %d, body %q; want 204 with none", path, rec.Code, rec.Body)
	}
	if rec := request(t, s, http.MethodGet, "/api/auth/me", token); rec.Code != http.StatusUnauthorized {
		t.Errorf("session after %s: status %d, want 401", path, rec.Code)
	}
}

func TestIntegration_SigningInThroughWorkOSAndOut(t *testing.T) {
	s := newSignInServer(t)
	id, who := s.member(t, "admin@example.com")
	browser := fakeworkos.NewBrowser()

	in := s.signIn(t, browser, "Admin@Example.com")
	if in.User.ID != id || !in.User.IsAdmin {
		t.Errorf("signed in as %+v, want the existing admin %s", in.User, id)
	}
	if rec := request(t, s, http.MethodGet, "/api/admin/users", in.Token); rec.Code != http.StatusOK {
		t.Errorf("admin route with the new session: status %d", rec.Code)
	}

	s.wantSignedOut(t, "/api/auth/logout", in.Token)
	if home, err := browser.Visit(in.LogoutURL); err != nil || home.String() != siteHome {
		t.Errorf("the logout URL leads to %v (%v), want %s", home, err, siteHome)
	}
	if live := s.fake.LiveSessions(who.ID); len(live) != 0 {
		t.Errorf("%d WorkOS sessions outlived the logout URL", len(live))
	}
}

func TestIntegration_ACodeIsRefusedWithoutItsVerifierOrASecondTime(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")

	code := s.codeFor(t, fakeworkos.NewBrowser(), "admin@example.com")
	wantCode(t, s.complete(t, code, "some-other-verifier"), http.StatusBadRequest, "sign_in_failed")

	code = s.codeFor(t, fakeworkos.NewBrowser(), "admin@example.com")
	if rec := s.complete(t, code, codeVerifier); rec.Code != http.StatusOK {
		t.Fatalf("first use: status %d, body %s", rec.Code, rec.Body)
	}
	wantCode(t, s.complete(t, code, codeVerifier), http.StatusBadRequest, "sign_in_failed")
}

func TestIntegration_SignInRequestsMissingAFieldAreRefused(t *testing.T) {
	s := newSignInServer(t)
	for path, bodies := range map[string][]string{
		"/api/auth/sign-in": {
			`{"state":"s","code_challenge":"c"}`, `{"redirect_uri":"r","code_challenge":"c"}`, `{"redirect_uri":"r","state":"s"}`,
		},
		"/api/auth/sign-in/complete": {`{"code":"c"}`, `{"code_verifier":"v"}`},
	} {
		for _, body := range bodies {
			if rec := request(t, s, http.MethodPost, path, "", body); rec.Code != http.StatusBadRequest {
				t.Errorf("%s %s: status %d, want 400", path, body, rec.Code)
			}
		}
	}
}

func TestIntegration_SomeoneWithoutAnEnabledAccountIsRefusedAndGetsNone(t *testing.T) {
	s := newSignInServer(t)
	s.fake.AddUser(fakeworkos.User{Email: "stranger@example.com", EmailVerified: true})

	provisionAdmin(t, s.repo, "unproven@example.com", "admin-password")
	s.fake.AddUser(fakeworkos.User{Email: "unproven@example.com"})

	disabled, _ := s.member(t, "disabled@example.com")
	if err := s.repo.SetUserDisabled(context.Background(), disabled, true); err != nil {
		t.Fatalf("SetUserDisabled: %v", err)
	}

	type refusal struct {
		Error  string `json:"error"`
		Detail struct {
			LogoutURL string `json:"logout_url"`
		} `json:"detail"`
	}
	var reasons []string
	for _, email := range []string{"stranger@example.com", "unproven@example.com", "disabled@example.com"} {
		browser := fakeworkos.NewBrowser()
		rec := s.complete(t, s.codeFor(t, browser, email), codeVerifier)
		wantCode(t, rec, http.StatusForbidden, "no_account")
		refused := decodeBody[refusal](t, rec)
		reasons = append(reasons, refused.Error)

		if _, err := browser.Visit(refused.Detail.LogoutURL); err != nil {
			t.Fatalf("visit logout URL: %v", err)
		}
		who, _ := s.fake.UserByEmail(email)
		if live := s.fake.LiveSessions(who.ID); len(live) != 0 {
			t.Errorf("%s has %d WorkOS sessions left after visiting the logout URL", email, len(live))
		}
	}
	if len(slices.Compact(reasons)) != 1 {
		t.Errorf("the refusals tell accounts apart: %q", reasons)
	}
	if _, exists, err := s.repo.GetUserByEmail(context.Background(), "stranger@example.com"); err != nil || exists {
		t.Errorf("stranger has an account: %v, %v", exists, err)
	}
}

func TestIntegration_ALinkedPersonIsKnownByIDNotAddress(t *testing.T) {
	s := newSignInServer(t)
	id, who := s.member(t, "old@example.com")
	s.signInAs(t, "old@example.com")

	s.fake.ChangeEmail(who.ID, "new@example.com")
	if in := s.signInAs(t, "new@example.com"); in.User.ID != id {
		t.Errorf("after changing address signed in to %s, want %s", in.User.ID, id)
	}

	// Disabling the linked account must not let them claim another by address.
	other := provisionAdmin(t, s.repo, "new@example.com", "admin-password")
	if err := s.repo.SetUserDisabled(context.Background(), id, true); err != nil {
		t.Fatalf("SetUserDisabled: %v", err)
	}
	rec := s.complete(t, s.codeFor(t, fakeworkos.NewBrowser(), "new@example.com"), codeVerifier)
	wantCode(t, rec, http.StatusForbidden, "no_account")
	if link, err := s.repo.GetWorkOSLink(context.Background(), other, ""); err != nil || link.UserID != "" {
		t.Errorf("the other account was linked: %+v, %v", link, err)
	}
}

func TestIntegration_AnAddressAlreadyLinkedIsNotClaimedAgain(t *testing.T) {
	s := newSignInServer(t)
	_, first := s.member(t, "shared@example.com")
	s.signInAs(t, "shared@example.com")

	// Someone else now has the address at WorkOS.
	s.fake.ChangeEmail(first.ID, "moved@example.com")
	s.fake.AddUser(fakeworkos.User{Email: "shared@example.com", EmailVerified: true})
	rec := s.complete(t, s.codeFor(t, fakeworkos.NewBrowser(), "shared@example.com"), codeVerifier)
	wantCode(t, rec, http.StatusForbidden, "no_account")
}

func TestIntegration_AnInviteIsAcceptedReissuedAndThenRefused(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")
	admin := s.signInAs(t, "admin@example.com").Token

	type invited struct {
		User      account.User `json:"user"`
		URL       string       `json:"url"`
		ExpiresAt time.Time    `json:"expires_at"`
	}
	rec := s.invite(t, admin, `{"email":" New@Example.com ","name":"New"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("invite: status %d, body %s", rec.Code, rec.Body)
	}
	first := decodeBody[invited](t, rec)
	if first.User.Email != "new@example.com" || first.User.IsAdmin || !first.ExpiresAt.After(time.Now()) {
		t.Errorf("invited %+v until %s", first.User, first.ExpiresAt)
	}

	s.fake.ExpireInvitations("new@example.com")
	rec = s.invite(t, admin, `{"email":"new@example.com","name":"New Person","is_admin":true}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("invite again: status %d, body %s", rec.Code, rec.Body)
	}
	again := decodeBody[invited](t, rec)
	if again.User.ID != first.User.ID || again.User.Name != "New Person" || !again.User.IsAdmin {
		t.Errorf("reissued to %+v, want %s updated", again.User, first.User.ID)
	}
	if again.URL == first.URL {
		t.Error("an expired invitation was reissued with its old link")
	}

	browser := fakeworkos.NewBrowser()
	landed, err := browser.AcceptInvitation(again.URL)
	if err != nil {
		t.Fatalf("accept invitation: %v", err)
	}
	if landed.Query().Has("state") {
		t.Errorf("an accepted invitation came back with a state: %s", landed)
	}
	if in := s.signIn(t, browser, ""); in.User.ID != first.User.ID {
		t.Errorf("signed in to %s, want the invited account %s", in.User.ID, first.User.ID)
	}

	if rec := s.invite(t, admin, `{"email":"new@example.com"}`); rec.Code != http.StatusConflict {
		t.Errorf("inviting an account in use: status %d, want 409", rec.Code)
	}
}

func TestIntegration_AnInviteToSomethingThatIsNotAnAddressSavesNothing(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")
	admin := s.signInAs(t, "admin@example.com").Token

	for _, email := range []string{"", "nobody", "a@example.com, b@example.com", "Ann <ann@example.com>", "<ann@example.com>", "ann@"} {
		body, _ := json.Marshal(map[string]string{"email": email})
		if rec := s.invite(t, admin, string(body)); rec.Code != http.StatusBadRequest {
			t.Errorf("%q: status %d, want 400; body %s", email, rec.Code, rec.Body)
		}
	}
	if users, err := s.repo.ListUsers(context.Background()); err != nil || len(users) != 1 {
		t.Errorf("accounts = %+v, %v; want only the admin", users, err)
	}
}

func TestIntegration_AnInviteLeavesAccountsThatCanSignInAlone(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")
	admin := s.signInAs(t, "admin@example.com").Token
	provisionMember(t, s, admin, "password@example.com", "member-password")

	if rec := s.invite(t, admin, `{"email":"disabled@example.com"}`); rec.Code != http.StatusCreated {
		t.Fatalf("invite: status %d, body %s", rec.Code, rec.Body)
	}
	disabled, _, err := s.repo.GetUserByEmail(context.Background(), "disabled@example.com")
	if err != nil {
		t.Fatalf("GetUserByEmail: %v", err)
	}
	if err := s.repo.SetUserDisabled(context.Background(), disabled.ID, true); err != nil {
		t.Fatalf("SetUserDisabled: %v", err)
	}

	for _, email := range []string{"password@example.com", "disabled@example.com"} {
		rec := s.invite(t, admin, `{"email":"`+email+`","name":"Renamed","is_admin":true}`)
		if rec.Code != http.StatusConflict {
			t.Errorf("%s: status %d, want 409", email, rec.Code)
		}
		if u, _, err := s.repo.GetUserByEmail(context.Background(), email); err != nil || u.Name == "Renamed" || u.IsAdmin {
			t.Errorf("%s was changed by a refused invite: %+v, %v", email, u, err)
		}
	}
	if sends := s.fake.InvitationSends("password@example.com"); len(sends) != 0 {
		t.Error("a refused invite was emailed")
	}
}

// oldInvite is a set-password link the API before WorkOS sent for the account.
// Nothing issues one now, so it is written as that API wrote it.
func (s *signInServer) oldInvite(t *testing.T, email string) string {
	t.Helper()
	ctx := context.Background()
	token, hash, err := auth.NewToken()
	if err != nil {
		t.Fatalf("NewToken: %v", err)
	}
	conn, err := pgx.Connect(ctx, s.databaseURL)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer func() { _ = conn.Close(ctx) }()
	tag, err := conn.Exec(ctx,
		`INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at)
		 SELECT $1, id, 'invite', now() + interval '7 days' FROM users WHERE email = $2`, hash, email)
	if err != nil || tag.RowsAffected() != 1 {
		t.Fatalf("old invite for %s: %d rows, %v", email, tag.RowsAffected(), err)
	}
	if rec := request(t, s, http.MethodGet, "/api/auth/tokens/"+token, ""); rec.Code != http.StatusOK {
		t.Fatalf("the old link does not work to begin with: status %d", rec.Code)
	}
	return token
}

func (s *signInServer) wantDeadLink(t *testing.T, token string) {
	t.Helper()
	if rec := request(t, s, http.MethodGet, "/api/auth/tokens/"+token, ""); rec.Code != http.StatusNotFound {
		t.Errorf("reading the old link: status %d, want 404", rec.Code)
	}
	if _, status := redeem(t, s, token, "chosen-by-the-link-holder"); status != http.StatusNotFound {
		t.Errorf("redeeming the old link: status %d, want 404", status)
	}
}

func TestIntegration_InvitingAgainKillsALinkFromBeforeWorkOS(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")
	admin := s.signInAs(t, "admin@example.com").Token
	const invitee, body = "late@example.com", `{"email":"late@example.com","is_admin":true}`
	if rec := s.invite(t, admin, body); rec.Code != http.StatusCreated {
		t.Fatalf("invite: status %d, body %s", rec.Code, rec.Body)
	}
	old := s.oldInvite(t, invitee)

	if rec := s.invite(t, admin, body); rec.Code != http.StatusCreated {
		t.Fatalf("invite again: status %d, body %s", rec.Code, rec.Body)
	}
	s.wantDeadLink(t, old)
}

func TestIntegration_SigningInThroughWorkOSKillsLinksFromBeforeIt(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "owner@example.com")

	// The first sign-in matches the account by address, the second by its link.
	for _, matchedBy := range []string{"address", "link"} {
		t.Run("matched by "+matchedBy, func(t *testing.T) {
			old := s.oldInvite(t, "owner@example.com")
			owner := s.signInAs(t, "owner@example.com")
			s.wantDeadLink(t, old)
			if rec := request(t, s, http.MethodGet, "/api/auth/me", owner.Token); rec.Code != http.StatusOK {
				t.Errorf("the owner's session afterwards: status %d, want 200", rec.Code)
			}
		})
	}
}

func TestIntegration_AWorkOSFailureIsReportedWithoutItsDetailsAndCanBeRetried(t *testing.T) {
	s := newSignInServer(t)
	s.member(t, "admin@example.com")
	admin := s.signInAs(t, "admin@example.com").Token

	var logs bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(before) })

	code := s.codeFor(t, fakeworkos.NewBrowser(), "admin@example.com")
	s.down.Store(true)
	const unavailable = "identity_provider_unavailable"
	answers := []*httptest.ResponseRecorder{
		s.complete(t, code, codeVerifier),
		s.invite(t, admin, `{"email":"secret@example.com"}`),
		request(t, s, http.MethodPost, "/api/auth/sessions/revoke-all", admin),
	}
	for _, rec := range answers {
		wantCode(t, rec, http.StatusBadGateway, unavailable)
		if strings.Contains(rec.Body.String(), "secret") {
			t.Errorf("the answer repeats what WorkOS sent: %s", rec.Body)
		}
	}
	if !strings.Contains(logs.String(), "status 403") || strings.Contains(logs.String(), "secret") {
		t.Errorf("logs should give the status and nothing WorkOS sent:\n%s", &logs)
	}
	if rec := request(t, s, http.MethodGet, "/api/auth/me", admin); rec.Code != http.StatusOK {
		t.Errorf("a failed revoke-all ended the caller's session: status %d", rec.Code)
	}

	s.down.Store(false)
	if rec := s.invite(t, admin, `{"email":"secret@example.com"}`); rec.Code != http.StatusCreated {
		t.Errorf("invite after the outage: status %d, body %s", rec.Code, rec.Body)
	}
	s.wantSignedOut(t, "/api/auth/sessions/revoke-all", admin)
}

func TestIntegration_RevokeAllEndsWorkOSSessionsButLeavesTheCallersToTheBrowser(t *testing.T) {
	s := newSignInServer(t)
	_, who := s.member(t, "admin@example.com")
	browser := fakeworkos.NewBrowser()
	caller := s.signIn(t, browser, "admin@example.com")
	callers := s.fake.LiveSessions(who.ID)
	elsewhere := s.signInAs(t, "admin@example.com").Token

	s.wantSignedOut(t, "/api/auth/sessions/revoke-all", caller.Token)
	if rec := request(t, s, http.MethodGet, "/api/auth/me", elsewhere); rec.Code != http.StatusUnauthorized {
		t.Errorf("the session elsewhere after revoke-all: status %d, want 401", rec.Code)
	}
	if live := s.fake.LiveSessions(who.ID); !slices.Equal(live, callers) {
		t.Errorf("live WorkOS sessions = %v, want only the caller's %v", live, callers)
	}
	if _, err := browser.Visit(caller.LogoutURL); err != nil {
		t.Fatalf("visit logout URL: %v", err)
	}
	if live := s.fake.LiveSessions(who.ID); len(live) != 0 {
		t.Errorf("%d WorkOS sessions outlived the logout URL", len(live))
	}
}

func TestIntegration_APasswordSessionHasNoLogoutURL(t *testing.T) {
	s := newSignInServer(t)
	_, who := s.member(t, "admin@example.com")
	s.signInAs(t, "admin@example.com")

	fromPassword := func(path, body string) string {
		t.Helper()
		rec := request(t, s, http.MethodPost, path, "", body)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"logout_url":null`) {
			t.Fatalf("%s on a linked account: status %d, body %s; want 200 with a null logout_url", path, rec.Code, rec.Body)
		}
		return decodeBody[signedIn](t, rec).Token
	}
	s.wantSignedOut(t, "/api/auth/logout",
		fromPassword("/api/auth/tokens/"+s.oldInvite(t, "admin@example.com"), `{"password":"admin-password-2"}`))
	s.wantSignedOut(t, "/api/auth/sessions/revoke-all",
		fromPassword("/api/auth/login", `{"email":"admin@example.com","password":"admin-password-2"}`))
	if live := s.fake.LiveSessions(who.ID); len(live) != 0 {
		t.Errorf("revoke-all from a password session left %d WorkOS sessions", len(live))
	}
}

func TestWorkOSRoutesSayWhatIsMissing(t *testing.T) {
	h := newTestServer(t, newStubDeps())
	for path, token := range map[string]string{
		"/api/auth/sign-in": "", "/api/auth/sign-in/complete": "", "/api/admin/invites": adminToken,
	} {
		rec := request(t, h, http.MethodPost, path, token, `{}`)
		if rec.Code != http.StatusServiceUnavailable ||
			!strings.Contains(rec.Body.String(), "WORKOS_API_KEY") || !strings.Contains(rec.Body.String(), "WORKOS_CLIENT_ID") {
			t.Errorf("%s: status %d, body %s; want 503 naming both variables", path, rec.Code, rec.Body)
		}
	}
}

func TestStartingASignInAsksForAuthKitWithPKCE(t *testing.T) {
	s := newSignInServer(t)
	rec := request(t, s, http.MethodPost, "/api/auth/sign-in", "",
		`{"redirect_uri":"`+siteCallback+`","state":"a b&c","code_challenge":"chal"}`)
	u, err := url.Parse(decodeBody[struct{ URL string }](t, rec).URL)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	for k, want := range map[string]string{
		"provider": "authkit", "code_challenge_method": "S256", "code_challenge": "chal", "state": "a b&c",
		"redirect_uri": siteCallback, "client_id": "client_test", "response_type": "code",
	} {
		if got := u.Query().Get(k); got != want {
			t.Errorf("%s = %q, want %q", k, got, want)
		}
	}
	if strings.Contains(u.String(), "sk_test") {
		t.Error("the API key is in a URL the browser visits")
	}
}
