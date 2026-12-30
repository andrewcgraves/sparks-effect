// Package fakeworkos stands in for WorkOS: its hosted sign-in page and the part
// of its API that internal/workos calls. The Go tests serve it with httptest
// and cmd/fakeworkos serves it for local development and the verify scripts.
//
// It refuses what WorkOS refuses, since a fake that accepts anything proves
// nothing: an unregistered redirect URI, a wrong API key or client id, a code
// used twice, a PKCE verifier that does not match. It skips what a person does
// at WorkOS and this repository never sees: any address it knows signs in
// without a password, and an unverified one is not asked for an emailed code.
// Sign-up is off, as it must be in the real dashboard.
package fakeworkos

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Config struct {
	APIKey   string
	ClientID string
	// The first is the default, where WorkOS sends a browser that did not start
	// from the application.
	RedirectURIs []string
	SignOutURI   string
}

type User struct {
	ID            string
	Email         string
	Name          string
	ExternalID    string
	EmailVerified bool
	PasswordHash  string
}

type session struct{ id, userID string }

type grant struct {
	sessionID string
	challenge string
	expires   time.Time
}

type invitation struct {
	id, email, token, state string
	expires                 time.Time
	sends                   int
}

const (
	codeLifetime  = 5 * time.Minute
	sessionCookie = "fake_authkit_session"

	statePending  = "pending"
	stateAccepted = "accepted"
	stateExpired  = "expired"
)

type Server struct {
	cfg Config
	mux *http.ServeMux

	mu          sync.Mutex
	users       []*User
	sessions    []session
	grants      map[string]grant
	invitations []*invitation
}

func New(cfg Config) *Server {
	s := &Server{cfg: cfg, mux: http.NewServeMux(), grants: map[string]grant{}}

	s.mux.HandleFunc("GET /user_management/authorize", s.authorize)
	s.mux.HandleFunc("POST /authkit/sign-in", s.signIn)
	s.mux.HandleFunc("GET /authkit/invitation", s.showInvitation)
	s.mux.HandleFunc("POST /authkit/invitation", s.acceptInvitation)
	s.mux.HandleFunc("GET /user_management/sessions/logout", s.logout)

	s.mux.HandleFunc("POST /user_management/authenticate", s.authenticate)
	s.mux.HandleFunc("GET /user_management/users", s.withKey(s.listUsers))
	s.mux.HandleFunc("POST /user_management/users", s.withKey(s.createUser))
	s.mux.HandleFunc("GET /user_management/users/{id}/{rest}", s.withKey(s.userPath))
	s.mux.HandleFunc("POST /user_management/sessions/revoke", s.withKey(s.revokeSession))
	s.mux.HandleFunc("GET /user_management/invitations", s.withKey(s.listInvitations))
	s.mux.HandleFunc("POST /user_management/invitations", s.withKey(s.sendInvitation))
	s.mux.HandleFunc("POST /user_management/invitations/{id}/resend", s.withKey(s.resendInvitation))
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	w.Header().Set("X-Request-Id", newID("req"))
	s.mux.ServeHTTP(w, r)
}

// The methods below are the dashboard: what a test or a person sets up and
// looks at by hand.

func (s *Server) AddUser(u User) User {
	s.mu.Lock()
	defer s.mu.Unlock()
	return *s.addUser(u)
}

func (s *Server) UserByEmail(email string) (User, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.userWhere(func(u *User) bool { return u.Email == normalize(email) }); u != nil {
		return *u, true
	}
	return User{}, false
}

func (s *Server) ChangeEmail(userID, email string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.userWhere(func(u *User) bool { return u.ID == userID }); u != nil {
		u.Email = normalize(email)
	}
}

func (s *Server) LiveSessions(userID string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.liveSessions(userID)
}

func (s *Server) InvitationSends(email string) []int {
	s.mu.Lock()
	defer s.mu.Unlock()
	var sends []int
	for _, inv := range s.invitations {
		if inv.email == normalize(email) {
			sends = append(sends, inv.sends)
		}
	}
	return sends
}

func (s *Server) ExpireInvitations(email string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, inv := range s.invitations {
		if inv.email == normalize(email) && inv.state == statePending {
			inv.state = stateExpired
		}
	}
}

// --- The hosted pages ---

var page = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Fake WorkOS</title></head>
<body><main>
<h1>Fake WorkOS</h1>
{{with .Error}}<p role="alert">{{.}}</p>{{end}}
{{if .Action}}<form method="post" action="{{.Action}}">
{{with .Invitee}}<p>Invitation for {{.}}</p>{{else}}<label>Email <input name="email" type="email" autocomplete="email" required autofocus></label>{{end}}
<button type="submit">{{.Button}}</button>
</form>{{end}}
</main></body></html>
`))

type pageData struct{ Error, Action, Invitee, Button string }

func show(w http.ResponseWriter, status int, d pageData) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_ = page.Execute(w, d)
}

// checkAuthorization answers the request itself when it cannot go ahead.
// Without a client and redirect URI WorkOS knows, there is nowhere safe to
// send the browser, so those two are shown here; the rest go back to the app.
func (s *Server) checkAuthorization(w http.ResponseWriter, r *http.Request) bool {
	q := r.URL.Query()
	if q.Get("client_id") != s.cfg.ClientID {
		show(w, http.StatusBadRequest, pageData{Error: "Invalid client ID."})
		return false
	}
	if !slices.Contains(s.cfg.RedirectURIs, q.Get("redirect_uri")) {
		show(w, http.StatusBadRequest, pageData{Error: "This redirect URI is not registered: " + q.Get("redirect_uri")})
		return false
	}
	problem := ""
	switch {
	case q.Get("response_type") != "code":
		problem = "unsupported_response_type"
	case q.Get("provider") != "authkit":
		problem = "invalid_connection_selector"
	case q.Get("code_challenge") != "" && q.Get("code_challenge_method") != "S256":
		problem = "invalid_request"
	}
	if problem != "" {
		redirect(w, r, q.Get("redirect_uri"), url.Values{"error": {problem}}, q.Get("state"))
		return false
	}
	return true
}

func (s *Server) authorize(w http.ResponseWriter, r *http.Request) {
	if !s.checkAuthorization(w, r) {
		return
	}
	// A browser still signed in at WorkOS is sent straight back.
	if c, err := r.Cookie(sessionCookie); err == nil {
		if slices.ContainsFunc(s.sessions, func(live session) bool { return live.id == c.Value }) {
			s.grantAndReturn(w, r, c.Value)
			return
		}
	}
	show(w, http.StatusOK, pageData{Action: "/authkit/sign-in?" + r.URL.RawQuery, Button: "Sign in"})
}

func (s *Server) signIn(w http.ResponseWriter, r *http.Request) {
	if !s.checkAuthorization(w, r) {
		return
	}
	email := normalize(r.PostFormValue("email"))
	u := s.userWhere(func(u *User) bool { return u.Email == email })
	if u == nil {
		show(w, http.StatusOK, pageData{
			Error:  "No account with that email. Sign-up is off.",
			Action: "/authkit/sign-in?" + r.URL.RawQuery, Button: "Sign in",
		})
		return
	}
	s.grantAndReturn(w, r, s.startSession(w, u.ID))
}

func (s *Server) grantAndReturn(w http.ResponseWriter, r *http.Request, sessionID string) {
	q := r.URL.Query()
	redirect(w, r, q.Get("redirect_uri"),
		url.Values{"code": {s.newGrant(sessionID, q.Get("code_challenge"))}}, q.Get("state"))
}

func (s *Server) showInvitation(w http.ResponseWriter, r *http.Request) {
	inv := s.pendingInvitation(r)
	if inv == nil {
		show(w, http.StatusNotFound, pageData{Error: "This invitation is no longer valid."})
		return
	}
	show(w, http.StatusOK, pageData{
		Action: "/authkit/invitation?" + r.URL.RawQuery, Invitee: inv.email, Button: "Accept invitation",
	})
}

// Accepting proves the address, and then sends the browser to the default
// redirect URI with a code but no state: the application did not start this.
func (s *Server) acceptInvitation(w http.ResponseWriter, r *http.Request) {
	inv := s.pendingInvitation(r)
	if inv == nil {
		show(w, http.StatusNotFound, pageData{Error: "This invitation is no longer valid."})
		return
	}
	inv.state = stateAccepted
	u := s.userWhere(func(u *User) bool { return u.Email == inv.email })
	u.EmailVerified = true
	redirect(w, r, s.cfg.RedirectURIs[0], url.Values{"code": {s.newGrant(s.startSession(w, u.ID), "")}}, "")
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	s.endSession(r.URL.Query().Get("session_id"))
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	to := r.URL.Query().Get("return_to")
	if to == "" {
		to = s.cfg.SignOutURI
	}
	if to == "" {
		show(w, http.StatusBadRequest, pageData{Error: "No Sign-out URI is configured."})
		return
	}
	http.Redirect(w, r, to, http.StatusFound)
}

func redirect(w http.ResponseWriter, r *http.Request, to string, q url.Values, state string) {
	if state != "" {
		q.Set("state", state)
	}
	http.Redirect(w, r, to+"?"+q.Encode(), http.StatusFound)
}

// --- The API ---

func (s *Server) withKey(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+s.cfg.APIKey {
			fail(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next(w, r)
	}
}

func (s *Server) authenticate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ClientID     string `json:"client_id"`
		ClientSecret string `json:"client_secret"`
		GrantType    string `json:"grant_type"`
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
	}
	if !read(w, r, &req) {
		return
	}
	if req.ClientID != s.cfg.ClientID || req.ClientSecret != s.cfg.APIKey {
		failOAuth(w, "invalid_client", "Invalid client ID or secret.")
		return
	}
	if req.GrantType != "authorization_code" {
		failOAuth(w, "unsupported_grant_type", "Unsupported grant type.")
		return
	}
	g, ok := s.grants[req.Code]
	delete(s.grants, req.Code)
	if !ok || time.Now().After(g.expires) || (g.challenge != "" && challengeOf(req.CodeVerifier) != g.challenge) {
		failOAuth(w, "invalid_grant", fmt.Sprintf("The code '%s' has expired or is invalid.", req.Code))
		return
	}
	i := slices.IndexFunc(s.sessions, func(live session) bool { return live.id == g.sessionID })
	if i < 0 {
		failOAuth(w, "invalid_grant", "The session has ended.")
		return
	}
	u := s.userWhere(func(u *User) bool { return u.ID == s.sessions[i].userID })
	write(w, http.StatusOK, map[string]any{
		"user":                  userJSON(u),
		"access_token":          s.accessToken(u.ID, g.sessionID),
		"refresh_token":         newID("refresh"),
		"authentication_method": "Password",
	})
}

func (s *Server) accessToken(userID, sessionID string) string {
	part := func(v any) string {
		b, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(b)
	}
	return part(map[string]string{"alg": "RS256", "typ": "JWT"}) + "." +
		part(map[string]any{
			"sub": userID, "sid": sessionID, "client_id": s.cfg.ClientID,
			"exp": time.Now().Add(5 * time.Minute).Unix(),
		}) + "." + part("not a real signature")
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	email := r.URL.Query().Get("email")
	var found []map[string]any
	for _, u := range s.users {
		if email == "" || u.Email == normalize(email) {
			found = append(found, userJSON(u))
		}
	}
	writePage(w, r, found)
}

// WorkOS serves users/external_id/{id} beside users/{id}/sessions, a pair
// ServeMux refuses as ambiguous.
func (s *Server) userPath(w http.ResponseWriter, r *http.Request) {
	id, rest := r.PathValue("id"), r.PathValue("rest")
	switch {
	case id == "external_id":
		s.userByExternalID(w, rest)
	case rest == "sessions":
		s.listSessions(w, r, id)
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) userByExternalID(w http.ResponseWriter, externalID string) {
	u := s.userWhere(func(u *User) bool { return u.ExternalID == externalID })
	if u == nil {
		fail(w, http.StatusNotFound, "entity_not_found")
		return
	}
	write(w, http.StatusOK, userJSON(u))
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email            string `json:"email"`
		Name             string `json:"name"`
		ExternalID       string `json:"external_id"`
		EmailVerified    bool   `json:"email_verified"`
		PasswordHash     string `json:"password_hash"`
		PasswordHashType string `json:"password_hash_type"`
	}
	if !read(w, r, &req) {
		return
	}
	email := normalize(req.Email)
	switch {
	case !strings.Contains(email, "@"):
		fail(w, http.StatusUnprocessableEntity, "invalid_email")
		return
	case req.PasswordHash != "" && (req.PasswordHashType != "bcrypt" || !strings.HasPrefix(req.PasswordHash, "$2")):
		fail(w, http.StatusUnprocessableEntity, "invalid_password_hash")
		return
	case s.userWhere(func(u *User) bool { return u.Email == email }) != nil:
		fail(w, http.StatusBadRequest, "user_creation_error")
		return
	case req.ExternalID != "" && s.userWhere(func(u *User) bool { return u.ExternalID == req.ExternalID }) != nil:
		fail(w, http.StatusBadRequest, "external_id_already_used")
		return
	}
	write(w, http.StatusCreated, userJSON(s.addUser(User{
		Email: email, Name: req.Name, ExternalID: req.ExternalID,
		EmailVerified: req.EmailVerified, PasswordHash: req.PasswordHash,
	})))
}

func (s *Server) listSessions(w http.ResponseWriter, r *http.Request, userID string) {
	if s.userWhere(func(u *User) bool { return u.ID == userID }) == nil {
		fail(w, http.StatusNotFound, "entity_not_found")
		return
	}
	var found []map[string]any
	for _, id := range s.liveSessions(userID) {
		found = append(found, map[string]any{
			"object": "session", "id": id, "user_id": userID,
			"status": "active", "auth_method": "password",
		})
	}
	writePage(w, r, found)
}

func (s *Server) revokeSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SessionID string `json:"session_id"`
	}
	if !read(w, r, &req) {
		return
	}
	if !s.endSession(req.SessionID) {
		fail(w, http.StatusNotFound, "entity_not_found")
		return
	}
	write(w, http.StatusOK, map[string]any{})
}

func (s *Server) listInvitations(w http.ResponseWriter, r *http.Request) {
	email := r.URL.Query().Get("email")
	var found []map[string]any
	for _, inv := range s.invitations {
		if email == "" || inv.email == normalize(email) {
			found = append(found, invitationJSON(r, inv))
		}
	}
	writePage(w, r, found)
}

func (s *Server) sendInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email         string `json:"email"`
		ExpiresInDays int    `json:"expires_in_days"`
	}
	if !read(w, r, &req) {
		return
	}
	email := normalize(req.Email)
	if !strings.Contains(email, "@") || req.ExpiresInDays < 1 || req.ExpiresInDays > 30 {
		fail(w, http.StatusUnprocessableEntity, "invalid_request_parameters")
		return
	}
	for _, inv := range s.invitations {
		if inv.email == email && inv.state == statePending {
			fail(w, http.StatusBadRequest, "email_already_invited")
			return
		}
	}
	// WorkOS makes the user as it invites them, unverified until they accept.
	if s.userWhere(func(u *User) bool { return u.Email == email }) == nil {
		s.addUser(User{Email: email})
	}
	inv := &invitation{
		id: newID("invitation"), email: email, token: newID("token"), state: statePending,
		expires: time.Now().AddDate(0, 0, req.ExpiresInDays), sends: 1,
	}
	s.invitations = append(s.invitations, inv)
	write(w, http.StatusCreated, invitationJSON(r, inv))
}

func (s *Server) resendInvitation(w http.ResponseWriter, r *http.Request) {
	for _, inv := range s.invitations {
		if inv.id != r.PathValue("id") {
			continue
		}
		if inv.state != statePending {
			fail(w, http.StatusBadRequest, "invite_not_pending")
			return
		}
		inv.sends++
		write(w, http.StatusOK, invitationJSON(r, inv))
		return
	}
	fail(w, http.StatusNotFound, "entity_not_found")
}

// --- State ---

func (s *Server) addUser(u User) *User {
	u.Email = normalize(u.Email)
	// The same address gets the same id each time the fake starts, or a local
	// database that outlived it would hold links to people who are gone.
	u.ID = "user_" + challengeOf(u.Email)[:26]
	if s.userWhere(func(other *User) bool { return other.ID == u.ID }) != nil {
		u.ID = newID("user")
	}
	s.users = append(s.users, &u)
	return &u
}

func (s *Server) userWhere(is func(*User) bool) *User {
	if i := slices.IndexFunc(s.users, is); i >= 0 {
		return s.users[i]
	}
	return nil
}

func (s *Server) startSession(w http.ResponseWriter, userID string) string {
	id := newID("session")
	s.sessions = append(s.sessions, session{id: id, userID: userID})
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: id, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode})
	return id
}

func (s *Server) endSession(id string) bool {
	before := len(s.sessions)
	s.sessions = slices.DeleteFunc(s.sessions, func(live session) bool { return live.id == id })
	return len(s.sessions) < before
}

func (s *Server) liveSessions(userID string) []string {
	var ids []string
	for _, live := range s.sessions {
		if live.userID == userID {
			ids = append(ids, live.id)
		}
	}
	return ids
}

func (s *Server) newGrant(sessionID, challenge string) string {
	code := newID("code")
	s.grants[code] = grant{sessionID: sessionID, challenge: challenge, expires: time.Now().Add(codeLifetime)}
	return code
}

func (s *Server) pendingInvitation(r *http.Request) *invitation {
	token := r.URL.Query().Get("invitation_token")
	for _, inv := range s.invitations {
		if inv.token == token && inv.state == statePending && time.Now().Before(inv.expires) {
			return inv
		}
	}
	return nil
}

// --- Wire ---

func userJSON(u *User) map[string]any {
	return map[string]any{
		"object": "user", "id": u.ID, "email": u.Email, "email_verified": u.EmailVerified,
		"name": u.Name, "external_id": u.ExternalID,
	}
}

func invitationJSON(r *http.Request, inv *invitation) map[string]any {
	return map[string]any{
		"object": "invitation", "id": inv.id, "email": inv.email, "state": inv.state, "token": inv.token,
		"expires_at":            inv.expires.UTC().Format(time.RFC3339),
		"accept_invitation_url": "http://" + r.Host + "/authkit/invitation?invitation_token=" + inv.token,
	}
}

// writePage serves newest first, a page at a time, by WorkOS's cursor.
func writePage(w http.ResponseWriter, r *http.Request, items []map[string]any) {
	slices.Reverse(items)
	if after := r.URL.Query().Get("after"); after != "" {
		i := slices.IndexFunc(items, func(item map[string]any) bool { return item["id"] == after })
		items = items[i+1:]
	}
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil {
		limit = 10
	}
	if limit < 1 || limit > 100 {
		fail(w, http.StatusUnprocessableEntity, "invalid_request_parameters")
		return
	}
	var next any
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1]["id"]
	}
	if items == nil {
		items = []map[string]any{}
	}
	write(w, http.StatusOK, map[string]any{
		"object": "list", "data": items, "list_metadata": map[string]any{"before": nil, "after": next},
	})
}

func read(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "malformed_request")
		return false
	}
	return true
}

func fail(w http.ResponseWriter, status int, code string) {
	write(w, status, map[string]string{"code": code, "message": "Request could not be processed."})
}

func failOAuth(w http.ResponseWriter, code, description string) {
	write(w, http.StatusBadRequest, map[string]string{"error": code, "error_description": description})
}

func write(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func newID(kind string) string { return kind + "_" + rand.Text() }

func challengeOf(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func normalize(email string) string { return strings.ToLower(strings.TrimSpace(email)) }
