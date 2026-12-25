package server

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"

	"github.com/andrewcgraves/sparks-effect-api/internal/compile"
	"github.com/andrewcgraves/sparks-effect-api/internal/config"
	"github.com/andrewcgraves/sparks-effect-api/internal/logger"
	"github.com/andrewcgraves/sparks-effect-api/internal/routing"
	"github.com/andrewcgraves/sparks-effect-api/internal/specconform"
	"github.com/andrewcgraves/sparks-effect-api/internal/transit"
)

// The contract the website's types are generated from (SPA-575). It is only
// worth that if it says what the API really answers, so every response the
// server tests provoke is checked against it below.
const specPath = "../../openapi.yaml"

var (
	specOnce    sync.Once
	specChecker *specconform.Checker
	specErr     error
)

func loadSpec(t *testing.T) (*openapi3.T, *specconform.Checker) {
	t.Helper()
	specOnce.Do(func() {
		specChecker, specErr = specconform.Load(specPath)
	})
	if specErr != nil {
		t.Fatalf("loading %s: %v", specPath, specErr)
	}
	return specChecker.Doc, specChecker
}

// conformsToSpec wraps a server so that every response it writes for an
// operation in the spec is validated against that operation.
func conformsToSpec(t *testing.T, h http.Handler) http.Handler {
	t.Helper()
	_, checker := loadSpec(t)
	var mu sync.Mutex
	reported := map[string]bool{}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)

		if problem := checker.Problem(r, rec.Code, rec.Header(), rec.Body.Bytes()); problem != "" {
			mu.Lock()
			if !reported[problem] {
				reported[problem] = true
				t.Errorf("openapi.yaml: %s", problem)
			}
			mu.Unlock()
		}

		for k, v := range rec.Header() {
			w.Header()[k] = v
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(rec.Body.Bytes())
	})
}

// Both directions: an operation the server does not route is a promise the
// API does not keep, and a route the spec leaves out is one the website's
// generated client cannot call.
func TestSpecCoversEveryRoute(t *testing.T) {
	doc, _ := loadSpec(t)

	store, err := transit.NewStore(transit.DefaultBoardingWaitPolicy())
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	cfg := config.Config{Port: "8080", SessionTTL: time.Hour, WorkerToken: workerToken}
	deps := newStubDeps()
	_, patterns := routes(cfg, store, deps, &routing.FakePublisher{}, compile.NewRunner(deps, cfg.BoardingWait, nil), logger.Discard(), nil, nil)

	var routed []string
	for _, p := range patterns {
		method, path, found := strings.Cut(p, " ")
		if !found {
			t.Errorf("route %q has no method; the spec cannot describe it", p)
			continue
		}
		routed = append(routed, method+" "+path)
	}

	var specified []string
	for path, item := range doc.Paths.Map() {
		for method := range item.Operations() {
			specified = append(specified, method+" "+path)
		}
	}

	for _, r := range routed {
		if !slices.Contains(specified, r) {
			t.Errorf("%s is routed but not in %s", r, specPath)
		}
	}
	for _, s := range specified {
		if !slices.Contains(routed, s) {
			t.Errorf("%s is in %s but not routed", s, specPath)
		}
	}
}
