package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/andrewcgraves/sparks-effect-api/internal/account"
	"github.com/andrewcgraves/sparks-effect-api/internal/handler"
	"github.com/andrewcgraves/sparks-effect-api/internal/persistence/postgres"
	"github.com/andrewcgraves/sparks-effect-api/internal/testdb"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos"
	"github.com/andrewcgraves/sparks-effect-api/internal/workos/fakeworkos"
)

func TestMain(m *testing.M) { testdb.Main(m) }

const (
	aliceID = "00000000-0000-4009-8003-00000000000a"
	bobID   = "00000000-0000-4009-8003-00000000000b"
	// bcrypt's shape is all that matters here; nobody signs in with it.
	aliceHash = "$2a$10$aliceshashaliceshashaliceshashaliceshashaliceshashali"
)

type importer struct {
	repo *postgres.Repo
	fake *fakeworkos.Server
	idp  *workos.Client
	// afterCreate runs once WorkOS has made a user and before it answers.
	afterCreate func()
}

func newImporter(t *testing.T) *importer {
	t.Helper()
	repo, err := postgres.Connect(context.Background(), testdb.Fresh(t), 0)
	if err != nil {
		t.Fatalf("Connect: %v", err)
	}
	t.Cleanup(repo.Close)
	i := &importer{
		repo:        repo,
		fake:        fakeworkos.New(fakeworkos.Config{APIKey: "sk_test", ClientID: "client_test"}),
		afterCreate: func() {},
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i.fake.ServeHTTP(w, r)
		if r.Method == http.MethodPost {
			i.afterCreate()
		}
	}))
	t.Cleanup(srv.Close)
	i.idp = workos.New(workos.Config{APIKey: "sk_test", ClientID: "client_test", BaseURL: srv.URL})
	return i
}

func (i *importer) account(t *testing.T, id, email, hash string) {
	t.Helper()
	if err := i.repo.CreateUser(context.Background(), account.User{ID: id, Email: email, Name: "Name of " + email}, hash); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
}

func (i *importer) run(ctx context.Context, t *testing.T, apply bool) (string, error) {
	t.Helper()
	var out bytes.Buffer
	err := run(ctx, &out, i.repo, i.idp, apply)
	if strings.Contains(out.String(), "$2a$") {
		t.Errorf("the output has a password hash:\n%s", &out)
	}
	return out.String(), err
}

func (i *importer) linkOf(t *testing.T, id string) string {
	t.Helper()
	link, err := i.repo.GetWorkOSLink(context.Background(), id, "")
	if err != nil {
		t.Fatalf("GetWorkOSLink: %v", err)
	}
	return link.UserID
}

func TestImportReportsThenAppliesThenHasNothingLeft(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "alice@example.com", aliceHash)

	out, err := i.run(context.Background(), t, false)
	if err != nil || !strings.Contains(out, "Dry run") || !strings.Contains(out, "create 1, link 0, skip 0, fail 0") {
		t.Errorf("dry run: %v\n%s", err, out)
	}
	if _, made := i.fake.UserByEmail("alice@example.com"); made || i.linkOf(t, aliceID) != "" {
		t.Fatal("the dry run changed something")
	}

	out, err = i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "create 1, link 0, skip 0, fail 0") {
		t.Errorf("apply: %v\n%s", err, out)
	}
	alice, _ := i.fake.UserByEmail("alice@example.com")
	want := fakeworkos.User{
		ID: i.linkOf(t, aliceID), Email: "alice@example.com", Name: "Name of alice@example.com",
		ExternalID: aliceID, PasswordHash: aliceHash,
	}
	if alice != want {
		t.Errorf("WorkOS has %+v, want %+v", alice, want)
	}

	out, err = i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "0 accounts without a WorkOS user") {
		t.Errorf("second apply: %v\n%s", err, out)
	}
}

func TestImportLeavesAnAccountWithNoPasswordToBeInvitedAgain(t *testing.T) {
	i := newImporter(t)
	i.account(t, bobID, "bob@example.com", "")

	out, err := i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "create 0, link 0, skip 1, fail 0") {
		t.Errorf("apply: %v\n%s", err, out)
	}

	rec := httptest.NewRecorder()
	handler.CreateInvite(i.repo, i.idp).ServeHTTP(rec,
		httptest.NewRequest(http.MethodPost, "/api/admin/invites", strings.NewReader(`{"email":"bob@example.com"}`)))
	if rec.Code != http.StatusCreated {
		t.Errorf("inviting them after the import: status %d, want 201; body %s", rec.Code, rec.Body)
	}
}

func TestImportIncludesADisabledAccount(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "alice@example.com", aliceHash)
	if err := i.repo.SetUserDisabled(context.Background(), aliceID, true); err != nil {
		t.Fatalf("SetUserDisabled: %v", err)
	}
	if out, err := i.run(context.Background(), t, true); err != nil || i.linkOf(t, aliceID) == "" {
		t.Errorf("the disabled account was not imported: %v\n%s", err, out)
	}
}

func TestImportPicksUpWhereAnInterruptedOneStopped(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "alice@example.com", aliceHash)
	ctx, interrupt := context.WithCancel(context.Background())
	i.afterCreate = interrupt

	if out, err := i.run(ctx, t, true); err == nil {
		t.Fatalf("an interrupted import reported success:\n%s", out)
	}
	made, ok := i.fake.UserByEmail("alice@example.com")
	if !ok || i.linkOf(t, aliceID) != "" {
		t.Fatal("the interruption was meant to fall between the WorkOS user and the link")
	}

	i.fake.ChangeEmail(made.ID, "alice@elsewhere.example")
	out, err := i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "create 0, link 1") {
		t.Errorf("rerun: %v\n%s", err, out)
	}
	if got := i.linkOf(t, aliceID); got != made.ID {
		t.Errorf("linked to %q, want the user the first run made, %q", got, made.ID)
	}
}

func TestImportLinksOnlyAVerifiedUserWithTheSameAddress(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "alice@example.com", aliceHash)
	i.account(t, bobID, "bob@example.com", aliceHash)
	alice := i.fake.AddUser(fakeworkos.User{Email: "alice@example.com", EmailVerified: true})
	i.fake.AddUser(fakeworkos.User{Email: "bob@example.com"})

	out, err := i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "create 0, link 1, skip 1, fail 0") {
		t.Errorf("apply: %v\n%s", err, out)
	}
	if got := i.linkOf(t, aliceID); got != alice.ID {
		t.Errorf("alice linked to %q, want %q", got, alice.ID)
	}
	if got := i.linkOf(t, bobID); got != "" {
		t.Errorf("bob was linked to an unverified user, %q", got)
	}
}

func TestImportSkipsAWorkOSUserAnotherAccountHas(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "alice@example.com", aliceHash)
	alice := i.fake.AddUser(fakeworkos.User{Email: "alice@example.com", EmailVerified: true})
	if out, err := i.run(context.Background(), t, true); err != nil || i.linkOf(t, aliceID) != alice.ID {
		t.Fatalf("import alice: %v\n%s", err, out)
	}

	// Alice now uses the address of another account here.
	i.fake.ChangeEmail(alice.ID, "bob@example.com")
	i.account(t, bobID, "bob@example.com", aliceHash)

	out, err := i.run(context.Background(), t, true)
	if err != nil || !strings.Contains(out, "create 0, link 0, skip 1, fail 0") {
		t.Errorf("apply: %v\n%s", err, out)
	}
	if got := i.linkOf(t, bobID); got != "" {
		t.Errorf("bob was linked to alice's WorkOS user, %q", got)
	}
}

func TestImportCarriesOnPastAFailureAndReportsIt(t *testing.T) {
	i := newImporter(t)
	i.account(t, aliceID, "not-an-address", aliceHash)
	i.account(t, bobID, "bob@example.com", aliceHash)

	out, err := i.run(context.Background(), t, true)
	if err == nil || !strings.Contains(out, "create 1, link 0, skip 0, fail 1") {
		t.Errorf("err = %v, want one failure reported:\n%s", err, out)
	}
	if i.linkOf(t, bobID) == "" {
		t.Error("the account after the failure was not imported")
	}
}
