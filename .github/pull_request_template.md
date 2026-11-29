## Summary

## How it was checked

## Checklist

- [ ] `make prepush` passed.
- [ ] Contract fixtures changed on both sides, in `api/` and `worker/`. N/A if no fixture was touched.
- [ ] Ran `make generate` and committed `api/openapi.yaml` with both generated files, and `website/src/api/` follows any new types. N/A if the spec did not change.
- [ ] No migration drops or renames anything the live API still reads, and a file that drops or renames carries `-- migration: contract`. N/A if no migrations.
- [ ] Nothing copied from `kustomize-config`.
