// workos-import makes a WorkOS user for every account with a password and no
// WorkOS user, so its owner can go on using that password. It reads
// DATABASE_URL and the WORKOS_* variables the API does.
//
// It only says what it would do until given -apply. An account is linked as
// soon as its WorkOS user exists, and one whose link was lost is found again
// by our id, so it can be stopped anywhere and run as often as needed.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"strings"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/config"
	"github.com/andrewcgraves/sparks-effect-api/internal/persistence/postgres"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
)

func main() {
	log.SetFlags(0)
	apply := flag.Bool("apply", false, "create and link users; without it, only report")
	flag.Parse()
	if err := start(*apply); err != nil {
		log.Fatalf("workos-import: %v", err)
	}
}

func start(apply bool) error {
	cfg := config.Load()
	missing := cfg.WorkOS.Missing()
	if cfg.DatabaseURL == "" {
		missing = append(missing, "DATABASE_URL")
	}
	if len(missing) > 0 {
		return fmt.Errorf("not set: %s", strings.Join(missing, ", "))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	repo, err := postgres.Connect(ctx, cfg.DatabaseURL, 1)
	if err != nil {
		return err
	}
	defer repo.Close()
	return run(ctx, os.Stdout, repo, workos.New(cfg.WorkOS), apply)
}

type outcome string

const (
	create outcome = "create"
	link   outcome = "link"
	skip   outcome = "skip"
	fail   outcome = "fail"
)

func run(ctx context.Context, out io.Writer, repo *postgres.Repo, idp *workos.Client, apply bool) error {
	users, err := repo.ListUnlinkedUsers(ctx)
	if err != nil {
		return err
	}
	if !apply {
		_, _ = fmt.Fprintln(out, "Dry run: nothing is changed. Pass -apply to make these changes.")
	}
	counts := map[outcome]int{}
	for _, u := range users {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		did, why := importUser(ctx, repo, idp, u, apply)
		counts[did]++
		_, _ = fmt.Fprintf(out, "%-6s %s %s: %s\n", did, u.ID, u.Email, why)
	}
	_, _ = fmt.Fprintf(out, "%d accounts without a WorkOS user: create %d, link %d, skip %d, fail %d\n",
		len(users), counts[create], counts[link], counts[skip], counts[fail])
	if n := counts[fail]; n > 0 {
		return fmt.Errorf("%d failed; run it again to retry them", n)
	}
	return nil
}

func importUser(ctx context.Context, repo *postgres.Repo, idp *workos.Client, u account.Unlinked, apply bool) (outcome, string) {
	// Linking it would only stop it being invited again, which is the one way
	// its owner has in.
	if u.PasswordHash == "" {
		return skip, "never signed in; invite them again"
	}
	workosID, match, err := idp.FindUser(ctx, u.ID, u.Email)
	if err != nil {
		return fail, err.Error()
	}

	did, why := link, ""
	switch match {
	case workos.MatchUnverified:
		return skip, "WorkOS has an unverified user with this address; it is linked when they verify it and sign in"
	case workos.MatchImported:
		why = "an earlier import created the WorkOS user"
	case workos.MatchVerified:
		why = "WorkOS has a verified user with this address"
	case workos.MatchNone:
		did, why = create, "with the current password"
		if apply {
			workosID, err = idp.CreateUser(ctx, workos.NewUser{
				ExternalID: u.ID, Email: u.Email, Name: u.Name, PasswordHash: u.PasswordHash,
			})
			if err != nil {
				return fail, err.Error()
			}
		}
	}
	if !apply {
		return did, why
	}

	ok, err := repo.LinkWorkOSUser(ctx, u.ID, workosID)
	if err != nil {
		return fail, err.Error()
	}
	if !ok {
		return skip, "its owner linked it by signing in during the import, or another account already has that WorkOS user"
	}
	return did, why
}
