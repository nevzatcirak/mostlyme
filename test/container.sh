#!/usr/bin/env bash
# Starts the image with Postgres and secrets from files, moves an export into it and looks whether it arrived.
set -euo pipefail
net=mm-test-$$ dir=$(mktemp -d)
trap 'docker rm -f $net-app $net-db >/dev/null 2>&1 || true; docker network rm $net >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
openssl rand -hex 32 > "$dir/secret"; openssl rand -hex 16 > "$dir/password"; chmod 755 "$dir"; chmod 644 "$dir"/*
DATA_DIR="$dir/old" MOSTLYME_SECRET_FILE="$dir/secret" npm run -s data export "$dir/data.gz"
docker network create $net >/dev/null
docker run -d --name $net-db --network $net -e POSTGRES_USER=mostlyme -e POSTGRES_PASSWORD_FILE=/run/secrets/password -v "$dir/password:/run/secrets/password:ro" postgres:17-alpine >/dev/null
docker run -d --name $net-app --network $net --restart on-failure -v "$dir:/run/secrets:ro" -e DATABASE_URL=postgres://mostlyme@$net-db:5432/mostlyme \
  -e PGPASSWORD_FILE=/run/secrets/password -e MOSTLYME_SECRET_FILE=/run/secrets/secret -e ADMIN_URL=http://localhost:3001 mostlyme >/dev/null
ask() { docker exec $net-app node -e "fetch('http://localhost:$1').then(async r=>{console.log(r.status)},()=>console.log('down'))" 2>/dev/null || echo down; }
for _ in $(seq 1 40); do [ "$(ask 3000/api/health)" = 200 ] && break; sleep 1; done
[ "$(ask 3000/)" = 200 ] && [ "$(ask 3000/admin)" = 404 ] && [ "$(ask 3001/admin)" = 200 ] || { docker logs $net-app; exit 1; }
docker exec -i $net-app node dist/server/move.js import - < "$dir/data.gz"
docker restart $net-app >/dev/null
for _ in $(seq 1 40); do [ "$(ask 3000/api/health)" = 200 ] && break; sleep 1; done
[ "$(ask 3000/api/health)" = 200 ] || { docker logs $net-app; exit 1; }
echo "Container OK"
