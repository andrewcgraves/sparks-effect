package workos

import (
	"context"
	"strings"

	sdk "github.com/workos/workos-go/v10"
)

// Match is what WorkOS already holds for an account about to be imported.
type Match string

const (
	MatchNone Match = "none"
	// An earlier import created it and stopped before recording the link.
	MatchImported Match = "imported"
	// Someone who has proven they read mail at the address.
	MatchVerified Match = "verified"
	// Someone typed the address into WorkOS and never proved it was theirs, so
	// linking to them would hand over the account.
	MatchUnverified Match = "unverified"
)

// FindUser looks for the account first by our id and then by address, because
// a user imported earlier may since have changed address in WorkOS.
func (c *Client) FindUser(ctx context.Context, externalID, email string) (userID string, m Match, err error) {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	imported, err := c.users.GetByExternalID(ctx, externalID)
	if err == nil {
		return imported.ID, MatchImported, nil
	}
	if !notFound(err) {
		return "", "", failure("get user by external id", err)
	}

	found := c.users.List(ctx, &sdk.UserManagementListParams{Email: sdk.String(email)})
	for found.Next() {
		u := found.Current()
		if !strings.EqualFold(u.Email, email) {
			continue
		}
		if u.EmailVerified {
			return u.ID, MatchVerified, nil
		}
		return u.ID, MatchUnverified, nil
	}
	if err := found.Err(); err != nil {
		return "", "", failure("list users", err)
	}
	return "", MatchNone, nil
}

type NewUser struct {
	ExternalID string
	Email      string
	Name       string
	// A bcrypt hash, or empty for someone who has yet to choose a password.
	PasswordHash string
}

func (c *Client) CreateUser(ctx context.Context, u NewUser) (userID string, err error) {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	params := &sdk.UserManagementCreateParams{
		Email:      u.Email,
		ExternalID: sdk.String(u.ExternalID),
		// This API never checked that an address was the person's own, so
		// WorkOS has to: it emails them a code at their first sign-in.
		EmailVerified: sdk.Bool(false),
	}
	if u.Name != "" {
		params.Name = sdk.String(u.Name)
	}
	if u.PasswordHash != "" {
		params.Password = sdk.UserManagementPasswordHashed{
			Hash: u.PasswordHash, HashType: sdk.CreateUserPasswordHashTypeBcrypt,
		}
	}
	created, err := c.users.Create(ctx, params)
	if err != nil {
		return "", failure("create user", err)
	}
	return created.ID, nil
}
