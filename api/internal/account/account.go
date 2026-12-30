package account

import "time"

type User struct {
	ID         string     `json:"id"`
	Email      string     `json:"email"`
	Name       string     `json:"name"`
	IsAdmin    bool       `json:"is_admin"`
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
	DisabledAt *time.Time `json:"disabled_at,omitempty"`
}

type UserSummary struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	IsAdmin   bool      `json:"is_admin"`
	CreatedAt time.Time `json:"created_at"`
	// No omitempty, unlike User: the admin list reports every account's
	// disabled state, so an enabled one carries an explicit null.
	DisabledAt     *time.Time `json:"disabled_at"`
	ServiceCount   int        `json:"service_count"`
	PublishedCount int        `json:"published_count"`
}

type UserPatch struct {
	IsAdmin  *bool `json:"is_admin"`
	Disabled *bool `json:"disabled"`
}

type Session struct {
	TokenHash string
	UserID    string
	CreatedAt time.Time
	ExpiresAt time.Time
}

// WorkOSLink is what ties an account, and one of its sessions, to WorkOS. Each
// is empty when there is no tie: nobody has signed in to the account through
// WorkOS, or that session came from a password.
type WorkOSLink struct {
	UserID    string
	SessionID string
}

// Unlinked is an account nobody has signed in to through WorkOS, with what an
// import needs to make it a user there. It carries the password hash, so it is
// never printed or logged.
type Unlinked struct {
	ID           string
	Email        string
	Name         string
	PasswordHash string
}

// CurrentHash is the hash the caller's current password was verified
// against. The change applies only while it is still the stored one, so two
// concurrent changes cannot both win, and only while KeepTokenHash is still a
// live session of the user's.
type PasswordChange struct {
	UserID        string
	CurrentHash   string
	NewHash       string
	KeepTokenHash string
}

type TokenPurpose string

const (
	TokenPurposeInvite TokenPurpose = "invite"
	TokenPurposeReset  TokenPurpose = "reset"
)

type Token struct {
	TokenHash string
	UserID    string
	Purpose   TokenPurpose
	ExpiresAt time.Time
	UsedAt    *time.Time
}
