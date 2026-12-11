#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=${1:?backup or verify}
name=${2:?snapshot name}
[[ $name =~ ^snapshot-[0-9]{8}-[0-9]{6}$ ]] || { echo 'Invalid snapshot name' >&2; exit 1; }
# BACKUP_DIR and ASSET_DIR default to the container paths; the tests point them at temporary folders.
snapshot=${BACKUP_DIR:-/backups}/$name
assets=${ASSET_DIR:-/assets}
counts="SELECT json_build_object('users',(SELECT count(*) FROM users),'models',(SELECT count(*) FROM models),'videos',(SELECT count(*) FROM videos),'quizzes',(SELECT count(*) FROM quizzes),'resources',(SELECT count(*) FROM resources),'attempts',(SELECT count(*) FROM quiz_attempts));"
if [[ $mode == backup ]]; then
  mkdir "$snapshot"
  pg_dump --format=custom --no-owner --file="$snapshot/database.dump"
  tar -C "$assets" -czf "$snapshot/assets.tar.gz" .
  (cd "$assets" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum) > "$snapshot/assets.sha256"
  psql -XAt -v ON_ERROR_STOP=1 -c "$counts" > "$snapshot/counts.json"
  (cd "$snapshot" && sha256sum database.dump assets.tar.gz assets.sha256 counts.json > SHA256SUMS)
  echo "Snapshot saved: $name"
elif [[ $mode == verify ]]; then
  (cd "$snapshot" && sha256sum -c SHA256SUMS)
  # A snapshot can be verified more than once. Each run gets its own folder and database (restored-assets, restored-assets-2, ...);
  # nothing existing is ever replaced.
  run=''; n=1
  while [[ -e "$snapshot/restored-assets$run" || -n $(psql -XAt -d postgres -c "SELECT 1 FROM pg_database WHERE datname = 'restore_${name//-/_}${run//-/_}'") ]]; do
    n=$((n + 1)); run=-$n
  done
  target=restore_${name//-/_}${run//-/_}
  restored=$snapshot/restored-assets$run
  mkdir "$restored"
  createdb "$target"
  pg_restore --exit-on-error --no-owner --dbname="$target" "$snapshot/database.dump"
  tar -C "$restored" -xzf "$snapshot/assets.tar.gz"
  (cd "$restored" && sha256sum -c ../assets.sha256)
  psql -XAt -v ON_ERROR_STOP=1 -d "$target" -c "$counts" > "$snapshot/restored-counts$run.json"
  cmp "$snapshot/counts.json" "$snapshot/restored-counts$run.json"
  echo "Verified isolated restore: database=$target assets=$restored"
else
  echo 'Expected backup or verify' >&2; exit 1
fi
