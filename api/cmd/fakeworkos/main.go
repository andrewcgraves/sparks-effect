// fakeworkos serves internal/workos/fakeworkos, so the API and the website can
// sign people in on a machine with no WorkOS account. `make verify` starts it,
// here and in website/; README's "Signing in locally" runs it by hand.
//
// Anyone who can reach it can sign in as anyone it knows, so it only listens on
// loopback.
package main

import (
	"flag"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/workos/fakeworkos"
)

func main() {
	listen := flag.String("listen", "127.0.0.1:8091", "loopback address to listen on")
	apiKey := flag.String("api-key", "sk_fake_local", "the WORKOS_API_KEY to accept")
	clientID := flag.String("client-id", "client_fake_local", "the WORKOS_CLIENT_ID to accept")
	redirectURIs := flag.String("redirect-uris", "http://localhost:5173/auth/callback",
		"comma-separated redirect URIs to allow; the first is the default")
	signOutURI := flag.String("sign-out-uri", "http://localhost:5173/", "where a browser goes after signing out")
	users := flag.String("users", "", "comma-separated addresses that can sign in, already verified")
	flag.Parse()

	host, _, err := net.SplitHostPort(*listen)
	if err != nil {
		log.Fatalf("fakeworkos: -listen: %v", err)
	}
	if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
		log.Fatalf("fakeworkos: -listen %s is not a loopback address", *listen)
	}

	fake := fakeworkos.New(fakeworkos.Config{
		APIKey:       *apiKey,
		ClientID:     *clientID,
		RedirectURIs: strings.Split(*redirectURIs, ","),
		SignOutURI:   *signOutURI,
	})
	for email := range strings.SplitSeq(*users, ",") {
		if email != "" {
			fake.AddUser(fakeworkos.User{Email: email, EmailVerified: true})
		}
	}

	log.Printf("fakeworkos: http://%s, client %s, redirects to %s", *listen, *clientID, *redirectURIs)
	srv := &http.Server{Addr: *listen, Handler: fake, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
