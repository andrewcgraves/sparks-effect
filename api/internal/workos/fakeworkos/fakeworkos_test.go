package fakeworkos_test

import (
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/andrewcgraves/sparks-effect-api/internal/workos/fakeworkos"
)

// The rest of what the fake refuses is held by internal/workos's tests, which
// reach it through the client. These are the requests that client never makes.
func TestAuthorizeRefusesWhatWorkOSRefuses(t *testing.T) {
	const callback = "https://site.example/auth/callback"
	fake := fakeworkos.New(fakeworkos.Config{APIKey: "sk", ClientID: "client", RedirectURIs: []string{callback}})
	fake.AddUser(fakeworkos.User{Email: "rider@example.com", EmailVerified: true})
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)

	authorize := func(change map[string]string, email string) (*url.URL, error) {
		q := url.Values{
			"client_id": {"client"}, "redirect_uri": {callback}, "response_type": {"code"},
			"provider": {"authkit"}, "state": {"s"}, "code_challenge": {"c"}, "code_challenge_method": {"S256"},
		}
		for k, v := range change {
			q.Set(k, v)
		}
		return fakeworkos.NewBrowser().SignIn(srv.URL+"/user_management/authorize?"+q.Encode(), email)
	}

	if back, err := authorize(nil, "rider@example.com"); err != nil || back.Query().Get("code") == "" {
		t.Fatalf("a good request: %v, %v", back, err)
	}
	for name, change := range map[string]map[string]string{
		"unregistered redirect": {"redirect_uri": "https://evil.example/auth/callback"},
		"unknown client":        {"client_id": "someone-else"},
	} {
		if back, err := authorize(change, "rider@example.com"); err == nil {
			t.Errorf("%s: sent the browser on to %s", name, back)
		}
	}
	if back, err := authorize(nil, "stranger@example.com"); err == nil {
		t.Errorf("signed a stranger in: %s", back)
	}
	back, err := authorize(map[string]string{"code_challenge_method": "plain"}, "rider@example.com")
	if err != nil || back.Query().Get("error") == "" || back.Query().Get("state") != "s" || back.Query().Has("code") {
		t.Errorf("plain PKCE: %v, %v; want the app told of an error with its state", back, err)
	}
}
