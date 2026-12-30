// specproxy sits in front of a running API and checks every response it
// relays against openapi.yaml, with the same checker the server tests use
// (internal/specconform). `make verify` starts it so that the smoke run, an
// agent's own curls and the website's browser traffic are all held to the
// spec, not only the requests the tests thought to make.
//
// Every response is logged to stderr as one line: ok, VIOLATION, or unspecified
// for a request no operation in the spec matches (an unknown path; the route
// table itself is held to the spec by TestSpecCoversEveryRoute). A response the
// spec does not allow is also appended once to -violations, which `make verify`
// fails on.
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"sync"

	"github.com/andrewcgraves/sparks-effect-api/internal/specconform"
)

func main() {
	listen := flag.String("listen", "127.0.0.1:18081", "address to listen on")
	upstream := flag.String("upstream", "http://127.0.0.1:18080", "the API to relay to")
	specPath := flag.String("spec", "openapi.yaml", "the OpenAPI spec to check responses against")
	violationsPath := flag.String("violations", "", "file to append each distinct violation to (required)")
	flag.Parse()

	if *violationsPath == "" {
		log.Fatal("specproxy: -violations is required")
	}
	target, err := url.Parse(*upstream)
	if err != nil {
		log.Fatalf("specproxy: -upstream: %v", err)
	}
	checker, err := specconform.Load(*specPath)
	if err != nil {
		log.Fatalf("specproxy: loading %s: %v", *specPath, err)
	}
	violations, err := os.OpenFile(*violationsPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		log.Fatalf("specproxy: %v", err)
	}
	defer func() { _ = violations.Close() }()

	var mu sync.Mutex
	reported := map[string]bool{}

	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.ModifyResponse = func(resp *http.Response) error {
		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil {
			return err
		}
		resp.Body = io.NopCloser(bytes.NewReader(body))

		req := resp.Request
		problem := checker.Problem(req, resp.StatusCode, resp.Header, body)
		verdict := "ok"
		if !checker.Specified(req) {
			verdict = "unspecified"
		}
		if problem != "" {
			verdict = "VIOLATION"
			mu.Lock()
			if !reported[problem] {
				reported[problem] = true
				// A violation that is not recorded would let `make verify`
				// pass, so losing one stops the proxy and fails the run loudly.
				if _, err := fmt.Fprintln(violations, problem); err != nil {
					log.Fatalf("specproxy: recording a violation: %v", err)
				}
			}
			mu.Unlock()
		}
		log.Printf("%s %s %d %s", req.Method, req.URL.RequestURI(), resp.StatusCode, verdict)
		return nil
	}

	log.Printf("specproxy: %s -> %s, checking against %s", *listen, target, *specPath)
	log.Fatal(http.ListenAndServe(*listen, proxy))
}
