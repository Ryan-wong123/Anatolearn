# Deployment Guide: AWS EC2 + S3

Everything needed to take AnatoLearn from a fresh AWS account to a running, monitored HTTPS site. The checklist and steps 1-15 describe a single EC2 instance running Docker Compose. To run on Kubernetes instead, see "Kubernetes (optional alternative to EC2 + Compose)" near the end of this guide.

## Architecture

```
Browser --HTTPS--> Caddy (80/443, auto certificate)
                     -> nginx (serves built React app, proxies /api and asset paths)
                          -> Node API --> Postgres (container, volume on EC2 disk; runtime role has DML rights only)
                                     |--> ClamAV (every upload is virus-scanned before it reaches S3)
                                     \--> S3 (private bucket; API streams files after access checks)
backup container --> nightly pg_dump --> S3 backups/        CloudWatch: logs, alarms, uptime check
```

- Teacher and administrator accounts sign in with a password **and** a code from an authenticator app (two-factor authentication, enforced by `MFA_REQUIRED`; see step 11).
- Only Caddy is exposed to the internet. Postgres, ClamAV, the API and nginx are internal to the Docker network.
- The S3 bucket is private. The API checks login, role, programme and publish state. With `STORAGE_DRIVER=s3` it then returns a short-lived presigned link for one object and the browser will fetch models, videos and captions directly from S3, which needs a bucket CORS rule and a Content-Security-Policy entry; downloads stay API-streamed. See `specs/001-anatolearn-platform/plan.md`, "Decision: S3 delivery path". Downloads stay API-streamed. The local driver and legacy glTF companion files keep API streaming.
- AWS credentials come from the EC2 **instance role**. Never put access keys in files.
- See `docs/Security.md` for the full list of security controls.

## Checklist

- [ ] 1. Choose a region and a domain name
- [ ] 2. Create the S3 bucket
- [ ] 3. Create the IAM policy, role and instance profile
- [ ] 4. Create the security group
- [ ] 5. Launch the EC2 instance and attach an Elastic IP
- [ ] 6. Set the instance metadata hop limit to 2
- [ ] 7. Point DNS at the Elastic IP
- [ ] 8. Install Docker on the instance
- [ ] 9. Clone the repo and create `.env.production`
- [ ] 10. Start the stack
- [ ] 11. Create the first administrator account and enrol it in two-factor authentication
- [ ] 12. Verify content, uploads and the virus scanner
- [ ] 13. Check backups and run a restore test
- [ ] 14. Set up CloudWatch logs and alarms
- [ ] 15. Complete the privacy notice and terms, and switch on the GitHub security features

Commands below use the AWS CLI. Everything can also be done in the AWS console. Replace the placeholders in `UPPER_CASE`.

```bash
export AWS_REGION=ap-southeast-1        # your region
export BUCKET=anatolearn-assets-YOURNAME # bucket names are globally unique
export DOMAIN=anatolearn.example.com
```

---

## 1. Prerequisites

- An AWS account and the AWS CLI configured (`aws configure`) with permission to manage S3, IAM, EC2, CloudWatch, SNS and Route 53.
- A domain name you can edit DNS for (Route 53 or any registrar).
- Decide a **teacher invite code** and the email domains allowed to register (step 9).
- Every teacher and administrator needs a phone with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy or similar). The instance clock must be correct: codes are time-based, so keep NTP on (Ubuntu 24.04 and Amazon Linux 2023 do by default).

## 2. S3 bucket

```bash
aws s3api create-bucket --bucket $BUCKET --region $AWS_REGION \
  --create-bucket-configuration LocationConstraint=$AWS_REGION
# (in us-east-1 omit --create-bucket-configuration)

# Keep the bucket private
aws s3api put-public-access-block --bucket $BUCKET \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# Encrypt at rest and keep old versions so deleted or overwritten files can be recovered
aws s3api put-bucket-encryption --bucket $BUCKET \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-versioning --bucket $BUCKET --versioning-configuration Status=Enabled
```

Add a CORS rule so browsers can fetch models, videos and captions straight from the bucket through presigned links (`GET /api/assets/link`). Replace the origin with your site origin:

```bash
aws s3api put-bucket-cors --bucket $BUCKET --cors-configuration '{"CORSRules":[{"AllowedOrigins":["https://anatolearn.example.com"],"AllowedMethods":["GET","HEAD"],"AllowedHeaders":["Range"],"ExposeHeaders":["Content-Range","Accept-Ranges","Content-Length","Content-Type"],"MaxAgeSeconds":3000}]}'
```

The bucket stays private (block public access remains on); the link carries the permission. The web tier's Content-Security-Policy must also allow the bucket origin: set it in `anatolearn/ops/nginx-asset-origin.conf` (Docker/EC2) or `anatolearn/k8s/overlays/production/nginx-asset-origin.conf` (Kubernetes), e.g. `https://BUCKET.s3.REGION.amazonaws.com`. Tested against MinIO (origin gating only; MinIO has no per-bucket CORS API) but the rule above is not yet verified on real S3 (task T045). The web tier's policy also needs `'wasm-unsafe-eval'` in `script-src` (already in `anatolearn/ops/nginx.conf`) so the viewer can decode compressed model copies; keep it if you replace that file. Optional: set `S3_PREFIX` (e.g. `prod`) to share one bucket between environments. Lifecycle rules for backups are added in step 13.

## 3. IAM role for the instance

```bash
cat > policy.json <<POLICY
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::$BUCKET/*" },
    { "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::$BUCKET" },
    { "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"],
      "Resource": "arn:aws:logs:*:*:log-group:/anatolearn/*" }
  ]
}
POLICY
cat > trust.json <<'TRUST'
{ "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Principal": { "Service": "ec2.amazonaws.com" }, "Action": "sts:AssumeRole" }] }
TRUST

aws iam create-policy --policy-name anatolearn-app --policy-document file://policy.json
aws iam create-role --role-name anatolearn-ec2 --assume-role-policy-document file://trust.json
aws iam attach-role-policy --role-name anatolearn-ec2 \
  --policy-arn arn:aws:iam::ACCOUNT_ID:policy/anatolearn-app
# Memory and disk metrics for step 14
aws iam attach-role-policy --role-name anatolearn-ec2 \
  --policy-arn arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy
aws iam create-instance-profile --instance-profile-name anatolearn-ec2
aws iam add-role-to-instance-profile --instance-profile-name anatolearn-ec2 --role-name anatolearn-ec2
```

`s3:ListBucket` is only needed by the backup restore test. The logs statement lets Docker ship container logs to CloudWatch.

## 4. Security group

Create it in your VPC (console: EC2 -> Security Groups, or CLI):

| Port | Source | Purpose |
|---|---|---|
| 80 | 0.0.0.0/0 | HTTP (certificate issuance + redirect to HTTPS) |
| 443 | 0.0.0.0/0 | HTTPS |
| 22 | **your IP only** | SSH |

Do **not** open 5432, 5000 or 8080.

```bash
SG=$(aws ec2 create-security-group --group-name anatolearn --description "AnatoLearn" --vpc-id VPC_ID --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id $SG --protocol tcp --port 80  --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id $SG --protocol tcp --port 443 --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id $SG --protocol tcp --port 22  --cidr YOUR_IP/32
```

## 5. Launch the EC2 instance

- AMI: Ubuntu 24.04 LTS (or Amazon Linux 2023).
- Type: **`t3.large` (8 GB RAM) recommended.** ClamAV alone uses 1.5-2 GB and the frontend build needs about 2 GB. On a `t3.medium` it works with 2 GB of swap. On smaller instances remove the `clamav` service from `docker-compose.prod.yml`, delete its `depends_on` entry and the `CLAMAV_*` settings (uploads are then validated but not virus-scanned).
- Storage: 30 GB gp3 or more (database, Docker images, ClamAV signatures, upload staging).
- Key pair: create or select one for SSH.
- Security group: the one from step 4. IAM instance profile: `anatolearn-ec2`.

Then allocate and attach an Elastic IP so the address survives restarts:

```bash
ALLOC=$(aws ec2 allocate-address --query AllocationId --output text)
aws ec2 associate-address --instance-id i-INSTANCE_ID --allocation-id $ALLOC
```

## 6. Instance metadata hop limit (required for Docker)

Containers get the role's credentials through the instance metadata service. With the default hop limit of 1 they cannot reach it, and S3 calls fail with "Could not load credentials".

```bash
aws ec2 modify-instance-metadata-options --instance-id i-INSTANCE_ID \
  --http-tokens required --http-put-response-hop-limit 2 --http-endpoint enabled
```

## 7. DNS

Create an **A record** for `$DOMAIN` pointing to the Elastic IP. Wait until `dig +short $DOMAIN` returns that IP. Caddy cannot get a certificate until this resolves and ports 80/443 are open.

## 8. Install Docker on the instance

```bash
ssh -i KEY.pem ubuntu@$DOMAIN

# Ubuntu
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
docker compose version   # confirm the compose plugin is present

# Optional swap (needed on t3.medium)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Automatic OS security updates
sudo apt-get install -y unattended-upgrades
```

## 9. Get the code and configure

```bash
git clone https://github.com/ryan-wong123/itp-team-12.git
cd itp-team-12/anatolearn
git checkout BRANCH_TO_DEPLOY
cp .env.production.example .env.production
nano .env.production
chmod 600 .env.production
```

| Variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | Owner password, used by migrations and backups: `openssl rand -hex 24` (avoid `@ / :` characters, they appear in connection URLs) |
| `APP_DB_PASSWORD` | Password for the least-privilege role the API runs as: `openssl rand -hex 24`. Only read when the database volume is first created |
| `JWT_SECRET` | `openssl rand -base64 48` (the API refuses to start if shorter than 32 characters) |
| `TEACHER_INVITE_CODE` | A code you share only with teachers; they enter it on the Register page |
| `ALLOWED_EMAIL_DOMAINS` | Optional but strongly recommended. Comma-separated email domains allowed to register, e.g. `school.edu,students.school.edu`. Stops strangers creating accounts |
| `SITE_DOMAIN` / `FRONTEND_ORIGINS` | `anatolearn.example.com` (no `https://`) and `https://anatolearn.example.com` (no trailing slash; comma-separate several) |
| `AWS_REGION`, `S3_BUCKET`, `S3_PREFIX` | Storage location (prefix optional) |
| `MODEL_OPTIMIZE`, `MODEL_OPTIMIZE_MAX_MB`, `MODEL_OPTIMIZE_TIMEOUT_MS` | Optional. A compressed viewing copy of each uploaded GLB is built in the background (`false` turns it off; largest model optimised, default 100 MB; time limit, default 120000 ms). After upgrading run `npm run optimize:models` once to build copies for existing models. Copies count towards storage quotas |
| `ASSET_URL_TTL_SECONDS`, `ASSET_VIDEO_URL_TTL_SECONDS` | Optional. Lifetime of presigned links for models and captions (default 120) and for video (default 900). Values are limited to 10-3600 seconds; invalid values stop the API starting. A link copied within its lifetime works until it expires |
| `CLAMAV_REQUIRED` | `true` (default) rejects uploads while the scanner is down; `false` lets them through with a log warning |
| `UPLOAD_QUOTA_MB_PER_USER` / `UPLOAD_QUOTA_MB_TOTAL` | Storage limits in megabytes for uploaded models, videos and resources: per teacher (default 5120, 5 GB) and for the whole site (default 51200, 50 GB). `0` means unlimited. Size the site limit to your S3 budget and the teacher limit to how much one person needs. A teacher over their limit gets a clear message and can free space by deleting content. Teachers see their usage on their Profile page |
| `DOWNLOAD_EMBED_MAX_MB` | Optional (default 100). The largest GLB, in MB, that is rewritten in memory to embed labels on download; larger ones are sent as uploaded |
| `UPLOAD_DOCX_MAX_UNCOMPRESSED_MB` / `UPLOAD_USDZ_MAX_UNCOMPRESSED_MB` | Optional. The most a `.docx` (default 300) or `.usdz` (default 1024) archive may expand to when opened. Larger files are rejected as possible zip bombs |
| `SESSION_IDLE_MINUTES_STAFF` / `SESSION_IDLE_MINUTES_STUDENT` | Minutes without any request after which a session stops working (5 to 1440). Defaults 120 for teachers and administrators and 480 for students; the 24 hour absolute limit always applies. Anyone can also end all their sessions from Profile -> Signed-in devices |
| `MFA_REQUIRED` | `true` (the default in `docker-compose.prod.yml`) forces every teacher and administrator to set up two-factor authentication before they can use the site, and stops them turning it off. `false` makes it optional |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_NAME` | Optional. The passkey relying-party ID (default: the hostname of the first `FRONTEND_ORIGINS` entry) and the name shown in the browser prompt. Do not change the ID after people have registered passkeys |
| `IMAGE_MAX_DIMENSION`, `IMAGE_MAX_MEGAPIXELS` | Optional. Largest photo (resource images and model thumbnails) accepted: pixels on a side (default 8000) and total megapixels (default 40) |
| `MFA_ENCRYPTION_KEY` | **Set this before anyone enrols**: `openssl rand -hex 32` (at least 32 characters). It encrypts the stored authenticator secrets. If left empty the key is derived from `JWT_SECRET`. Back it up with the rest of `.env.production`, and never change it afterwards (see "Two-factor authentication" below) |
| `BACKUP_INTERVAL_HOURS` | Database backup frequency, default 24 |

Keep `.env.production` out of git (it is already ignored). CI scans the whole git history for committed secrets.

**Startup checks.** The API validates its configuration when it starts and refuses to run if something is unsafe. It prints every problem at once, for example:

```
Invalid configuration:
 - JWT_SECRET looks like a placeholder or has too little variety; generate one with: openssl rand -base64 48
 - FRONTEND_ORIGINS "http://anatolearn.example.com" must use https in production
```

It stops for: a `JWT_SECRET` that is under 32 characters, a placeholder (`changeme`, `secret`, `dev-only...`) or has fewer than 10 distinct characters; `FRONTEND_ORIGINS` that is not a bare `https://` origin (no path, no trailing slash, no wildcard, not localhost); and a `MFA_ENCRYPTION_KEY` under 32 characters. It only warns (look for `WARNING:` in `docker compose logs backend`) when `MFA_REQUIRED` is not `true`, `MFA_ENCRYPTION_KEY` is empty, `ALLOWED_EMAIL_DOMAINS` is empty, the invite code is under 12 characters, ClamAV is off or not required, `TRUST_PROXY` is missing, rate limiting or audit logging is disabled, or the API connects to Postgres as a superuser. Treat warnings as a to-do list.

## 10. Start the stack

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml ps          # all services "running"/"healthy"
docker compose -f docker-compose.prod.yml logs -f backend caddy
```

On first start:
- Postgres creates the owner role and the `anatolearn_app` runtime role (`ops/postgres-init`).
- The API applies any pending database migrations (`backend/sql/*.sql`, tracked in `schema_migrations`) before it starts listening. A failed migration stops startup with the file name in the log, so a broken deploy never serves half-migrated data.
- ClamAV downloads its virus signatures, which takes 2-5 minutes; the API waits for it to report healthy.
- Visit `https://$DOMAIN`. The first load may take a minute while Caddy obtains the certificate.
- Check `docker compose -f docker-compose.prod.yml logs backend | grep WARNING`. A clean production setup prints no warnings.
- Caddy sends `Strict-Transport-Security: max-age=31536000` (one year). Once a browser has visited, it refuses plain HTTP for this domain for that long, so only use a domain you will serve over HTTPS. It deliberately omits `includeSubDomains` and `preload`; add them to `ops/Caddyfile` only if every subdomain of the parent domain is HTTPS-only. Check it with `curl -sI https://$DOMAIN | grep -i strict-transport`.

## 11. Create the first administrator account

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec \
  -e ADMIN_PASSWORD='A-strong-password-1' backend \
  node scripts/create-admin.js "Admin Name" admin@example.com
```

The administrator password must be **at least 12 characters** (up to 72 bytes) with an uppercase letter and a number, must not be a common password (`Password1`, `Welcome2024`, `P@ssw0rd!` and similar are refused) and must not contain the name or email address. Four unrelated words and a number, such as `Blue-Tractor-Lamp-7`, work well. The script prints the reason if it refuses. The same rules apply to every password set in the app: students need 8 characters, teachers and administrators 12. Existing accounts are not forced to change a password that was set before this rule, so ask staff to update short ones from their Profile page. **Do not skip the next part.**

### Two-factor authentication

With `MFA_REQUIRED=true` the first administrator is sent to the **Profile** page straight after signing in and cannot use anything else until two-factor authentication is set up:

1. Under *Two-factor authentication* choose **Set up**, enter the password, and scan the QR code with an authenticator app (or type the key in manually).
2. Enter the 6-digit code to turn it on.
3. Save the **10 recovery codes** shown (a password manager is ideal). Each works once, they are shown only now, and they are the way back in if the phone is lost.

From then on every sign-in asks for a code (or a recovery code). Wrong codes count towards the same 5-attempt lockout as wrong passwords, and a code can only be used once.

- **Passkeys (optional, recommended):** on the same Profile page choose **Add a passkey**, enter the password, and follow the browser's prompt (fingerprint, face, screen lock or a security key). Register at least two (for example a laptop and a security key). After the password, sign-in then offers **Use a passkey** instead of a code. Passkeys only work on the real site: set `FRONTEND_ORIGINS` to the exact public https origin (as step 9 requires) and, if people reach the site on a different hostname than that origin's, set `WEBAUTHN_RP_ID` to the site's domain (no scheme or port, for example `anatolearn.example.com`). **Changing the domain or `WEBAUTHN_RP_ID` afterwards makes every registered passkey stop working**, and people must register them again. Passkeys need https (localhost is allowed for development). A passkey-only account has no recovery codes; an administrator resets it with **Users -> Reset 2FA**.
- **Create a second administrator now and enrol it.** An administrator who loses their phone and recovery codes can only be reset by *another* administrator (**Users -> Reset 2FA**). Administrators cannot reset themselves. If you have only one, use the database fix under Troubleshooting.
- **Teachers** are enrolled the same way: the first time they sign in after `MFA_REQUIRED` is on, they are taken to their Profile to set it up. Students are never asked.
- **Lost phone:** an administrator opens **Users**, clicks **Reset 2FA** on that person (this signs them out everywhere), and the person signs in with their password and enrols again. Recovery codes can be regenerated on the Profile page (password and a current code needed).
- **Never change `MFA_ENCRYPTION_KEY`** (or, if it is empty, `JWT_SECRET`) after people have enrolled. Their stored secrets can no longer be decrypted and every one of them has to be reset. If you must rotate it, plan to reset everyone.
- Scripts and integrations that sign in as a teacher or administrator cannot use the two-step sign-in. Use a student-level account, or enrol the account first and use its session. Running the script for an existing email promotes that account to administrator (and signs it out everywhere); leave `ADMIN_PASSWORD` unset to keep its current password. Administrators have no learning pages: they only manage accounts and read the audit log. Teachers register themselves with the invite code, or an administrator creates them under **Users**. From then on administrators manage accounts (disable, unlock, reset passwords, change roles) in the app; teachers cannot.

## 12. Content and verification

Production starts empty: only the four programmes are created. The demo rows used in development (`backend/seed/demo.sql`) are **never** loaded in production and `npm run seed:demo` refuses to run when `NODE_ENV=production`. Teachers add real content through the site.

To migrate files from an older local deployment, sync its folders keeping the same paths and then insert the matching database rows:

```bash
for d in models videos captions resources thumbnails; do
  aws s3 sync public/$d s3://$BUCKET/PREFIX/$d
done
```

Smoke test:
1. `curl -s https://$DOMAIN/api/health` returns `{"status":"ok"}`.
2. Sign in as the administrator. Open **Users -> Audit log** and confirm your sign-in is listed.
3. Upload a model, a video (with a `.vtt` caption) and a resource. Watch the upload progress bar and confirm the objects appear: `aws s3 ls s3://$BUCKET/PREFIX/ --recursive`.
4. Test the scanner end to end with the harmless EICAR test string. Save this single line as `eicar.pdf` and try to upload it as a library resource; it must be rejected as flagged by the virus scanner:
   `X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`
5. Register a student (the email domain must be allowed). Confirm they see only published content for their programme, that video seeking works, and that `curl -I https://$DOMAIN/videos/FILE.mp4` without a session returns 401.
6. Post an announcement as a teacher and check the student sees the bell badge.
7. Two-factor authentication: sign out and back in as the administrator. After the password you must get the *Two-step verification* prompt. A wrong code is refused, a correct one signs you in, and the same code is refused if you try to reuse it on a second sign-in within 30 seconds.
8. Sign in as a new teacher who has not enrolled: they must land on the Profile page and every other page must send them back until they finish setup. A student must go straight to the dashboard.
9. Upload checks: rename a text file to `video.mp4` and try to upload it as a video. It must be rejected with "The file contents do not match an MP4 or WebM video".
10. `curl -sI https://$DOMAIN | grep -i strict-transport` shows `max-age=31536000`.

## 13. Backups and restore test

- **Files:** S3 versioning (step 2) protects against accidental deletes.
- **Database:** the `backup` container runs `pg_dump` every `BACKUP_INTERVAL_HOURS` (default 24, first run at start-up) and uploads to `s3://$BUCKET/PREFIX/backups/db-<timestamp>.dump`. Its container health turns unhealthy if no backup succeeded in twice the interval.
- **Retention:** expire old dumps and old file versions with a lifecycle rule (set `BACKUP_PREFIX` to your `S3_PREFIX` plus a slash, or leave it empty):

```bash
BACKUP_PREFIX=""
cat > lifecycle.json <<RULES
{ "Rules": [
  { "ID": "expire-db-backups", "Status": "Enabled", "Filter": { "Prefix": "${BACKUP_PREFIX}backups/" }, "Expiration": { "Days": 35 } },
  { "ID": "expire-old-versions", "Status": "Enabled", "Filter": {}, "NoncurrentVersionExpiration": { "NoncurrentDays": 60 } }
] }
RULES
aws s3api put-bucket-lifecycle-configuration --bucket $BUCKET --lifecycle-configuration file://lifecycle.json
```

- **Prove it works:** restore the newest backup into a throwaway database and print row counts. Do this once after setup and then monthly:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm --entrypoint sh backup /ops/restore-test.sh
```

- **Real restore:** stop the API, restore into the postgres container as the owner (`pg_restore --clean --no-owner -d anatolearn <file>`), start the API.
- Consider RDS for PostgreSQL instead of the container for point-in-time recovery: change `DATABASE_URL` and `MIGRATION_DATABASE_URL`, create the `anatolearn_app` role there with the SQL in `ops/postgres-init/10-app-role.sh`, and remove the `postgres` service.
- Keep `.env.production` somewhere safe; losing `JWT_SECRET` only logs users out, but the database passwords are needed to recover.

## 14. Monitoring and alerts

**Logs.** The API prints one JSON line per request (method, path without query string, status, duration, user id, IP, request id) and errors at `"level":"error"`. To ship all container logs to CloudWatch Logs, start the stack with the override file (needs the IAM statement from step 3):

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloudwatch.yml --env-file .env.production up -d
```

**Alarms and uptime check.** The script creates an SNS email topic, alarms for EC2 status, CPU, application errors, memory, disk and missing backups, and a Route 53 health check on `/api/health`:

```bash
cd ops/cloudwatch
INSTANCE_ID=i-XXXX ALERT_EMAIL=you@example.com DOMAIN=$DOMAIN AWS_REGION=$AWS_REGION ./setup-alarms.sh
```

**Security alarms.** The same script also creates alarms from the security events the API writes to the log (one `{"msg":"security_event"}` line per failed sign-in, wrong two-factor code, lockout, recovery-code use, password or two-factor reset, with ids and IPs only, never names or emails). They need the logs to reach CloudWatch (the override file above) and notify the same email topic:

| Alarm | Fires when | What to do |
|---|---|---|
| `anatolearn-mfa-failures` | 5 or more wrong two-factor codes in 5 minutes | Someone has a staff password. Find the account in **Users -> Audit log** (`auth.mfa_failed`), contact the owner and reset their password |
| `anatolearn-account-lockouts` | 3 or more accounts locked in 15 minutes | Password guessing is under way. Check the IPs, and block them at the security group or Caddy if one source dominates |
| `anatolearn-login-failures` | 25 or more failed sign-ins in 5 minutes | Credential stuffing, or a broken client or script |
| `anatolearn-mfa-reset` | Two-factor reset by an administrator or turned off by the user | Confirm with the account owner that it was them |
| `anatolearn-mfa-recovery-used` | A recovery code was used to sign in | Confirm it was the account owner, who should then generate new codes |
| `anatolearn-password-reset` | An administrator reset someone's password | Confirm it was intended |

The thresholds suit a small school. To change one, edit the numbers on the `event_alarm` lines in `ops/cloudwatch/setup-alarms.sh` and run it again. The script is safe to re-run (alarms and metric filters are updated in place), but it creates another Route 53 health check each time, so delete the old one in the Route 53 console afterwards, and only re-run it when you need to. Security event logging is on in production by default; set `LOG_SECURITY_EVENTS=false` to turn it off, or `true` to enable it elsewhere. For a quick look without an alarm use Logs Insights: `filter msg = "security_event" | stats count() by action, bin(1h)`.

Confirm the two SNS subscription emails (one per region). For the memory and disk alarms install the CloudWatch agent on the instance and load the supplied config:

```bash
sudo apt-get install -y amazon-cloudwatch-agent   # or download the package from AWS
sudo amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:$PWD/amazon-cloudwatch-agent.json
```

Useful Logs Insights queries on `/anatolearn/production`:
- Server errors: `fields @timestamp, status, path, ms | filter status >= 500 | sort @timestamp desc`
- Traffic by status: `filter msg = "request" | stats count() by status`

The in-app audit trail (Users -> Audit log) covers who did what; the log group covers how the service behaved.

## 15. Before launch

- Complete the **Privacy notice** and **Terms of use** pages (`anatolearn/src/pages/Privacy.tsx`, `Terms.tsx`) with your institution's contact details and policies, and have them reviewed. Registration requires consent to both.
- Decide who the administrators are (keep at least two, both enrolled in two-factor authentication), remove unused teacher accounts, and agree how often the audit log is reviewed. Tell staff before enabling `MFA_REQUIRED`: on their next page load they are held on the Profile page until they set up.
- Turn on the GitHub security features for the repository (Settings):
  - **Code security -> Code scanning**: the workflow `.github/workflows/codeql.yml` runs CodeQL on every pull request, on `main` and weekly, and reports to the Security tab. On a **private** repository this needs GitHub Advanced Security; without it the upload step fails. On a public repository it is free.
  - **Code security -> Secret scanning and push protection**: blocks pushes that contain known token formats. The CI job `Secret scan` (gitleaks, config in `.gitleaks.toml`) scans the full history on every pull request as a second layer.
  - **Dependabot alerts** (already configured for weekly updates in `.github/dependabot.yml`).
  - **Branches -> Branch protection for `main`**: require pull requests and the checks `Backend tests`, `Frontend lint, tests and build`, `Dependency audit`, `Secret scan`, `Image vulnerability scan` and `Analyze JavaScript and TypeScript` before merging. (The third-party image report is informational and should not be required.)
- If CodeQL or the secret scan reports a real secret, treat it as leaked: rotate it first (see Security notes), then remove it from the code. Deleting it from a later commit does not remove it from history.

---

## Updating the site

```bash
cd itp-team-12/anatolearn
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Database changes are automatic: every new numbered file in `backend/sql` (e.g. `015_something.sql`) is applied once, inside a transaction, when the API starts, and recorded in `schema_migrations`. Never edit a file that has already been applied; add a new one. The runner needs the owner role, so keep `MIGRATION_DATABASE_URL` set. Run migrations manually with `docker compose -f docker-compose.prod.yml exec backend node src/migrate.js`. While the API restarts users see a friendly "being updated" page.

### Upgrading an existing deployment to this version

- **Deleting content now deletes its files.** Files left behind by earlier deletions still sit in storage (and count against nothing, but cost space). After deploying, list them and then remove them from the backend container (a snapshot or S3 versioning keeps a way back):

  ```bash
  docker compose -f docker-compose.prod.yml exec backend npm run cleanup:orphans                 # dry run: counts and sizes only
  docker compose -f docker-compose.prod.yml exec backend npm run cleanup:orphans -- --delete     # remove them
  ```
  Files newer than 24 hours are skipped (an upload may be in progress); change it with `--min-age-hours N`. Always read the dry-run list before `--delete`.

- **Content ownership (migration `020_content_owner.sql`)** is applied automatically. From now on a teacher can change, delete, publish or grade only what they created, and sees quiz attempts, answer keys and dashboard figures only for their own quizzes. Content that exists today has no recorded owner, so it is **unclaimed**: any teacher can still change it until it is claimed. After the first deploy:
  1. Ask each teacher to open their pages and press **Claim** under the items that are theirs (every unclaimed item shows "No owner yet" with a Claim button), or
  2. As an administrator open **Users -> Assign unclaimed content** and give all of it to one teacher, then use **Transfer content** on that teacher's row to hand parts on if needed (it moves everything one teacher owns to another, so it suits whole handovers rather than splitting).
  Check afterwards that nothing is left: in the database `SELECT count(*) FROM quizzes WHERE owner_id IS NULL;` (and the same for `models`, `videos`, `resources`, `question_bank`).
- **Passkeys (migration `022_passkeys.sql`)** are applied automatically and need nothing else, provided `FRONTEND_ORIGINS` is the real public origin. Nobody has a passkey until they add one on their Profile page. Photos above 8000 pixels on a side (or 40 megapixels) are now refused on upload; raise `IMAGE_MAX_DIMENSION` / `IMAGE_MAX_MEGAPIXELS` if your teachers legitimately upload larger ones.
- **Upload limits (migration `021_upload_sizes.sql`)** add storage quotas (defaults 5 GB per teacher, 50 GB for the site) and a zip-expansion check for `.docx` and `.usdz` uploads. Existing files have no recorded size, so they count as 0 until you run the backfill once after deploying, otherwise the limits ignore everything uploaded before the upgrade:
  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.production exec backend npm run backfill:sizes
  ```
  It measures every stored file (local disk or S3), only touches rows still at 0, can be re-run safely, and prints how many rows it updated or could not find. Check the result against reality: a teacher who already uses more than the per-teacher limit will be unable to upload until they delete something or you raise `UPLOAD_QUOTA_MB_PER_USER`.
- Teachers' draft (unpublished) content is now private to its owner; other teachers can still see published content but cannot change it. Dashboards and the quiz results lists are limited to the teacher's own quizzes.
- When you delete a teacher, their content is kept but becomes unclaimed. **Transfer their content first** (Users -> Transfer content) if it should stay protected.
- Session idle timeout (migration `019_session_idle.sql`): everyone signed in at deploy time keeps their session, which then ends after 2 hours (staff) or 8 hours (students) of inactivity. Set `SESSION_IDLE_MINUTES_STAFF` and `_STUDENT` to change that.
- CloudWatch security alarms are new: re-run `ops/cloudwatch/setup-alarms.sh` once to create them (see step 14).

- **Two-factor authentication (migration `018_mfa.sql`)** is applied automatically. The compose file now defaults `MFA_REQUIRED` to `true`, so as soon as the new version starts, every teacher and administrator, **including those already signed in**, is held on the Profile page until they enrol. To give staff a grace period, set `MFA_REQUIRED=false` in `.env.production` for the first deploy (enrolment stays available on the Profile page), then switch it to `true` once they have enrolled. Set `MFA_ENCRYPTION_KEY` before the first person enrols.
- The startup checks above are stricter than before. A weak or placeholder `JWT_SECRET`, or `FRONTEND_ORIGINS` with a trailing slash or `http://`, now stops the API from starting; fix `.env.production` and run `up -d` again.
- Caddy now sends HSTS (see step 10), and upload endpoints are limited to 60 uploads per hour per IP. Uploaded videos must be genuine MP4 or WebM files, and `.doc` uploads, which were previously always rejected, now work.

- Take a backup first.
- Databases created before migrations existed are detected: `001_schema.sql` and `002_seed.sql` are marked as applied (they would otherwise wipe data) and the rest run normally.
- If your Postgres volume already exists, the init script that creates the `anatolearn_app` role does **not** run again. Create the role by hand once, then add `APP_DB_PASSWORD` to `.env.production`:

```bash
docker compose -f docker-compose.prod.yml exec postgres psql -U anatolearn -d anatolearn
```

```sql
CREATE ROLE anatolearn_app LOGIN PASSWORD 'THE_APP_DB_PASSWORD';
GRANT CONNECT ON DATABASE anatolearn TO anatolearn_app;
GRANT USAGE ON SCHEMA public TO anatolearn_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anatolearn_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anatolearn_app;
ALTER DEFAULT PRIVILEGES FOR ROLE anatolearn IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anatolearn_app;
ALTER DEFAULT PRIVILEGES FOR ROLE anatolearn IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO anatolearn_app;
```

- Login responses no longer contain a token and cookie-authenticated writes need the CSRF header. Scripts must send `Authorization: Bearer <session cookie value>` instead (exempt from CSRF).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| A teacher, or you, gets `429 Too many incorrect attempts` on Profile (password change, delete account, two-factor) | Wrong passwords there count toward the same lockout as login. It clears after `LOCKOUT_MINUTES`, or an administrator can unlock the account from Users |
| Deleting a quiz returns 409 | The quiz has student attempts or an active session. Unpublish it instead; deleting would erase the results |
| Compose says a variable is required | A value is missing from `.env.production`; compose names which one |
| Backend exits: `Invalid configuration:` followed by a list | The startup checks found unsafe values; each line names the variable and what is wrong (step 9). Fix `.env.production` and run `up -d` again |
| Backend exits: `JWT_SECRET must be set...` | Secret missing or under 32 characters |
| Backend exits: `FRONTEND_ORIGINS must list...` | Set it to `https://your-domain` |
| Backend exits: `Migration NNN failed` | Read the error in `docker compose logs backend`; fix it in a new migration file. The failed migration was rolled back |
| Backend exits with `password authentication failed` | `APP_DB_PASSWORD` differs from the role's password (the role is only created on first database start); see "Upgrading an existing deployment" |
| Uploads or file views fail with `Could not load credentials` | Instance profile not attached, or hop limit not 2 (step 6); recheck with `aws ec2 describe-instances --query 'Reservations[].Instances[].MetadataOptions'` |
| `AccessDenied` from S3 | Policy bucket name or prefix does not match `S3_BUCKET`; region mismatch |
| Uploads fail: "virus scanning is unavailable" (503) | ClamAV is still downloading signatures (first start) or was killed: `docker compose logs clamav`, `docker stats`; the instance may need more memory |
| Browser shows certificate error | DNS not yet pointing at the Elastic IP, or ports 80/443 blocked; see `docker compose logs caddy` |
| Login works but you are logged out immediately / 403 "Untrusted request origin" | `FRONTEND_ORIGINS` does not exactly match the browser origin (scheme, host, no trailing slash) |
| Writes return 403 "Invalid or missing CSRF token" | A script uses the session cookie without the `X-CSRF-Token` header; use a Bearer token, or reload the page in the browser |
| A teacher sees "By <name>. View only" and no Edit button | The content belongs to another teacher. Only its owner can change it. To change ownership an administrator uses **Users -> Transfer content** on the owner |
| A teacher cannot find a colleague's quiz, model or video | It is an unpublished draft. Drafts are private to their owner until published |
| A teacher's quiz results or dashboard are empty after upgrading | Attempts are shown only for quizzes the teacher owns or that are unclaimed. Claim the quiz (Claim button) or have an administrator assign or transfer it |
| "This belongs to another teacher" (403) from the API | A script or integration is changing content its account does not own. Use the owner's account, or transfer the content to the account the script uses |
| Users are signed out unexpectedly | Expected after the idle limit (2 hours for staff, 8 hours for students by default) or 24 hours after signing in, or after they used "Sign out on all devices", changed their password or enabled two-factor authentication. Raise `SESSION_IDLE_MINUTES_*` if the limit is too short for your classes |
| A user cannot sign in after a few attempts | Locked for 15 minutes; a teacher can unlock them under Users |
| Registering, changing a password or creating an account fails with "too common or easy to guess" or "must not contain your name or email" | The password policy (`backend/src/passwords.js`) rejects common passwords, keyboard runs, repeated patterns and passwords that include the person's name or email, even with capitals, digits or symbols added. Choose a few unrelated words instead |
| Registration says "limited to @school.edu" | `ALLOWED_EMAIL_DOMAINS` is set; use an allowed address, or an administrator can create the account under Users |
| 429 Too many requests | Rate limits (10 logins / 15 min per IP). If every user is limited together, `TRUST_PROXY` does not match the proxy chain (default 2: Caddy + nginx) |
| A staff member sees the Profile page and nothing else | `MFA_REQUIRED=true` and they have not set up two-factor authentication yet. This is expected: they set it up there |
| "Invalid or expired verification code" at sign-in | Wrong or already-used code, or the 5-minute window after the password expired (click *Back to sign in*). If codes are always rejected, check the phone's time is automatic and the server clock is right (`timedatectl`). Five wrong attempts lock the account for 15 minutes; an administrator can unlock it under Users |
| A staff member lost their phone | An administrator uses **Users -> Reset 2FA** on them. For the only administrator see the database fix below |
| "The passkey could not be verified" or the browser says no passkey is available on this site | The site is being used on a different origin or hostname than `FRONTEND_ORIGINS` / `WEBAUTHN_RP_ID` (including `http://` instead of `https://`), or the passkey was registered under an old domain. Fix the settings, or have an administrator reset 2FA and register again |
| A photo upload says `The photo is NxN pixels. The most allowed is...` | The image exceeds `IMAGE_MAX_DIMENSION` / `IMAGE_MAX_MEGAPIXELS`; resize it or raise the limits |
| Everyone's codes are rejected, or the API logs `Failed to verify MFA code` after a deploy | `MFA_ENCRYPTION_KEY` (or `JWT_SECRET`, if the key is empty) changed since people enrolled. Restore the old value, or reset two-factor for everyone who had enrolled |
| A script or integration gets 403 `mfa_setup_required` | It signs in as a teacher or administrator who has not enrolled. Enrol that account first, or use a different account |
| Upload rejected: "file contents do not match" | The file is not really what its extension says (a renamed file, a corrupt export, an SVG renamed to `.png`). Re-export it from the original program |
| Uploads return 429 | More than 60 uploads from one IP in an hour |
| Upload refused: "over your storage limit" (413) | The teacher has used their allowance (`UPLOAD_QUOTA_MB_PER_USER`). They can delete content they no longer need; deleting frees the space at once. Or raise the limit and run `up -d`. Check usage on their Profile page |
| Upload refused: "The site has run out of storage space" (413) | The site total (`UPLOAD_QUOTA_MB_TOTAL`) is reached. Review what is stored in S3, delete old content, or raise the limit |
| Storage use looks far too low after upgrading | The sizes of files uploaded before the upgrade were never recorded. Run `npm run backfill:sizes` (see "Upgrading an existing deployment") |
| Upload rejected: "expands to far more data than it contains" or "unsafe" | A `.docx` or `.usdz` is a possible zip bomb, is damaged, is encrypted, or contains paths that escape its folder. Re-export the file from the original program. A genuine very large model may need a higher `UPLOAD_USDZ_MAX_UNCOMPRESSED_MB`. A `.usdz` with compressed entries is invalid by definition (the format requires them stored uncompressed) |
| Browser insists on HTTPS and will not load the site over HTTP | HSTS (one year). Expected; use HTTPS |
| GitHub Action `Image vulnerability scan` fails | A HIGH or CRITICAL vulnerability with an available fix is in one of our images. The log names the package and the fixed version. For an operating-system package, re-run the job (the build uses `--pull` for fresh base images) or bump the base image tag in the Dockerfile; for an npm package run `npm audit fix` in the folder named in the log. A reviewed, accepted exception goes in `.trivyignore` with a comment and a review date |
| `Backend tests` fails at the lint step | `eslint-plugin-security` or a general lint rule found something; the log gives file and line. Fix it, or if the code is safe add `// eslint-disable-next-line <rule> -- <why it is safe>`. Do not add paths to the rule overrides in `backend/eslint.config.js` without reviewing every file path the code can build |
| GitHub Action `Secret scan` fails | Read the log for the file and rule. Real secret: rotate it, then clean the code. Test value: add the file's path to `.gitleaks.toml` |
| GitHub Action `Third-party image report` shows vulnerabilities | Informational. Check whether a newer tag of `postgres`, `clamav/clamav` or `caddy` fixes them, update the tag in `docker-compose.prod.yml`, test on staging and redeploy |
| GitHub Action `Analyze JavaScript and TypeScript` fails to upload results | Code scanning is not enabled for the repository, or the repository is private without GitHub Advanced Security (step 15) |
| Large upload fails | nginx allows 210 MB; check backend logs and that ClamAV `StreamMaxLength` (250 MB) is unchanged |
| Backup container unhealthy | `docker compose logs backup`; usually missing `s3:PutObject` permission, wrong region or the hop limit |

## Security notes

See `docs/Security.md` for the full list of controls.

- Rotate `JWT_SECRET` or the invite code by editing `.env.production` and re-running `up -d` (rotating the JWT secret logs everyone out, and also breaks stored two-factor secrets if `MFA_ENCRYPTION_KEY` is empty; set it first).
- Keep `MFA_ENCRYPTION_KEY` with the other secrets and out of git. A database backup alone cannot be used to generate codes without it.
- Keep SSH restricted to your IP, apply OS updates regularly (`unattended-upgrades`), and keep IMDSv2 required (`--http-tokens required`, step 6).
- Never open the database port. Keep the bucket private.
- Review the audit log regularly and after any staff change; disable accounts instead of sharing passwords. Events worth watching: `auth.mfa_failed`, `auth.account_locked`, `auth.mfa_recovery_used` (a recovery code was spent, so check it was the person), `user.reset_mfa` and `profile.mfa_disabled`.

### Database fix: the only administrator lost their phone and recovery codes

```bash
docker compose -f docker-compose.prod.yml exec postgres psql -U anatolearn -d anatolearn
```

```sql
UPDATE users SET mfa_secret = NULL, mfa_pending_secret = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL,
  mfa_recovery_hashes = '{}' WHERE email = 'admin@example.com';
UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = (SELECT id FROM users WHERE email = 'admin@example.com');
```

They then sign in with the password and enrol again. Do this only after confirming the person's identity out of band.

## Kubernetes (optional alternative to EC2 + Compose)

Use this when one EC2 instance is no longer enough: several backend, web and virus-scanner copies behind a load balancer, with autoscaling and rolling updates. Docker Compose on EC2 (steps 1-15 above) remains fully supported and is the simpler choice for a small site.

> **Status:** the manifests in `anatolearn/k8s/` render with kustomize and pass the CI schema check (`ops/validate-k8s.sh`, run by the `kubernetes` job), but they have **not been applied to a real cluster yet**. Treat the first rollout as a staging exercise and expect to adjust things (see "Troubleshooting on Kubernetes"). Sizes and autoscaling targets are starting points until you load test.

### What runs where

```
Browser --HTTPS--> load balancer --> ingress-nginx (TLS from cert-manager)
                      -> web pods (nginx: React app, proxies /api and asset paths)
                           -> backend pods (Node API, 2-8) --> managed PostgreSQL (runtime role, DML only)
                                          |--> managed Redis (read cache and shared rate limits)
                                          |--> ClamAV pods (every upload is scanned)
                                          \--> S3 (private bucket, IAM role on the pod, no keys)
migrate Job (before each rollout)     backup CronJob --> pg_dump --> S3 backups/
```

| Docker Compose | Kubernetes |
|---|---|
| Caddy | Ingress (ingress-nginx plus cert-manager). 210 MB request bodies, 300 s timeouts, request buffering off |
| `web` | Deployment `anatolearn-web`, 2-6 pods (autoscaled at 60% CPU) |
| `backend` | Deployment `anatolearn-backend`, 2-8 pods (autoscaled at 60% CPU), `RUN_MIGRATIONS=false` |
| `clamav` | Deployment `anatolearn-clamav`, 2-4 pods (autoscaled at 70% CPU), 2 Gi requested, 3 Gi limit |
| `postgres`, `redis` | **Not deployed.** Use managed PostgreSQL 16 and Redis 7 (for example RDS and ElastiCache) |
| migrations on API start | Job `anatolearn-migrate`, run before every rollout |
| `backup` loop | CronJob `anatolearn-backup`, daily at 18:30 UTC (02:30 Singapore) |
| EC2 instance role | ServiceAccount `anatolearn` linked to an IAM role (IRSA) |
| Docker network isolation | NetworkPolicies: deny inbound by default, then Ingress to web to backend to ClamAV |

Every pod runs as a non-root user with a read-only root filesystem, no extra capabilities and the default seccomp profile (ClamAV is the exception). The backend gets a 2 Gi `/tmp` volume where uploads are staged while they are validated and scanned. Pods have disruption budgets (at least one stays up during node maintenance), are spread across nodes, and are replaced one at a time with no downtime. The backend takes 10 seconds to leave the load balancer and up to 120 seconds to finish in-flight uploads before it stops.

What makes several backend copies behave as one: login state is a JWT plus a database row, assets live in S3, the Redis cache is versioned in PostgreSQL, and migrations and session cleanup are guarded by PostgreSQL advisory locks. Two things were added for this: rate limits are counted in Redis (`src/rateLimitStore.js`) so a limit of 10 logins per 15 minutes stays 10 however many pods there are, and `DB_POOL_MAX` sets each pod's database pool.

### Files

| Path | Purpose |
|---|---|
| `k8s/base/` | Deployments, Services, Ingress, autoscalers, disruption budgets, network policies, migration Job, backup CronJob, ServiceAccount |
| `k8s/base/kustomization.yaml` | Non-secret settings (ConfigMap `anatolearn-config`), image names, and the nginx upstream ConfigMap |
| `k8s/base/nginx-upstream.conf` | Tells nginx where the API is (`anatolearn-backend`) and which DNS server to ask. Mounted over `/etc/nginx/upstream.conf` in the web image; the image's own copy (`ops/nginx-upstream.conf`) serves Compose |
| `k8s/overlays/production/kustomization.yaml` | **The file you edit:** image names and tags, IAM role, domain (marked `CHANGE`) |
| `k8s/overlays/production/secret.example.yaml` | Template for the `anatolearn-secrets` Secret. Copy to `secret.yaml` (git-ignored); it is deliberately not part of the kustomization |
| `ops/loadtest/k6.js` | Load test for staging |
| `.github/workflows/kubernetes.yml` | CI: renders both kustomizations, validates them against Kubernetes 1.31 schemas, checks the Compose nginx config |
| `.github/workflows/images.yml` | CI: builds the three images; on pushes to `main` publishes them to GHCR tagged with the commit SHA |

### Prerequisites

Tools on your computer: AWS CLI (configured), `eksctl`, `kubectl`, `helm`, Docker. The commands below assume:

```bash
export REGION=ap-southeast-1
export CLUSTER=anatolearn-staging
export DOMAIN=staging.example.com    # a domain you can edit DNS for
```

Staging costs roughly $10-15 a day while it runs (cluster, three nodes, database, Redis, load balancer; check current AWS prices). Remove it when you are done (see "Tear down").

### K1. Create the cluster

```bash
eksctl create cluster --name $CLUSTER --region $REGION --version 1.31 \
  --nodegroup-name std --node-type t3.large --nodes 3 --nodes-min 3 --nodes-max 5 --with-oidc
```

This takes 15-20 minutes. Three `t3.large` nodes leave room for two ClamAV pods (2 Gi each) alongside the rest. `--with-oidc` is required for the S3 role in K3. Turn on NetworkPolicy enforcement, otherwise the network policies are accepted and silently do nothing:

```bash
aws eks update-addon --cluster-name $CLUSTER --region $REGION --addon-name vpc-cni \
  --configuration-values '{"enableNetworkPolicy":"true"}'
```

### K2. Install the cluster add-ons

```bash
# CPU metrics for the autoscalers
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml

# Ingress. "Local" keeps real visitor IPs, which the rate limiter and audit log rely on.
helm upgrade --install ingress-nginx ingress-nginx --repo https://kubernetes.github.io/ingress-nginx \
  -n ingress-nginx --create-namespace \
  --set controller.service.externalTrafficPolicy=Local \
  --set-string controller.service.annotations."service\.beta\.kubernetes\.io/aws-load-balancer-type"=nlb

# HTTPS certificates
helm upgrade --install cert-manager cert-manager --repo https://charts.jetstack.io \
  -n cert-manager --create-namespace --set crds.enabled=true
```

Create the certificate issuer (the manifests expect it to be named `letsencrypt`; use your own email address):

```bash
kubectl apply -f - <<'YAML'
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata: { name: letsencrypt }
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: YOU@example.com
    privateKeySecretRef: { name: letsencrypt-account }
    solvers: [{ http01: { ingress: { ingressClassName: nginx } } }]
YAML
```

Point DNS at the load balancer: look up its hostname and create a CNAME for `$DOMAIN` pointing to it.

```bash
kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].hostname}'
```

### K3. S3 bucket and the pod's IAM role

Create the bucket and the `anatolearn-app` policy exactly as in steps 2 and 3 (the policy's S3 statements are what the pods need; the CloudWatch Logs statement is only used on EC2). Then create a role that the `anatolearn` ServiceAccount can assume, replacing the instance role:

```bash
eksctl create iamserviceaccount --cluster $CLUSTER --region $REGION \
  --name anatolearn --namespace anatolearn \
  --attach-policy-arn arn:aws:iam::ACCOUNT_ID:policy/anatolearn-app \
  --role-name anatolearn-app --role-only --approve
```

Keep the role ARN (`arn:aws:iam::ACCOUNT_ID:role/anatolearn-app`) for K6. The same role serves the backup CronJob. No access keys are ever put in the cluster.

### K4. PostgreSQL and Redis

Create both in the **same VPC** as the cluster (the console is easiest):

- **PostgreSQL 16** (for example RDS `db.t4g.small`): master username `anatolearn`, initial database `anatolearn`, not publicly accessible.
- **Redis 7** (for example ElastiCache `cache.t4g.small`, one node): used for the read cache and the shared rate limits.
- On both security groups, allow inbound from the cluster's **node security group**: port 5432 for PostgreSQL, 6379 for Redis. Find the node security group in the EKS console under the cluster's networking tab.

Note the PostgreSQL endpoint and the Redis primary endpoint. Choose the database passwords now: a master (owner) password, and a different password for the least-privilege runtime role created in K7.

### K5. Build and push the images

Either push to your own registry (below) or let CI publish to GHCR (see "Images from CI").

```bash
export ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
export ECR=$ACCOUNT.dkr.ecr.$REGION.amazonaws.com
for n in backend web backup; do aws ecr create-repository --repository-name anatolearn-$n --region $REGION; done
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ECR

# from the repository root. On an Apple Silicon Mac add --platform linux/amd64 to each build.
docker build -t $ECR/anatolearn-backend:v1 -f anatolearn/backend/Dockerfile.prod anatolearn/backend
docker build -t $ECR/anatolearn-web:v1     -f anatolearn/Dockerfile.web.prod anatolearn
docker build -t $ECR/anatolearn-backup:v1  anatolearn/ops/backup
for n in backend web backup; do docker push $ECR/anatolearn-$n:v1; done
```

EKS nodes can pull from ECR in the same account without extra setup. Use a new tag for every release; do not reuse `latest`.

Image notes: the backend image upgrades the base image's bundled npm (the Node base ships one with known vulnerabilities in its own dependencies); npm stays installed because the maintenance commands below use `npm run`. The web image is built on the maintained `nginx-unprivileged` 1.30 line and applies Alpine security updates (`apk upgrade`) in its final stage. CI scans both with Trivy and fails on fixable HIGH and CRITICAL findings, so base-image bumps come up from time to time.

### K6. Configure the overlay and the secret

Edit `anatolearn/k8s/overlays/production/kustomization.yaml` and replace every `CHANGE`:

- the three image names (`$ECR/anatolearn-...`) and the tag (`v1`);
- the role ARN from K3;
- the host, `$DOMAIN`, in both ingress patches.

Create the secret file (it is git-ignored; never commit it):

```bash
cd anatolearn/k8s/overlays/production
cp secret.example.yaml secret.yaml
```

Fill in `secret.yaml`. Every key is read by the manifests:

| Key | Value |
|---|---|
| `DATABASE_URL` | `postgres://anatolearn_app:APP_DB_PASSWORD@DB_HOST:5432/anatolearn` (runtime role, DML only) |
| `MIGRATION_DATABASE_URL` | `postgres://anatolearn:OWNER_PASSWORD@DB_HOST:5432/anatolearn` (owner role, used by the migration Job) |
| `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | Owner connection details, used by the backup CronJob |
| `REDIS_URL` | `redis://REDIS_HOST:6379` |
| `JWT_SECRET` | `openssl rand -base64 48` |
| `MFA_ENCRYPTION_KEY` | `openssl rand -hex 32`. Set once and never change it (see step 11) |
| `TEACHER_INVITE_CODE` | At least 12 characters |
| `ALLOWED_EMAIL_DOMAINS` | For example `school.edu,students.school.edu` |
| `FRONTEND_ORIGINS` | `https://$DOMAIN` (exact origin, no trailing slash) |
| `WEBAUTHN_RP_ID` | `$DOMAIN` (no scheme or port) |
| `S3_BUCKET`, `S3_PREFIX`, `AWS_REGION` | The bucket from K3, an optional prefix, the region |

Non-secret settings (`MFA_REQUIRED=true`, `CLAMAV_REQUIRED=true`, `TRUST_PROXY=2`, `DB_POOL_MAX=10`, upload quotas, session idle times and so on) live in `k8s/base/kustomization.yaml`. `TRUST_PROXY=2` matches Ingress, then web, then backend; change it only if you add or remove a proxy. For anything stricter than a plain Secret, use External Secrets Operator or Sealed Secrets and keep the same key names.

### K7. Create the least-privilege database role

The database is private, so run the script from inside the cluster (once per database, from `anatolearn/k8s/overlays/production`):

```bash
kubectl create namespace anatolearn
kubectl -n anatolearn run dbinit --rm -it --restart=Never --image=postgres:16 \
  --env PGHOST=DB_HOST --env PGPASSWORD=OWNER_PASSWORD \
  --env POSTGRES_USER=anatolearn --env POSTGRES_DB=anatolearn --env APP_DB_PASSWORD=APP_DB_PASSWORD \
  --command -- bash -c "$(cat ../../../ops/postgres-init/10-app-role.sh)"
```

It creates the `anatolearn_app` role that `DATABASE_URL` uses. Without it, or if `DATABASE_URL` uses the owner account, the API warns at start-up that it runs with elevated database privileges.

### K8. Deploy

```bash
kubectl apply -f secret.yaml
kubectl apply -k .
kubectl -n anatolearn wait --for=condition=complete job/anatolearn-migrate --timeout=300s
kubectl -n anatolearn logs job/anatolearn-migrate
kubectl -n anatolearn get pods -w            # ClamAV takes several minutes to become Ready
kubectl -n anatolearn get certificate        # becomes Ready once DNS resolves
```

Then open `https://$DOMAIN`. All pods should be `Running` and `Ready`, and `kubectl -n anatolearn get hpa` should show real CPU percentages (not `<unknown>`).

### K9. Create the first administrator

`kubectl exec` has no `-e` flag, so pass the password through `env`:

```bash
kubectl -n anatolearn exec deploy/anatolearn-backend -- \
  env ADMIN_PASSWORD='A-strong-password-1' node scripts/create-admin.js "Admin Name" admin@example.com
```

Password rules, two-factor enrolment, passkeys and creating a second administrator are exactly as in step 11. **Do not skip the two-factor part.**

### K10. Verify

- Sign in, then upload a model, a video and a resource (step 12). This exercises Ingress, nginx, the API, ClamAV and S3 together. An upload that fails with 413 or times out points at the Ingress annotations; one that is rejected as unscanned points at ClamAV.
- Run the EICAR scanner test from step 12 (smoke test item 4) to confirm ClamAV rejects test malware.
- Run a backup now and check S3:

  ```bash
  kubectl -n anatolearn create job --from=cronjob/anatolearn-backup backup-test
  kubectl -n anatolearn logs job/backup-test
  ```

  Then do the restore test from step 13. The database backups and the S3 lifecycle rule are the same as on EC2; there is no `backup` container health check, so watch the CronJob's last run instead (`kubectl -n anatolearn get cronjob,jobs`).
- Check that visitors keep their own IP: the audit log (Administrator, Audit log) should show your address, not an address inside the cluster. If every user shows the same address, rate limits are shared by everyone; see Troubleshooting.

### Updating on Kubernetes

1. Build and push new images with a new tag.
2. Change the tags in `k8s/overlays/production/kustomization.yaml`.
3. Re-run the migration Job and roll out:

   ```bash
   kubectl -n anatolearn delete job anatolearn-migrate --ignore-not-found
   kubectl apply -k anatolearn/k8s/overlays/production
   kubectl -n anatolearn wait --for=condition=complete job/anatolearn-migrate --timeout=300s
   kubectl -n anatolearn rollout status deploy/anatolearn-backend
   kubectl -n anatolearn rollout status deploy/anatolearn-web
   ```

Migrations run in the Job, as the database owner and under a PostgreSQL advisory lock, so an accidental second run is safe. The pods do not migrate on start. A changed setting in `k8s/base/kustomization.yaml` renames its ConfigMap and so rolls the pods automatically. A changed Secret does not; run `kubectl -n anatolearn rollout restart deploy/anatolearn-backend`. Roll back with `kubectl -n anatolearn rollout undo deploy/anatolearn-backend` (database migrations are not undone).

Maintenance commands from the Compose guide run in a backend pod, for example:

```bash
kubectl -n anatolearn exec deploy/anatolearn-backend -- npm run cleanup:orphans
kubectl -n anatolearn exec deploy/anatolearn-backend -- npm run backfill:sizes
```

Logs: `kubectl -n anatolearn logs deploy/anatolearn-backend --tail=100` (add `-f` to follow). CloudWatch Logs, alarms and the uptime check from step 14 are written for EC2 and are **not set up for Kubernetes**; use your cluster's logging and monitoring (for example CloudWatch Container Insights) instead.

### Scaling and load testing

- Every backend pod opens up to `DB_POOL_MAX` (default 10) connections. At the autoscaler maximum of 8 backend pods that is about 80 connections, so raise the database's `max_connections`, lower `DB_POOL_MAX`, or put PgBouncer in front.
- Rate limits are counted in Redis, so they hold across pods. They fall back to per-pod counting (never off) if `REDIS_URL` is unset, `RATE_LIMIT_STORE=memory`, `CACHE_ENABLED=false`, or Redis is unavailable. Each limited request costs one Redis round trip.
- Upload and video traffic flows through the API, so large transfers use backend CPU, memory and bandwidth. If video streaming dominates, serving media from S3 (CloudFront or presigned URLs) would offload more than extra pods, but that changes the "API checks access on every byte" design and needs a decision first.
- Load test staging before trusting the autoscaler targets. Register a normal student account on the site (no MFA), then from the repository root:

  ```bash
  kubectl -n anatolearn set env deploy/anatolearn-backend DISABLE_RATE_LIMIT=true   # staging only
  kubectl -n anatolearn rollout status deploy/anatolearn-backend
  docker run --rm -i -e BASE_URL=https://$DOMAIN -e EMAIL=student@school.edu -e PASSWORD='...' \
    -e PEAK_VUS=50 grafana/k6 run - < anatolearn/ops/loadtest/k6.js
  kubectl -n anatolearn set env deploy/anatolearn-backend DISABLE_RATE_LIMIT-       # turn it back on
  ```

  The script signs in once, then browses programmes, models and videos (it does not upload). All virtual users share one IP, so without `DISABLE_RATE_LIMIT=true` the 600 requests per minute per IP limit returns 429s (counted separately as `rate_limited`). **Never leave `DISABLE_RATE_LIMIT=true` on a real site.** Options: `PEAK_VUS` (default 50), `HOLD` (default 5m), `THINK` (seconds between requests, default 1). Start with `PEAK_VUS=10`.
  While it runs, watch `kubectl -n anatolearn get hpa -w`, `kubectl -n anatolearn top pods`, and the database's CPU and connections in the AWS console. Whichever saturates first (database connections, database CPU, backend pods, or ClamAV during uploads) is what to change.

### Images from CI

`.github/workflows/images.yml` builds the three images on pull requests (to prove they build) and, on pushes to `main`, publishes `ghcr.io/<owner>/anatolearn-{backend,web,backup}:<commit sha>`. To use them, point the overlay's `images` entries at those names and tags. If the packages are private, create an image pull secret and add it to the ServiceAccount. There is no automatic deploy step: applying the overlay is manual.

### Troubleshooting on Kubernetes

| Symptom | Likely cause and fix |
|---|---|
| Web pods crash-loop; `kubectl -n anatolearn logs deploy/anatolearn-web` complains about the resolver | `k8s/base/nginx-upstream.conf` names the DNS service as `kube-dns.kube-system.svc.cluster.local`. This form is common but was not tried on a real cluster. Replace it with the DNS service's IP (`kubectl -n kube-system get svc kube-dns`) |
| Pod stays `CreateContainerConfigError` | A key is missing from `anatolearn-secrets` (`kubectl -n anatolearn describe pod ...` names it), or the secret was not applied |
| Pod stays `Pending` | Not enough node memory. ClamAV requests 2 Gi per pod; add a node or lower the replica count |
| Backend never becomes Ready | `/api/health` queries PostgreSQL: check `DATABASE_URL`, the database security group (allow the node security group on 5432) and the runtime role from K7 |
| Migration Job fails | `kubectl -n anatolearn logs job/anatolearn-migrate` names the SQL file; check `MIGRATION_DATABASE_URL` and the owner password |
| Certificate never becomes Ready | DNS does not point at the load balancer yet, or the issuer is not named `letsencrypt`: `kubectl describe certificate,challenge -A` |
| HPA shows `<unknown>` | metrics-server is not installed or not ready (K2) |
| Uploads fail with 413 or time out | The Ingress annotations (210 MB bodies, 300 s timeouts) were not applied, or a load balancer in front has its own lower limit |
| Everyone shares one IP in the audit log, and rate limits trip for all users together | The load balancer is replacing visitor IPs. Keep `externalTrafficPolicy=Local` on the ingress service (K2) and check `TRUST_PROXY` still matches the number of proxies |
| Rate limits seem per-pod | `REDIS_URL` is unset, `CACHE_ENABLED=false`, or Redis is unreachable; the limiter silently falls back to per-pod counting |
| Everything times out between pods | The network policies allow only Ingress to web to backend to ClamAV, and the web policy allows only a namespace named `ingress-nginx`. Check the ingress namespace name, or that the CNI enforces policies as intended |
| Backups missing | `kubectl -n anatolearn get cronjob,jobs`; run one by hand (K10). The `PG*` and `S3_BUCKET` keys must be in the secret and the ServiceAccount role must allow `s3:PutObject` |

### Tear down

Staging costs money while it exists. Delete the PostgreSQL instance and the Redis cluster (console or CLI), the ECR repositories and the DNS record, empty and delete the bucket if you no longer need it, then:

```bash
eksctl delete cluster --name $CLUSTER --region $REGION
```

### Known limitations

- Not yet applied to a real cluster; replica counts, resource requests and autoscaler targets are untested guesses.
- The first Kubernetes-specific failure to expect is the nginx DNS resolver line (see Troubleshooting).
- The Kubernetes upstream file cannot be syntax-checked outside a cluster, so CI checks only the Compose variant of the nginx config.
- No automated deploy, no Kubernetes-specific monitoring or alarms, and no local (minikube or kind) overlay: production mode requires https origins and S3 storage.
- Cache stampede protection is still per process; a cache version bump under heavy load can briefly send many identical queries to PostgreSQL.

## Local development

`docker-compose.yml` is dev-only (Vite dev server, local disk storage, ports bound to 127.0.0.1). Without `STORAGE_DRIVER=s3` the API stores files under `PUBLIC_DIR` on disk, and ClamAV and backups are off. The API applies migrations on start. Load sample content with `docker compose exec backend npm run seed:demo` (wipes content tables; refuses in production). Do not expose the dev stack publicly.

CI (`.github/workflows/ci.yml`) runs backend unit and integration tests against Postgres, frontend lint, tests and build, `npm audit`, production image builds and a gitleaks secret scan of the full history on every pull request. `.github/workflows/codeql.yml` runs CodeQL static analysis. `.github/workflows/trivy.yml` builds the two production images and fails on fixable HIGH or CRITICAL vulnerabilities in them (on every pull request, on `main` and weekly), and reports on the postgres, clamav and caddy images the stack pulls. The `Backend tests` job also runs `npm run lint` in `anatolearn/backend`, which includes `eslint-plugin-security` (it fails on `eval`, shell commands built from variables, non-literal `require` and file paths, and unsafe regular expressions). Run it locally with `cd anatolearn/backend && npm run lint`. Dependabot opens weekly update PRs. Without `MFA_REQUIRED` set, local development and CI do not require two-factor authentication; to try it locally run the stack with `MFA_REQUIRED=true`; the development `docker-compose.yml` passes `MFA_REQUIRED` (default false), `MFA_ENCRYPTION_KEY`, the upload quotas, the idle timeouts and the lockout settings through from your shell or `.env`.

## Redis cache container — 2 November 2026

The production Compose stack includes a non-root Redis 7.4 service with no published host port, a 128 MiB dataset limit (`allkeys-lru`), 192 MiB container memory, a read-only root filesystem and ephemeral `/data`. Persistence is disabled: PostgreSQL/S3 backups remain the durable source. Backend `REDIS_URL` uses the internal `redis` hostname. `CACHE_ENABLED` defaults to true; set it to false and recreate the backend to bypass caching. Redis startup is ordered before the backend but its health does not gate API availability; the application tolerates connection loss and retries.

Deploy the updated backend image and Compose configuration together. Startup applies additive migration 023 using the migration-owner connection; the runtime role needs SELECT/UPDATE on `cache_versions` for reads and deferred invalidation triggers. No volume reset is required. When restoring PostgreSQL, stop backend writes and flush the dedicated Redis instance before reconnecting the application (`docker compose -f docker-compose.prod.yml exec -T redis redis-cli FLUSHDB`). Never point this command at a Redis instance shared with other applications. Invalidation uses PostgreSQL commit-time versions, so Redis need not be available during writes.

Use `redis-cli INFO stats` and `INFO memory` inside the container to inspect hit/miss counts, evictions and memory. Cache restart/eviction only causes refills. The API health endpoint still checks PostgreSQL, not Redis. No production deployment or load benchmark was performed for this change.

## Redis CI verification — 2 November 2026

The CI backend job now starts health-checked PostgreSQL and Redis 7.4 service containers and runs `npm run test:cache` after migrations and the existing backend suites. Its step-scoped `REDIS_URL=redis://localhost:6379` refers to the runner-published Redis port, whereas local Compose uses the internal `redis` hostname. `CACHE_ENABLED=true` explicitly enables cache checks for this step. No GitHub secret is needed. Redis test failures fail CI, and the step times out after two minutes. This runs on the existing pull-request/main-push triggers; pushing a feature branch alone still does not trigger CI. It adds verification only, not image publishing or deployment.
