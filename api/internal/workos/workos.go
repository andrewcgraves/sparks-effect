// Package workos is the API's whole view of WorkOS, which owns credentials:
// passwords, social login, MFA, email verification and invitations (ADR-0006).
// Nothing outside it sees an SDK type, a WorkOS token or an SDK error.
package workos

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	sdk "github.com/workos/workos-go/v10"
)

const DefaultBaseURL = "https://api.workos.com"

// The SDK's own defaults, 60 s a try and three retries, outlast the server's
// 60 s WriteTimeout, so the caller would get a dropped connection in place of
// an answer. callTimeout bounds the retries too, because the SDK sleeps for
// however long a Retry-After header asks.
const (
	requestTimeout = 10 * time.Second
	callTimeout    = 30 * time.Second
	maxRetries     = 1
)

const invitationDays = 7

// The largest page WorkOS serves; its default is 10.
const pageSize = 100

type Config struct {
	APIKey   string
	ClientID string
	BaseURL  string
}

// Missing names the variables that still have to be set before New is any use.
func (c Config) Missing() []string {
	var missing []string
	if c.APIKey == "" {
		missing = append(missing, "WORKOS_API_KEY")
	}
	if c.ClientID == "" {
		missing = append(missing, "WORKOS_CLIENT_ID")
	}
	return missing
}

type Client struct {
	users *sdk.UserManagementService
}

func New(cfg Config) *Client {
	baseURL := cfg.BaseURL
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	return &Client{users: sdk.NewClient(cfg.APIKey,
		sdk.WithClientID(cfg.ClientID),
		sdk.WithBaseURL(baseURL),
		sdk.WithHTTPClient(&http.Client{Timeout: requestTimeout}),
		sdk.WithMaxRetries(maxRetries),
	).UserManagement()}
}

// ErrCodeRefused means WorkOS answered and will not honor the code: it is
// unknown, expired, already used, or its verifier is wrong. Any other error
// from Authenticate means the sign-in could not be checked at all.
var ErrCodeRefused = errors.New("workos: authorization code refused")

// Error is all that is kept of a failed call. The SDK's error text can carry a
// pending_authentication_token and the raw response body, so it is never
// wrapped, logged or reported.
type Error struct {
	Op        string
	Status    int // 0 when there was no answer to read
	Code      string
	RequestID string
	Reason    string
}

func (e *Error) Error() string {
	if e.Status == 0 {
		return fmt.Sprintf("workos: %s: %s", e.Op, e.Reason)
	}
	return fmt.Sprintf("workos: %s: status %d, code %q, request id %q", e.Op, e.Status, e.Code, e.RequestID)
}

func failure(op string, err error) error {
	var api *sdk.APIError
	if errors.As(err, &api) {
		code := api.Code
		if code == "" {
			code = api.ErrorCode
		}
		return &Error{Op: op, Status: api.StatusCode, Code: code, RequestID: api.RequestID}
	}
	// url.Error's own text includes the URL, and so the email a list was
	// filtered by; what it wraps ("connection refused") does not.
	var transport *url.Error
	if errors.As(err, &transport) {
		return &Error{Op: op, Reason: transport.Err.Error()}
	}
	for _, stopped := range []error{context.DeadlineExceeded, context.Canceled} {
		if errors.Is(err, stopped) {
			return &Error{Op: op, Reason: stopped.Error()}
		}
	}
	return &Error{Op: op, Reason: "unreadable response"}
}

func notFound(err error) bool {
	var missing *sdk.NotFoundError
	return errors.As(err, &missing)
}

type AuthorizationRequest struct {
	RedirectURI   string
	State         string
	CodeChallenge string
}

func (c *Client) AuthorizationURL(req AuthorizationRequest) string {
	return c.users.GetAuthorizationURL(&sdk.UserManagementGetAuthorizationURLParams{
		Provider:            sdk.Ptr(sdk.UserManagementAuthenticationProviderAuthkit),
		RedirectURI:         req.RedirectURI,
		State:               sdk.String(req.State),
		CodeChallenge:       sdk.String(req.CodeChallenge),
		CodeChallengeMethod: sdk.String("S256"),
	})
}

type Identity struct {
	UserID        string
	Email         string
	EmailVerified bool
	SessionID     string
}

func (c *Client) Authenticate(ctx context.Context, code, codeVerifier string) (Identity, error) {
	const op = "authenticate"
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	// Never retried: a code works once, so a second try after a lost answer
	// would report a sign-in that succeeded as refused.
	res, err := c.users.AuthenticateWithCode(ctx, &sdk.UserManagementAuthenticateWithCodeParams{
		Code: code, CodeVerifier: sdk.String(codeVerifier),
	}, sdk.WithRequestMaxRetries(0))
	if err != nil {
		// Matched on the code, not the 400: WorkOS answers a bad client id or
		// API key with a 400 too, and that is this deployment's fault.
		var api *sdk.APIError
		if errors.As(err, &api) && api.ErrorCode == "invalid_grant" {
			return Identity{}, ErrCodeRefused
		}
		return Identity{}, failure(op, err)
	}
	if res.User == nil || res.User.ID == "" {
		return Identity{}, &Error{Op: op, Reason: "the response names no user"}
	}
	sid, ok := sessionID(res.AccessToken)
	if !ok {
		return Identity{}, &Error{Op: op, Reason: "the access token names no session"}
	}
	return Identity{
		UserID:        res.User.ID,
		Email:         res.User.Email,
		EmailVerified: res.User.EmailVerified,
		SessionID:     sid,
	}, nil
}

// The signature is not checked. The token was read straight from WorkOS over
// TLS in answer to our own request, so there is no one else it could have come
// from, and it is dropped here: nothing ever accepts one from a caller.
func sessionID(accessToken string) (string, bool) {
	parts := strings.Split(accessToken, ".")
	if len(parts) != 3 {
		return "", false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", false
	}
	var claims struct {
		SessionID string `json:"sid"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		return "", false
	}
	return claims.SessionID, claims.SessionID != ""
}

type Invitation struct {
	URL       string
	ExpiresAt time.Time
}

func invitationFrom(op, url, expiresAt string) (Invitation, error) {
	expires, err := time.Parse(time.RFC3339, expiresAt)
	if err != nil {
		return Invitation{}, &Error{Op: op, Reason: "the response says no expiry"}
	}
	return Invitation{URL: url, ExpiresAt: expires}, nil
}

// Invite has WorkOS email an invitation and answers the link in it. Inviting
// an address again resends the invitation still pending for it, so a caller
// that never saw the answer can ask twice.
func (c *Client) Invite(ctx context.Context, email string) (Invitation, error) {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	sent := c.users.ListInvitations(ctx, &sdk.UserManagementListInvitationsParams{
		PaginationParams: sdk.PaginationParams{Limit: sdk.Int(pageSize)},
		Email:            sdk.String(email),
	})
	for sent.Next() {
		invitation := sent.Current()
		if invitation.State != sdk.InvitationAcceptedDataStatePending {
			continue
		}
		resent, err := c.users.ResendInvitation(ctx, invitation.ID, &sdk.UserManagementResendInvitationParams{})
		if err != nil {
			return Invitation{}, failure("resend invitation", err)
		}
		return invitationFrom("resend invitation", resent.AcceptInvitationURL, resent.ExpiresAt)
	}
	if err := sent.Err(); err != nil {
		return Invitation{}, failure("list invitations", err)
	}

	invitation, err := c.users.SendInvitation(ctx, &sdk.UserManagementSendInvitationParams{
		Email: email, ExpiresInDays: sdk.Int(invitationDays),
	})
	if err != nil {
		return Invitation{}, failure("send invitation", err)
	}
	return invitationFrom("send invitation", invitation.AcceptInvitationURL, invitation.ExpiresAt)
}

// LogoutURL is where a browser goes to end its WorkOS session. It names no
// return_to: WorkOS sends the browser on to the Sign-out URI set in its
// dashboard.
func (c *Client) LogoutURL(sessionID string) string {
	return c.users.GetLogoutURL(&sdk.UserManagementGetLogoutURLParams{SessionID: sessionID})
}

func (c *Client) RevokeUserSessions(ctx context.Context, userID, exceptSessionID string) error {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	// Listed in full before the first revoke, which would otherwise move the
	// pages under the cursor.
	var live []string
	sessions := c.users.ListSessions(ctx, userID, &sdk.UserManagementListSessionsParams{
		PaginationParams: sdk.PaginationParams{Limit: sdk.Int(pageSize)},
	})
	for sessions.Next() {
		s := sessions.Current()
		if s.Status == sdk.AgentInstanceSessionStatusActive && s.ID != exceptSessionID {
			live = append(live, s.ID)
		}
	}
	// A user deleted in the WorkOS dashboard has no sessions left to end.
	if err := sessions.Err(); err != nil && !notFound(err) {
		return failure("list sessions", err)
	}

	for _, id := range live {
		err := c.users.RevokeSession(ctx, &sdk.UserManagementRevokeSessionParams{SessionID: id})
		if err != nil && !notFound(err) {
			return failure("revoke session", err)
		}
	}
	return nil
}
