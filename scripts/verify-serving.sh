#!/usr/bin/env bash
# Supervisor host only. Starts and stops one fresh, portless Compose project.
set -euo pipefail
cd "$(dirname "$0")/.."

project=${1:-}
mode=${2:-outage}
if [[ ! "$project" =~ ^ph-serving-[a-z0-9][a-z0-9-]*$ ]] ||
  [[ "$mode" != outage && "$mode" != notices ]] || [[ $# -gt 2 ]]; then
  echo "Usage: $0 ph-serving-<unique-run-id> [outage|notices]" >&2
  exit 2
fi

# Refuse an existing project even if every container is stopped or gone.
containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
volumes=$(docker volume ls -q --filter "label=com.docker.compose.project=$project")
networks=$(docker network ls -q --filter "label=com.docker.compose.project=$project")
volume_names=$(docker volume ls -q)
network_names=$(docker network ls --format '{{.Name}}')
if [[ -n "$containers$volumes$networks" ]] ||
  grep -Fxq -e "${project}_pg" -e "${project}_rabbit" -e "${project}_objects" <<< "$volume_names" ||
  grep -Fxq "${project}_default" <<< "$network_names"; then
  echo "Compose project $project already has state. Choose a fresh name." >&2
  exit 1
fi

evidence_dir="$PWD/docs/evidence/serving-host/$project"
mkdir -p "$(dirname "$evidence_dir")"
mkdir "$evidence_dir"

# Drain the log before returning, preserving the run's status if logging also fails.
set +e
(
set -e
git rev-parse HEAD | tee "$evidence_dir/git-sha.txt"
git --no-optional-locks status --porcelain > "$evidence_dir/git-status.txt"
cat > "$evidence_dir/compose.verify.yaml" <<'YAML'
services:
  admissions:
    ports: !reset []
  credentials:
    ports: !reset []
  credentials-qr:
    ports: !reset []
  assessment:
    ports: !reset []
  serving:
    ports: !reset []
  delivery:
    ports: !reset []
  notice-simulator:
    ports: !reset []
  web:
    ports: !reset []
YAML

export PARIKSHAHUB_IMAGE="parikshahub-local:$project"
compose=(docker compose --project-name "$project" -f compose.yaml -f "$evidence_dir/compose.verify.yaml")
services=(assessment assessment-consumer assessment-relay ingest-worker score-worker normalise-worker publication-worker)
evidence_env=(-v "$evidence_dir:/evidence" -e "SCENARIO12_PROJECT=$project" -e SCENARIO12_EVIDENCE=/evidence/scenario12-prepared.json)
finish() {
  local status=$? cleanup_failed=0
  trap - EXIT
  if ! "${compose[@]}" logs --no-color --timestamps > "$evidence_dir/services.log" 2>&1; then cleanup_failed=1; fi
  if ! "${compose[@]}" stop; then cleanup_failed=1; fi
  if (( status == 0 )); then status=$cleanup_failed; fi
  printf 'Project %s stopped with data retained. Evidence directory %s\n' "$project" "$evidence_dir"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" config --quiet
"${compose[@]}" up --build -d --wait --wait-timeout 240
if [[ "$mode" == notices ]]; then
  "${compose[@]}" run --rm --no-deps -T tools npm run scenario -- all
  "${compose[@]}" run --rm --no-deps -T "${evidence_env[@]}" tools npm run scenario -- 12 prepare
  "${compose[@]}" run --rm --no-deps -T tools npm run scenario -- 13
  exit
fi

"${compose[@]}" run --rm --no-deps tools npm run check
"${compose[@]}" run --rm --no-deps tools npm test
"${compose[@]}" run --rm --no-deps \
  -e NOTICE_TEST_DATABASE_URL=postgres://delivery:local-delivery@postgres:5432/delivery \
  tools npm run test:integration
"${compose[@]}" run --rm --no-deps tools npm run build
"${compose[@]}" run --rm --no-deps tools npm run scenario -- all

running_services=$("${compose[@]}" ps --status running --services)
for service in "${services[@]}"; do
  if ! grep -Fxq "$service" <<< "$running_services"; then
    echo "Assessment service is missing or down before the outage: $service" >&2
    exit 1
  fi
done

"${compose[@]}" run --rm --no-deps "${evidence_env[@]}" tools npm run scenario -- 12 prepare
"${compose[@]}" stop "${services[@]}"
"${compose[@]}" ps --all --format json > "$evidence_dir/scenario12-service-state.log"
"${compose[@]}" run --rm --no-deps "${evidence_env[@]}" \
  -e SCENARIO12_STOP_STATE=/evidence/scenario12-service-state.log tools npm run scenario -- 12 verify-down
"${compose[@]}" run --rm --no-deps "${evidence_env[@]}" \
  -e EXPECT_SCORING_DOWN=1 -e RESULTS_URL=http://serving:3004/result \
  -e LOAD_SECONDS="${LOAD_SECONDS:-10}" -e CONCURRENCY="${CONCURRENCY:-1,10,25,50,100,200}" \
  tools npm run load | tee "$evidence_dir/scenario12-load.log"
) 2>&1 | tee "$evidence_dir/run.log"
statuses=("${PIPESTATUS[@]}")
status=${statuses[0]}
if (( status == 0 )); then status=${statuses[1]}; fi
if ! printf '%s\n' "$status" > "$evidence_dir/exit-code.txt" && (( status == 0 )); then status=1; fi
exit "$status"
