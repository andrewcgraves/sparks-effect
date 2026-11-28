package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
	"github.com/getkin/kin-openapi/routers/gorillamux"

	"github.com/andrewcgraves/sparks-effect-api/internal/compile"
	"github.com/andrewcgraves/sparks-effect-api/internal/config"
	"github.com/andrewcgraves/sparks-effect-api/internal/logger"
	"github.com/andrewcgraves/sparks-effect-api/internal/routing"
	"github.com/andrewcgraves/sparks-effect-api/internal/transit"
)

// The contract the website's types are generated from (SPA-575). It is only
// worth that if it says what the API really answers, so every response the
// server tests provoke is checked against it below.
const specPath = "../../openapi.yaml"

var (
	specOnce   sync.Once
	specDoc    *openapi3.T
	specRouter routers.Router
	specErr    error
)

func loadSpec(t *testing.T) (*openapi3.T, routers.Router) {
	t.Helper()
	specOnce.Do(func() {
		loader := openapi3.NewLoader()
		specDoc, specErr = loader.LoadFromFile(specPath)
		if specErr != nil {
			return
		}
		if specErr = specDoc.Validate(loader.Context); specErr != nil {
			return
		}
		closeObjectSchemas(specDoc)
		specRouter, specErr = gorillamux.NewRouter(specDoc)
	})
	if specErr != nil {
		t.Fatalf("loading %s: %v", specPath, specErr)
	}
	return specDoc, specRouter
}

// The spec leaves additionalProperties unset, so generated types and readers
// stay lenient. The check here is stricter than that: a field the API sends
// and the spec does not list is a field the website's generated types would
// not have, so every object that lists its properties is closed for the test.
func closeObjectSchemas(doc *openapi3.T) {
	seen := map[*openapi3.Schema]bool{}
	var walk func(ref *openapi3.SchemaRef)
	walk = func(ref *openapi3.SchemaRef) {
		if ref == nil || ref.Value == nil || seen[ref.Value] {
			return
		}
		s := ref.Value
		seen[s] = true
		if len(s.Properties) > 0 && s.AdditionalProperties.Has == nil && s.AdditionalProperties.Schema == nil {
			s.AdditionalProperties = openapi3.AdditionalProperties{Has: openapi3.Ptr(false)}
		}
		for _, p := range s.Properties {
			walk(p)
		}
		walk(s.Items)
		walk(s.AdditionalProperties.Schema)
		for _, group := range []openapi3.SchemaRefs{s.OneOf, s.AnyOf, s.AllOf} {
			for _, sub := range group {
				walk(sub)
			}
		}
	}
	for _, ref := range doc.Components.Schemas {
		walk(ref)
	}
	walkResponses := func(responses map[string]*openapi3.ResponseRef) {
		for _, resp := range responses {
			if resp == nil || resp.Value == nil {
				continue
			}
			for _, media := range resp.Value.Content {
				walk(media.Schema)
			}
		}
	}
	walkResponses(doc.Components.Responses)
	for _, item := range doc.Paths.Map() {
		for _, op := range item.Operations() {
			walkResponses(op.Responses.Map())
		}
	}
}

// conformsToSpec wraps a server so that every response it writes for an
// operation in the spec is validated against that operation. Request bodies
// are not checked: tests send malformed ones on purpose. A request the spec
// has no operation for is let through unchecked; TestSpecCoversEveryRoute is
// what holds the spec to the route table.
func conformsToSpec(t *testing.T, h http.Handler) http.Handler {
	t.Helper()
	_, router := loadSpec(t)
	var mu sync.Mutex
	reported := map[string]bool{}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)

		if problem := specProblem(r, rec, router); problem != "" {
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

func specProblem(r *http.Request, rec *httptest.ResponseRecorder, router routers.Router) string {
	if r.Method == http.MethodHead || r.Method == http.MethodOptions {
		return ""
	}
	route, params, err := router.FindRoute(r)
	if err != nil {
		return ""
	}
	body := rec.Body.Bytes()
	if rec.Header().Get("Content-Encoding") == "gzip" {
		zr, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			return fmt.Sprintf("%s %s: answered %d with a body that is not gzip: %v", r.Method, route.Path, rec.Code, err)
		}
		body, err = io.ReadAll(zr)
		if err != nil {
			return fmt.Sprintf("%s %s: answered %d with a truncated gzip body: %v", r.Method, route.Path, rec.Code, err)
		}
	}
	input := &openapi3filter.ResponseValidationInput{
		RequestValidationInput: &openapi3filter.RequestValidationInput{
			Request:    r,
			PathParams: params,
			Route:      route,
			Options:    &openapi3filter.Options{ExcludeRequestBody: true},
		},
		Status: rec.Code,
		Header: rec.Header(),
		Options: &openapi3filter.Options{
			IncludeResponseStatus: true,
			MultiError:            true,
		},
	}
	input.SetBodyBytes(body)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := openapi3filter.ValidateResponse(ctx, input); err != nil {
		return fmt.Sprintf("%s %s (%s) answered %d, which the spec does not allow: %v",
			r.Method, route.Path, route.Operation.OperationID, rec.Code, err)
	}
	return ""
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
