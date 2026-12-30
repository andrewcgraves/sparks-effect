package handler

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/auth"
	"github.com/andrewcgraves/sparks-effect-api/internal/errorreport"
	"github.com/andrewcgraves/sparks-effect-api/internal/ids"
	"github.com/andrewcgraves/sparks-effect-api/internal/traceid"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
)

type SignInStore interface {
	SignInWithWorkOS(ctx context.Context, who workos.Identity, s account.Session) (account.User, bool, error)
}

type InviteStore interface {
	SaveInvitee(ctx context.Context, u account.User) (account.User, bool, error)
}

const (
	SignInFailedErrorCode                = "sign_in_failed"
	NoAccountErrorCode                   = "no_account"
	IdentityProviderUnavailableErrorCode = "identity_provider_unavailable"
)

type startSignInRequest struct {
	RedirectURI   string `json:"redirect_uri"`
	State         string `json:"state"`
	CodeChallenge string `json:"code_challenge"`
}

type signInResponse struct {
	URL string `json:"url"`
}

func StartSignIn(idp *workos.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req startSignInRequest
		if !decodeAuthBody(w, r, &req) {
			return
		}
		if req.RedirectURI == "" || req.State == "" || req.CodeChallenge == "" {
			writeError(w, http.StatusBadRequest, "redirect_uri, state and code_challenge are required")
			return
		}
		writeJSON(w, http.StatusOK, signInResponse{URL: idp.AuthorizationURL(workos.AuthorizationRequest{
			RedirectURI:   req.RedirectURI,
			State:         req.State,
			CodeChallenge: req.CodeChallenge,
		})})
	}
}

type completeSignInRequest struct {
	Code         string `json:"code"`
	CodeVerifier string `json:"code_verifier"`
}

type noAccountDetail struct {
	LogoutURL string `json:"logout_url"`
}

// CompleteSignIn never answers 401, which clients read as their session having
// died.
func CompleteSignIn(store SignInStore, idp *workos.Client, ttl time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req completeSignInRequest
		if !decodeAuthBody(w, r, &req) {
			return
		}
		if req.Code == "" || req.CodeVerifier == "" {
			writeError(w, http.StatusBadRequest, "code and code_verifier are required")
			return
		}

		who, err := idp.Authenticate(r.Context(), req.Code, req.CodeVerifier)
		if errors.Is(err, workos.ErrCodeRefused) {
			writeErrorCode(w, http.StatusBadRequest, SignInFailedErrorCode, "the sign-in code was refused; start again")
			return
		}
		if err != nil {
			writeIdentityProviderUnavailable(r.Context(), w, "exchanging sign-in code", err)
			return
		}
		who.Email = normalizeEmail(who.Email)

		token, tokenHash, err := auth.NewToken()
		if err != nil {
			writeInternalError(r.Context(), w, "minting session token", err)
			return
		}
		expiresAt := time.Now().Add(ttl)
		logoutURL := idp.LogoutURL(who.SessionID)
		user, found, err := store.SignInWithWorkOS(r.Context(), who,
			account.Session{TokenHash: tokenHash, ExpiresAt: expiresAt})
		if err != nil {
			writeInternalError(r.Context(), w, "signing in with WorkOS", err)
			return
		}
		if !found {
			// One answer for uninvited, disabled and unverified, so it says
			// nothing about which accounts exist. The logout URL is their way
			// out: they are still signed in at WorkOS, so without it every
			// further try passes straight through as the same wrong person.
			writeErrorDetail(w, http.StatusForbidden, NoAccountErrorCode, "no account here for that sign-in",
				noAccountDetail{LogoutURL: logoutURL})
			return
		}
		writeJSON(w, http.StatusOK, loginResponse{Token: token, ExpiresAt: expiresAt, User: user, LogoutURL: &logoutURL})
	}
}

type inviteRequest struct {
	Email   string `json:"email"`
	Name    string `json:"name"`
	IsAdmin bool   `json:"is_admin"`
}

type inviteResponse struct {
	User      account.User `json:"user"`
	URL       string       `json:"url"`
	ExpiresAt time.Time    `json:"expires_at"`
}

func CreateInvite(store InviteStore, idp *workos.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxCreateUserBodyBytes)

		var req inviteRequest
		if !decodeAccountBody(w, r, &req) {
			return
		}
		email := normalizeEmail(req.Email)
		// The parser also takes "Ann <ann@example.com>", which is not an
		// address anyone signs in with.
		if parsed, err := mail.ParseAddress(email); err != nil || parsed.Address != email {
			writeError(w, http.StatusBadRequest, "email must be an email address")
			return
		}
		id, err := ids.NewUUID()
		if err != nil {
			writeInternalError(r.Context(), w, "generating user id", err)
			return
		}

		// Saved before WorkOS is asked, so an invitation never reaches someone
		// this API would turn away. Asking again finds the row and goes on.
		user, ok, err := store.SaveInvitee(r.Context(), account.User{
			ID: id, Email: email, Name: strings.TrimSpace(req.Name), IsAdmin: req.IsAdmin,
		})
		if err != nil {
			writeInternalError(r.Context(), w, "saving invitee", err)
			return
		}
		if !ok {
			writeError(w, http.StatusConflict, "an account with that email already exists")
			return
		}
		invitation, err := idp.Invite(r.Context(), email)
		if err != nil {
			writeIdentityProviderUnavailable(r.Context(), w, "sending invitation", err)
			return
		}
		writeJSON(w, http.StatusCreated, inviteResponse{User: user, URL: invitation.URL, ExpiresAt: invitation.ExpiresAt})
	}
}

func writeIdentityProviderUnavailable(ctx context.Context, w http.ResponseWriter, op string, err error) {
	trace, _ := traceid.FromContext(ctx)
	slog.ErrorContext(ctx, "handler: WorkOS call failed", "op", op, "error", err, "trace_id", trace)
	errorreport.Capture(ctx, op, err)
	writeErrorCode(w, http.StatusBadGateway, IdentityProviderUnavailableErrorCode, "WorkOS could not be reached; try again")
}
