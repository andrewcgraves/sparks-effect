#!/usr/bin/env bash
# Fails when a value that lives in more than one file has drifted between its
# copies: the golangci-lint version, each Go service's Go version (go.mod
# against its Dockerfile), the Squawk version, and the API's and worker's path
# lists (ci.yml's filter, the publish job's `Resolve the image commit` step,
# and the release workflow). Every value is read from the files that hold it,
# so a bump only ever touches those files.
#
#   scripts/check-pins.sh        # or: make lint-repo
set -euo pipefail
cd "$(dirname "$0")/.."

wf=.github/workflows
status=0

# same NAME SOURCE VALUE [SOURCE VALUE]...
# Passes when every VALUE is non-empty and equal to the first.
same() {
  local name=$1 first=${3-} ok=1 report="" copies=$(($# / 2))
  shift
  [ $# -gt 0 ] || ok=0
  while [ $# -gt 0 ]; do
    report+="          $1: ${2:-<not found>}"$'\n'
    if [ -z "$2" ] || [ "$2" != "$first" ]; then ok=0; fi
    shift 2
  done
  if [ "$ok" -eq 1 ]; then
    printf '  ok    %s: %s (%d copies)\n' "$name" "$first" "$copies"
  else
    printf '  FAIL  %s differs:\n%s' "$name" "$report"
    status=1
  fi
}

# Reads "SOURCE VALUE" lines and appends each pair to the array `args`.
pairs() {
  local src val
  while read -r src val; do args+=("$src" "$val"); done
}

# The version given to every golangci-lint-action step, or an empty value for
# a step that gives none.
lint_action_versions() {
  awk 'FNR == 1 && src { print src; src = "" }
       /uses: golangci\/golangci-lint-action@/ { src = FILENAME ":" FNR; next }
       src && $1 == "version:" { print src, $2; src = "" }
       src && /^[[:space:]]*- / { print src; src = "" }
       END { if (src) print src }' "$wf"/*.yml
}

args=()
for svc in api worker; do
  args+=("$svc/Makefile" "$(sed -n 's/^GOLANGCI_LINT_VERSION := //p' "$svc/Makefile")")
done
pairs < <(lint_action_versions)
same "golangci-lint version" ${args[@]+"${args[@]}"}

for svc in api worker; do
  args=()
  pairs < <(awk '/^FROM golang:/ { split($2, ref, /[:-]/); print FILENAME ":" FNR, ref[2] }' "$svc/Dockerfile")
  for mod in $(git ls-files "$svc" | grep '/go\.mod$'); do
    args+=("$mod" "$(awk '$1 == "go" { print $2; exit }' "$mod")")
  done
  same "Go version for $svc/" ${args[@]+"${args[@]}"}
done

# shellcheck disable=SC2016 # ${SQUAWK_VERSION:-...} is the text sed matches.
same "Squawk version" \
  "$wf/ci.yml" "$(sed -n 's/^ *SQUAWK_VERSION: *"\([^"]*\)".*/\1/p' "$wf/ci.yml")" \
  api/scripts/lint-migrations.sh "$(sed -n 's/^SQUAWK_VERSION="${SQUAWK_VERSION:-\([^}]*\)}"$/\1/p' api/scripts/lint-migrations.sh)"

# ci.yml's paths-filter entries for one filter, as git pathspecs: `api/**` is
# `api`.
filter_paths() {
  awk -v name="$1" '
    $0 ~ "^          +" name ":$" { f = 1; next }
    f && /^ *#/ { next }
    f && /^ *- / { v = $2; gsub(/\047/, "", v); sub(/\/\*\*$/, "", v); print v; next }
    f { exit }' "$wf/ci.yml"
}

# The paths after `--` of the file's first `git rev-list ... --first-parent`.
rev_list_paths() {
  awk '/git rev-list -1 --first-parent .* -- \\$/ { f = 1; next }
       f { v = $1; sub(/\)"$/, "", v); if (v != "\\") print v; if ($0 ~ /\)"$/) exit }' "$1"
}

joined() { sort | tr '\n' ' ' | sed 's/ $//'; }

for svc in api worker; do
  same "$svc path list" \
    "$wf/ci.yml (filter $svc)" "$(filter_paths "$svc" | joined)" \
    "$wf/$svc.yml" "$(rev_list_paths "$wf/$svc.yml" | joined)" \
    "$wf/$svc-release.yml" "$(rev_list_paths "$wf/$svc-release.yml" | joined)"
done

if [ "$status" -ne 0 ]; then
  echo
  echo "check-pins: a value above differs between its copies; change them together" >&2
fi
exit "$status"
