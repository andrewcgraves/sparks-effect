import type { components, operations } from './openapi.gen'

// The API's schemas, generated from api/openapi.yaml by `make generate` into
// openapi.gen.ts. The site's own API types are built from these, so a field the
// spec renames, drops or retypes fails the typecheck instead of the page.
export type Schemas = components['schemas']

// The JSON body an operation takes, for the requests the spec describes inline
// rather than as a named schema.
export type RequestBody<Op extends keyof operations> = operations[Op] extends {
  requestBody?: { content: { 'application/json': infer Body } }
}
  ? Body
  : never

type Simplify<T> = { [K in keyof T]: T[K] } & {}

// A schema with some fields typed tighter than the spec types them, for what
// the site relies on and the spec does not promise: an array the Go side may
// send as null but the site reads as a list, a free string the site reads as
// one of a few values. Each narrowed type must still be assignable to the
// spec's, and every narrowed field must exist in it, so the spec stays the
// upper bound and a spec change still reaches the site.
export type Narrow<T, N extends { [K in keyof N]: K extends keyof T ? T[K] : never }> = Simplify<
  Omit<T, keyof N> & N
>
