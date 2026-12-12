#!/usr/bin/env bash
# Lints the API's goose migrations with Squawk (SPA-574). The rules are under
# "Migrations" in api/CLAUDE.md.
#
#   api/scripts/lint-migrations.sh [file...]   lint these files
#   api/scripts/lint-migrations.sh             lint what this branch adds or changes
#   api/scripts/lint-migrations.sh --self-test check the linter against testdata
#
# Files are paths from the repository root. With none, the script lints the
# migrations added or modified since this branch left origin/main, so the
# migrations that predate the lint are never re-linted. CI passes the files
# the push or pull request added or modified.
#
# For each file only the `-- +goose Up` half is linted: a Down half undoes an
# expand, so it is destructive by design and would always fail. A file whose
# Up half has a `-- migration: contract` line may drop or rename tables and
# columns; every other rule still applies to it.
set -euo pipefail

# Mirrored in SQUAWK_VERSION in .github/workflows/ci.yml. Bump them together.
SQUAWK_VERSION="${SQUAWK_VERSION:-2.72.0}"
MIGRATIONS_DIR=api/internal/persistence/postgres/migrations
CONFIG=api/.squawk.toml
TESTDATA=api/scripts/testdata/lint-migrations
# `--exclude` replaces excluded_rules in the config, so the config's two rules
# are repeated before the four a contract file may break.
CONTRACT_EXCLUDE="require-lock-timeout,require-statement-timeout,ban-drop-column,ban-drop-table,renaming-column,renaming-table"

cd "$(dirname "$0")/../.."

if command -v squawk >/dev/null 2>&1; then
  squawk=(squawk)
else
  squawk=(npx --yes "squawk-cli@${SQUAWK_VERSION}")
fi

# lint_file FILE prints the file's kind and Squawk's findings, and fails when
# Squawk finds anything.
lint_file() {
  local file=$1 up kind=expand
  local args=(--config "$CONFIG" --reporter tty --stdin-filepath "$file")
  up=$(awk '/^-- \+goose Down/ { exit } { print }' "$file")
  if grep -qiE '^-- \+goose NO TRANSACTION' <<<"$up"; then
    args+=(--no-assume-in-transaction)
  else
    args+=(--assume-in-transaction)
  fi
  if grep -qiE '^-- migration: contract[[:space:]]*$' <<<"$up"; then
    kind=contract
    args+=("--exclude=${CONTRACT_EXCLUDE}")
  fi
  echo "==> $file ($kind)"
  "${squawk[@]}" "${args[@]}" <<<"$up"
}

# Each fixture's name says what the lint must do with it: pass_*.sql must
# pass and fail_*.sql must fail.
if [ "${1:-}" = "--self-test" ]; then
  wrong=0
  for file in "$TESTDATA"/*.sql; do
    want=${file##*/}
    want=${want%%_*}
    if lint_file "$file" >/dev/null 2>&1; then got=pass; else got=fail; fi
    if [ "$got" = "$want" ]; then
      echo "ok    $file ($got)"
    else
      echo "WRONG $file: want $want, got $got"
      wrong=1
    fi
  done
  exit "$wrong"
fi

if [ "$#" -eq 0 ]; then
  if ! git rev-parse --verify --quiet origin/main >/dev/null; then
    echo "lint-migrations: no origin/main to compare with; run git fetch origin main, or pass the files" >&2
    exit 1
  fi
  base=$(git merge-base origin/main HEAD 2>/dev/null || echo origin/main)
  # A read loop, not mapfile: macOS ships bash 3.2, which has no mapfile.
  files=()
  while IFS= read -r file; do
    files+=("$file")
  done < <(
    {
      git diff --name-only --diff-filter=AM "$base" -- "$MIGRATIONS_DIR/*.sql"
      git ls-files --others --exclude-standard -- "$MIGRATIONS_DIR/*.sql"
    } | sort -u
  )
  set -- ${files[@]+"${files[@]}"}
fi

if [ "$#" -eq 0 ]; then
  echo "No migration added or changed, nothing to lint."
  exit 0
fi

failed=0
for file in "$@"; do
  lint_file "$file" || failed=1
done

if [ "$failed" -ne 0 ]; then
  echo
  echo "Migration lint failed. A migration only adds what the live API can"
  echo "ignore. A drop or rename goes in a later file of its own, marked with a"
  echo "'-- migration: contract' line, once nothing live reads the old shape."
  echo "A rule that is wrong for one statement takes a '-- squawk-ignore <rule>'"
  echo "line above it, with the reason in the file's header."
  exit 1
fi
