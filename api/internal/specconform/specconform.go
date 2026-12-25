package specconform

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
	"github.com/getkin/kin-openapi/routers/gorillamux"
)

// Shared by the server tests, which hold every response they provoke to the
// spec, and by cmd/specproxy, which holds a running API's live responses to it
// (`make verify`). One copy, so the two cannot disagree on what conforming means.
type Checker struct {
	Doc    *openapi3.T
	router routers.Router
}

func Load(path string) (*Checker, error) {
	loader := openapi3.NewLoader()
	doc, err := loader.LoadFromFile(path)
	if err != nil {
		return nil, err
	}
	if err := doc.Validate(loader.Context); err != nil {
		return nil, err
	}
	closeObjectSchemas(doc)
	router, err := gorillamux.NewRouter(doc)
	if err != nil {
		return nil, err
	}
	return &Checker{Doc: doc, router: router}, nil
}

// The spec leaves additionalProperties unset, so generated types and readers
// stay lenient. The check here is stricter than that: a field the API sends
// and the spec does not list is a field the website's generated types would
// not have, so every object that lists its properties is closed for the check.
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

func (c *Checker) Specified(r *http.Request) bool {
	_, _, err := c.router.FindRoute(r)
	return err == nil
}

// Problem returns "" when the response conforms, or when the spec has no
// operation for the request: TestSpecCoversEveryRoute is what holds the spec
// to the route table. Request bodies are not checked, since tests send
// malformed ones on purpose. body is the response body as sent, gzipped or not.
func (c *Checker) Problem(r *http.Request, status int, header http.Header, body []byte) string {
	if r.Method == http.MethodHead || r.Method == http.MethodOptions {
		return ""
	}
	route, params, err := c.router.FindRoute(r)
	if err != nil {
		return ""
	}
	if header.Get("Content-Encoding") == "gzip" {
		zr, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			return fmt.Sprintf("%s %s: answered %d with a body that is not gzip: %v", r.Method, route.Path, status, err)
		}
		body, err = io.ReadAll(zr)
		if err != nil {
			return fmt.Sprintf("%s %s: answered %d with a truncated gzip body: %v", r.Method, route.Path, status, err)
		}
	}
	input := &openapi3filter.ResponseValidationInput{
		RequestValidationInput: &openapi3filter.RequestValidationInput{
			Request:    r,
			PathParams: params,
			Route:      route,
			Options:    &openapi3filter.Options{ExcludeRequestBody: true},
		},
		Status: status,
		Header: header,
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
			r.Method, route.Path, route.Operation.OperationID, status, err)
	}
	return ""
}
