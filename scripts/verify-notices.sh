#!/usr/bin/env bash
# Supervisor host only. Runs scenario 13 on a fresh project with no outage.
set -euo pipefail

if [[ $# -gt 1 ]]; then
  echo "Usage: $0 [ph-serving-<unique-run-id>]" >&2
  exit 2
fi

project=${1:-ph-serving-n13-$(date -u +%Y%m%d%H%M%S)-$$}
exec bash "$(dirname "$0")/verify-serving.sh" "$project" notices
