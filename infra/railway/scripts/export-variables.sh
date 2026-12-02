#!/usr/bin/env bash
# Writes values.auto.tfvars.json: the current value of every variable listed
# in variable-names.json, read from Railway. Terraform loads that file on its
# own; .gitignore keeps it out of git.
#
# Values are read unrendered, so a reference such as ${{Postgres.DATABASE_URL}}
# is kept as a reference and Terraform writes it back the same way.
#
# Usage, from infra/railway:
#   RAILWAY_TOKEN=... scripts/export-variables.sh
#
# Needs an account or workspace token (see README.md), curl and jq. It only
# reads from Railway.

set -euo pipefail

cd "$(dirname "$0")/.."

: "${RAILWAY_TOKEN:?RAILWAY_TOKEN is not set. See README.md.}"
api="${RAILWAY_GRAPHQL_URL:-https://backboard.railway.com/graphql/v2}"
project_id="80a8d788-742e-4dc1-9722-dabcc1757bbd"
names_file="variable-names.json"
out_file="values.auto.tfvars.json"

for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "$tool is required." >&2; exit 1; }
done

# gql QUERY [VARIABLES_JSON]: runs one query and prints .data, or fails with
# Railway's error.
gql() {
  local body response
  body=$(jq -n --arg q "$1" --argjson v "${2:-{\}}" '{query: $q, variables: $v}')
  response=$(curl -sS --fail-with-body "$api" \
    -H "Authorization: Bearer $RAILWAY_TOKEN" \
    -H 'Content-Type: application/json' \
    --data-binary @- <<<"$body")
  if jq -e '.errors' >/dev/null <<<"$response"; then
    jq -r '.errors[].message' <<<"$response" >&2
    exit 1
  fi
  jq '.data' <<<"$response"
}

project=$(gql 'query($id: String!) {
  project(id: $id) {
    services { edges { node { id name } } }
    environments { edges { node { id name } } }
  }
}' "$(jq -n --arg id "$project_id" '{id: $id}')")

service_ids=$(jq '.project.services.edges | map({(.node.name): .node.id}) | add' <<<"$project")
environment_ids=$(jq '.project.environments.edges | map({(.node.name): .node.id}) | add' <<<"$project")

variables_query='query($projectId: String!, $environmentId: String!, $serviceId: String) {
  variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId, unrendered: true)
}'

# variables ENV [SERVICE]: prints that environment's variables as a JSON
# object, for one service or, with no service, the shared ones.
variables() {
  local env_id service_id=null
  env_id=$(jq -r --arg e "$1" '.[$e] // empty' <<<"$environment_ids")
  [[ -n $env_id ]] || { echo "No environment named $1 in Railway." >&2; exit 1; }
  if [[ $# -gt 1 ]]; then
    service_id=$(jq --arg s "$2" '.[$s] // empty' <<<"$service_ids")
    [[ -n $service_id ]] || { echo "No service named $2 in Railway." >&2; exit 1; }
  fi
  gql "$variables_query" "$(jq -n --arg p "$project_id" --arg e "$env_id" --argjson s "$service_id" \
    '{projectId: $p, environmentId: $e, serviceId: $s}')" | jq '.variables'
}

service_values='{}'
while IFS=$'\t' read -r env service; do
  wanted=$(jq --arg e "$env" --arg s "$service" '.services[$e][$s]' "$names_file")
  values=$(variables "$env" "$service" | jq --argjson names "$wanted" 'with_entries(select(.key | IN($names[])))')
  service_values=$(jq --arg e "$env" --arg s "$service" --argjson v "$values" '.[$e][$s] = $v' <<<"$service_values")
done < <(jq -r '.services | to_entries[] | .key as $e | .value | keys[] | [$e, .] | @tsv' "$names_file")

shared_values='{}'
while read -r env; do
  wanted=$(jq --arg e "$env" '.shared[$e]' "$names_file")
  values=$(variables "$env" | jq --argjson names "$wanted" 'with_entries(select(.key | IN($names[])))')
  shared_values=$(jq --arg e "$env" --argjson v "$values" '.[$e] = $v' <<<"$shared_values")
done < <(jq -r '.shared | keys[]' "$names_file")

# Names listed in variable-names.json that Railway does not have. Terraform
# would create them, so say which before anyone plans.
missing=$(jq -r --argjson sv "$service_values" --argjson sh "$shared_values" '
  [ (.services | to_entries[] | .key as $e | .value | to_entries[] | .key as $s
      | .value[] | select($sv[$e][$s][.] == null) | "\($e)/\($s)/\(.)"),
    (.shared | to_entries[] | .key as $e
      | .value[] | select($sh[$e][.] == null) | "\($e)/\(.)") ] | .[]' "$names_file")

umask 077
tmp=$(mktemp "$out_file.XXXXXX")
trap 'rm -f "$tmp"' EXIT
jq -n --argjson sv "$service_values" --argjson sh "$shared_values" \
  '{service_variable_values: $sv, shared_variable_values: $sh}' >"$tmp"
mv "$tmp" "$out_file"

echo "Wrote $out_file. It holds secrets: keep it out of git, chat and shared drives."
if [[ -n $missing ]]; then
  echo "Listed in $names_file but not set in Railway (a plan would fail on these):" >&2
  sed 's/^/  /' <<<"$missing" >&2
fi
