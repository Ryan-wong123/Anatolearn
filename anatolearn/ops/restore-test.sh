#!/bin/sh
# Proves a backup is restorable: downloads the newest dump from S3, restores it into a throwaway database and prints row counts.
# Run from the anatolearn folder:
#   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm --entrypoint sh backup /ops/restore-test.sh
set -eu
: "${S3_BUCKET:?}"; PREFIX="${S3_PREFIX:+$S3_PREFIX/}"
latest="$(aws s3 ls "s3://$S3_BUCKET/${PREFIX}backups/" | awk '{print $4}' | sort | tail -n 1)"
[ -n "$latest" ] || { echo "No backups found" >&2; exit 1; }
# A failed backup leaves the older dumps in place, and restoring one of those would report success. Refuse a dump older than twice the
# backup interval (MAX_BACKUP_AGE_HOURS overrides the limit).
max_age=$(( ${MAX_BACKUP_AGE_HOURS:-$(( ${BACKUP_INTERVAL_HOURS:-24} * 2 ))} * 3600 ))
stamp="$(aws s3 ls "s3://$S3_BUCKET/${PREFIX}backups/$latest" | awk '{print $1" "$2}' | head -n 1)"
taken="$(date -d "$stamp" +%s 2>/dev/null || true)"
[ -n "$taken" ] || { echo "Cannot read the age of $latest" >&2; exit 1; }
age=$(( $(date +%s) - taken ))
[ "$age" -le "$max_age" ] || { echo "Newest backup $latest is $((age / 3600)) hours old (limit $((max_age / 3600))): the latest backup did not run or failed" >&2; exit 1; }
echo "Restoring $latest"
aws s3 cp "s3://$S3_BUCKET/${PREFIX}backups/$latest" /tmp/restore.dump --only-show-errors
target="restore_test_$(date +%s)"
createdb "$target"
trap 'dropdb --if-exists "$target"' EXIT
pg_restore --no-owner --exit-on-error --dbname="$target" /tmp/restore.dump
psql -XAt -d "$target" -c "SELECT 'users', count(*) FROM users UNION ALL SELECT 'models', count(*) FROM models UNION ALL SELECT 'videos', count(*) FROM videos UNION ALL SELECT 'quizzes', count(*) FROM quizzes UNION ALL SELECT 'attempts', count(*) FROM quiz_attempts"
echo "Restore test passed"
