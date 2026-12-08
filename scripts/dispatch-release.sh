#!/usr/bin/env bash
set -euo pipefail

tag_name="${1:?Expected a release tag}"
repo="${GH_REPO:?Expected a GitHub repository}"

release="$(gh api --method POST "repos/$repo/actions/workflows/release.yml/dispatches" \
  --raw-field ref=main \
  --raw-field "inputs[tag_name]=$tag_name" \
  --field return_run_details=true \
  --jq '[.workflow_run_id, .html_url] | @tsv')"
IFS=$'\t' read -r run_id run_url <<< "$release"
if [[ ! "$run_id" =~ ^[0-9]+$ || -z "$run_url" ]]; then
  echo "GitHub did not return a workflow run for $tag_name." >&2
  exit 1
fi

echo "Release workflow: $run_url" >> "$GITHUB_STEP_SUMMARY"
gh run watch "$run_id" --repo "$repo" --exit-status
