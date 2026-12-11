const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// T061 (SC-010, NFR-15, NFR-26 to NFR-28): the backup scripts in ops/. snapshot.sh backs up and verifies, and verification can be run
// again on the same snapshot; each kind of tampering (database dump, assets archive, counts file, counts file with regenerated hashes)
// makes it fail; restore-test.sh restores the newest dump and refuses one older than twice the backup interval. Runs the real scripts
// against the test database with a stand-in `aws` (a folder is the bucket). Needs PostgreSQL client tools and a role that may create
// databases; skipped otherwise.
const ops = path.join(__dirname, '..', '..', 'ops');
const url = new URL(process.env.DATABASE_URL || 'postgres://anatolearn:password@localhost:5432/anatolearn');
const pg = { PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-scripts-'));
const dirs = { BACKUP_DIR: path.join(tmp, 'backups'), ASSET_DIR: path.join(tmp, 'assets'), BUCKET_DIR: path.join(tmp, 'bucket') };
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dirs.ASSET_DIR, 'a.txt'), 'asset one');
fs.mkdirSync(path.join(dirs.ASSET_DIR, 'models'));
fs.writeFileSync(path.join(dirs.ASSET_DIR, 'models', 'b.bin'), Buffer.alloc(2048, 7));

// Stand-in aws: `s3 ls s3://bucket/key-or-prefix` and `s3 cp src dst`, with the bucket mapped to a folder.
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'aws'), `#!/usr/bin/env bash
map() { echo "$BUCKET_DIR/\${1#s3://}"; }
[ "$1" = s3 ] || exit 2
case "$2" in
  ls) target=$(map "$3"); if [ -d "$target" ]; then list=$(ls "$target"); base="$target"; else list=$(basename "$target"); base=$(dirname "$target"); fi
      for f in $list; do [ -f "$base/$f" ] || continue; printf '%s %10d %s\\n' "$(date -d "@$(stat -c %Y "$base/$f")" '+%F %T')" "$(stat -c %s "$base/$f")" "$f"; done ;;
  cp) src=$3; dst=$4; case "$src" in s3://*) src=$(map "$src");; esac; case "$dst" in s3://*) dst=$(map "$dst"); mkdir -p "$(dirname "$dst")";; esac; cp "$src" "$dst" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
const env = { ...process.env, ...pg, ...dirs, PATH: `${bin}:${process.env.PATH}`, S3_BUCKET: 'bucket', S3_PREFIX: 'site' };
const run = (script, args = [], extra = {}) => spawnSync(script.endsWith('.sh') ? 'bash' : 'sh', [path.join(ops, script), ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
const psql = (sql, db = pg.PGDATABASE) => spawnSync('psql', ['-XAt', '-d', db, '-c', sql], { env, encoding: 'utf8' });
const tools = ['psql', 'pg_dump', 'pg_restore', 'createdb', 'dropdb'].every((t) => spawnSync(t, ['--version']).status === 0);
const canCreate = tools && psql('SELECT rolcreatedb OR rolsuper FROM pg_roles WHERE rolname = current_user').stdout.trim() === 't';
const skip = canCreate ? false : 'needs PostgreSQL client tools and a role that can create databases';
let counter = 0;
const nextName = () => { counter += 1; return `snapshot-20261211-0${String(counter).padStart(5, '0')}`; };   // 20261211-0000NN
const created = new Set();
const snapshot = (name) => path.join(dirs.BACKUP_DIR, name);
const backup = () => { const name = nextName(); const result = run('snapshot.sh', ['backup', name]); assert.equal(result.status, 0, result.stderr); return name; };
const verify = (name) => { const result = run('snapshot.sh', ['verify', name]); const m = /database=(\S+)/.exec(result.stdout); if (m) created.add(m[1]); return result; };
after(() => {
  for (const db of created) spawnSync('dropdb', ['--if-exists', db], { env });
  for (const db of (psql("SELECT datname FROM pg_database WHERE datname LIKE 'restore\\_test\\_%' OR datname LIKE 'restore\\_snapshot\\_20261211\\_0%'").stdout || '').split('\n').filter(Boolean)) spawnSync('dropdb', ['--if-exists', db], { env });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const copyOf = (name) => { const copy = nextName(); fs.cpSync(snapshot(name), snapshot(copy), { recursive: true }); return copy; };
const flip = (file, offset) => { const fd = fs.openSync(file, 'r+'); const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, offset); b[0] ^= 0xff; fs.writeSync(fd, b, 0, 1, offset); fs.closeSync(fd); };

test('a snapshot verifies, and can be verified again without replacing anything', { skip }, () => {
  const name = backup();
  const first = verify(name);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /Verified isolated restore: database=restore_snapshot_\d{8}_\d{6} assets=.*restored-assets$/m);
  const second = verify(name);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /database=restore_snapshot_\d{8}_\d{6}_2 assets=.*restored-assets-2$/m);
  const third = verify(name);
  assert.equal(third.status, 0, third.stderr);
  assert.match(third.stdout, /_3 assets=.*restored-assets-3$/m);
  assert.ok(fs.existsSync(path.join(snapshot(name), 'restored-assets', 'a.txt')), 'the first restored folder is still there');
  assert.equal(fs.readFileSync(path.join(snapshot(name), 'counts.json'), 'utf8'), fs.readFileSync(path.join(snapshot(name), 'restored-counts-2.json'), 'utf8'));
});

test('tampering with any part of a snapshot makes verification fail', { skip }, () => {
  const good = backup();
  const cases = {
    'database dump': (dir) => flip(path.join(dir, 'database.dump'), 40),
    'assets archive': (dir) => flip(path.join(dir, 'assets.tar.gz'), 30),
    'counts file': (dir) => fs.writeFileSync(path.join(dir, 'counts.json'), fs.readFileSync(path.join(dir, 'counts.json'), 'utf8').replace(/"models" : \d+/, '"models" : 99999')),
  };
  for (const [what, tamper] of Object.entries(cases)) {
    const copy = copyOf(good); tamper(snapshot(copy));
    const result = verify(copy);
    assert.notEqual(result.status, 0, `${what}: verification passed on a tampered snapshot`);
    assert.match(result.stdout + result.stderr, /FAILED|did NOT match/, what);
  }
  // Hashes regenerated after editing the counts: only the comparison with the restored database can catch it.
  const copy = copyOf(good), dir = snapshot(copy);
  fs.writeFileSync(path.join(dir, 'counts.json'), fs.readFileSync(path.join(dir, 'counts.json'), 'utf8').replace(/"models" : \d+/, '"models" : 99999'));
  const sums = spawnSync('bash', ['-c', 'sha256sum database.dump assets.tar.gz assets.sha256 counts.json > SHA256SUMS'], { cwd: dir });
  assert.equal(sums.status, 0);
  const result = verify(copy);
  assert.notEqual(result.status, 0, 'a counts file that no longer matches the restored database was accepted');
  assert.match(result.stdout + result.stderr, /differ/);
});

const putDump = (ageHours) => {
  const dir = path.join(dirs.BUCKET_DIR, 'bucket', 'site', 'backups'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'db-20261211T000000Z.dump');
  const dump = spawnSync('pg_dump', ['--format=custom', '--no-owner', `--file=${file}`], { env });
  assert.equal(dump.status, 0, dump.stderr.toString());
  const when = new Date(Date.now() - ageHours * 3600 * 1000); fs.utimesSync(file, when, when);
};
test('restore-test restores a fresh dump and refuses one older than twice the backup interval', { skip }, () => {
  putDump(1);
  const fresh = run('restore-test.sh');
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /Restore test passed/);
  putDump(49);
  const stale = run('restore-test.sh');
  assert.notEqual(stale.status, 0, 'a 49-hour-old dump was restored and reported as a pass');
  assert.match(stale.stderr, /49 hours old \(limit 48\)/);
  assert.doesNotMatch(stale.stdout, /Restore test passed/);
  putDump(49);
  assert.equal(run('restore-test.sh', [], { BACKUP_INTERVAL_HOURS: '48' }).status, 0, 'the limit follows BACKUP_INTERVAL_HOURS');
  fs.rmSync(path.join(dirs.BUCKET_DIR, 'bucket', 'site', 'backups'), { recursive: true });
  const none = run('restore-test.sh');
  assert.notEqual(none.status, 0); assert.match(none.stderr, /No backups found/);
});
