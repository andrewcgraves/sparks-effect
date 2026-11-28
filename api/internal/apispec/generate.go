package apispec

// The types in apispec.gen.go are generated from the OpenAPI spec. Edit the
// spec, run `make generate`, and commit both; CI's generate-check fails when
// the two disagree.
//go:generate go tool oapi-codegen -config oapi-codegen.yaml -o apispec.gen.go ../../openapi.yaml
