#!/bin/sh
set -eu
docker compose run --rm tools npm run check
docker compose run --rm tools npm test
docker compose run --rm tools npm run test:integration
docker compose run --rm tools npm run build
docker compose run --rm tools npm run scenario -- all
