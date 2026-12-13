# SCIP Staging Deployment Package & Runbook (Phase 12)

> **Important:** Do **not** deploy automatically without explicit sign-off. This document defines the complete staging architecture, configuration, backup/recovery commands, health checks, rollback steps, and monitoring checklist for controlled staging rollout.

---

## 1. Deployment Architecture

```text
                       HTTPS (TLS 1.2 / 1.3, port 443)
  [Web Browsers] ────┐                                ┌──> /api/v1/* (Express API)
                     ├──> [Reverse Proxy: Nginx/Caddy]┼──> /uploads/* (Static, nosniff)
  [Android App]  ────┘     sets X-Forwarded-Proto     └──> /* (Compiled React SPA)
                                     │
                           HTTP 127.0.0.1:3001
                                     ▼
                         [Node.js 22 SCIP Backend]
                          ├── SQLite WAL DB (persistent volume: /var/lib/scip/data)
                          ├── Evidence Uploads (persistent volume: /var/lib/scip/uploads)
                          └── Scheduled Backups (isolated volume: /var/backups/scip)
```

- **Single-Origin Hosting:** Compiling `web/frontend` (`dist/`) allows a single Node 22 Express process to serve the SPA, `/api/v1/*`, and `/uploads/*` on one origin.
- **Database Mode:** Single-node staging uses Node 22's built-in `node:sqlite` (`DatabaseSync`) with WAL mode, `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`, and schema v2. Multi-node production requires running PostgreSQL 15+ and implementing a runtime `pg` adapter after executing `web/backend/scripts/verify-postgres.sh`.

---

## 2. Server Requirements (Single-Node Staging)

| Resource | Minimum | Recommended |
| :--- | :--- | :--- |
| CPU | 2 vCPU | 2–4 vCPU |
| Memory (RAM) | 2 GB | 4 GB |
| Disk (OS + App + Persistent Data) | 20 GB SSD | 50 GB SSD (separate mount for backups) |
| Operating System | Ubuntu 22.04 / 24.04 LTS or Debian 12 | Ubuntu 24.04 LTS |
| Runtime | Node.js `>= 22.0.0`, npm `>= 10` | Node.js `22 LTS` |
| Reverse Proxy / TLS | Nginx + Certbot or Caddy 2 | Caddy 2 (auto TLS) or Nginx + ACME |

---

## 3. Domain & HTTPS Requirements

1. Provision a dedicated staging DNS record (e.g., `staging.scip.example.gov`) pointing to the reverse proxy.
2. Terminate TLS 1.2/1.3 at the reverse proxy using a trusted certificate authority (Let's Encrypt / DigiCert).
3. Redirect all port `80` HTTP traffic to port `443` HTTPS (`308 Permanent Redirect`).
4. Forward headers to Express (`trust proxy = 1`):
   - `X-Forwarded-Proto: https`
   - `X-Forwarded-For: $proxy_add_x_forwarded_for`
   - `Host: $host`
5. Keep `SCIP_ENFORCE_HTTPS=true` on the backend. Non-HTTPS remote API requests are rejected with `426 Upgrade Required`, and HTTPS responses automatically include `Strict-Transport-Security: max-age=31536000; includeSubDomains`.

---

## 4. Environment Configuration

Copy `/web/backend/.env.example` into your secret manager or root-owned `/etc/scip/backend.env` (`chmod 600`). **Never commit real secrets to Git.**

| Variable | Required in Staging | Example / Format | Notes |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | **Yes** | `production` | Enables strict config validation, hides 5xx internals, defaults `SCIP_ENFORCE_HTTPS=true` |
| `PORT` | Optional | `3001` | Valid integer `1..65535` |
| `HOST` | Optional | `127.0.0.1` | Bind loopback when behind local reverse proxy |
| `SCIP_TOKEN_SECRET` | **Yes** | `openssl rand -hex 32` | **Minimum 32 chars**; placeholders rejected; never printed |
| `CORS_ORIGIN` | **Yes** | `https://staging.scip.example.gov` | Comma-separated origins; wildcard `*` rejected; `https://` required when `SCIP_ENFORCE_HTTPS=true` |
| `SCIP_ADMIN_PASSCODE` | Recommended | Strong `>= 12` char secret | If omitted, claim `/api/v1/auth/bootstrap-admin` immediately after boot |
| `SCIP_DB_PATH` | **Yes** | `/var/lib/scip/data/scip_shared.db` | Persistent SSD volume outside release directory |
| `SCIP_UPLOAD_DIR` | **Yes** | `/var/lib/scip/uploads` | Persistent volume with read/write for service user (`0750`) |
| `SCIP_BACKUP_DIR` | Recommended | `/var/backups/scip` | Separate volume or synced to encrypted object storage |
| `SCIP_BACKUP_RETENTION_DAYS` | Optional | `14` | Integer `1..3650` |
| `SCIP_ENFORCE_HTTPS` | Recommended | `true` | Defaults to `true` when `NODE_ENV=production` |
| `SCIP_LOG_LEVEL` | Optional | `info` | `info` \| `error` \| `silent` (JSON logs; never logs tokens/bodies) |
| `DATABASE_URL` | Optional | `postgresql://...` | Used by `verify-postgres.sh` during external PostgreSQL validation |
| `GEMINI_API_KEY` | Optional | Empty by default | Decision Support runs deterministic local fallback when unset |

Startup **fails closed (exit code 1)** if required staging secrets or CORS rules are missing or invalid.

---

## 5. Database & Upload Storage Setup

```bash
# Create non-root service user and persistent directories
sudo useradd --system --home /opt/scip --shell /usr/sbin/nologin scip || true
sudo mkdir -p /var/lib/scip/data /var/lib/scip/uploads /var/backups/scip
sudo chown -R scip:scip /var/lib/scip /var/backups/scip
sudo chmod 750 /var/lib/scip /var/lib/scip/data /var/lib/scip/uploads /var/backups/scip
```

### Optional Isolated PostgreSQL Verification (Staging Host with PG 15+)
```bash
# Point ONLY at an empty isolated test database — never production
DATABASE_URL="postgresql://scip_test@127.0.0.1:5432/scip_verify" \
  npm --prefix web/backend run db:verify-pg
```

---

## 6. Build & Startup Commands

```bash
# 1. Clean reproducible dependency install
npm --prefix web/backend ci --no-audit --no-fund
npm --prefix web/frontend ci --no-audit --no-fund

# 2. Typecheck & compile production artifacts
npm --prefix web/backend run typecheck && npm --prefix web/backend run build
npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build

# 3. Run automated backend verification suite against isolated temp DB
npm --prefix web/backend test

# 4. Start production server (with env loaded from secret manager / systemd EnvironmentFile)
NODE_ENV=production npm --prefix web/backend start
```

### Graceful Shutdown
- Send `SIGTERM` or `SIGINT`. Express stops accepting new connections, drains active requests, closes the SQLite handle cleanly (`db.close()`), and exits with code `0` (5-second hard timeout safeguard).

---

## 7. Health-Check Commands

```bash
# Internal liveness probe (allowed on loopback HTTP even when SCIP_ENFORCE_HTTPS=true)
curl -fsS http://127.0.0.1:3001/api/v1/health

# Internal readiness probe (verifies DB schema >= v2 and writable upload directory)
curl -fsS http://127.0.0.1:3001/api/v1/ready

# External HTTPS verification through reverse proxy (checks HSTS header)
curl -fsSI https://staging.scip.example.gov/api/v1/health | grep -i strict-transport-security
```

---

## 8. Backup & Recovery Operations

### Online Backup (SQLite `VACUUM INTO` + Evidence Uploads + SHA-256 Manifest + Retention)
```bash
npm --prefix web/backend run db:backup -- \
  --db /var/lib/scip/data/scip_shared.db \
  --uploads /var/lib/scip/uploads \
  --out /var/backups/scip \
  --retention-days 14
```
Schedule daily (e.g., `02:00 UTC` via systemd timer or cron) and replicate `/var/backups/scip` to encrypted off-host storage.

### Verified Atomic Restore
```bash
# 1. Stop the SCIP backend service first
sudo systemctl stop scip-backend

# 2. Restore snapshot (aborts automatically if ANY SHA-256 checksum mismatches)
npm --prefix web/backend run db:restore -- \
  --from /var/backups/scip/<backup-id> \
  --db /var/lib/scip/data/scip_shared.db \
  --uploads /var/lib/scip/uploads

# 3. Restart service and verify readiness
sudo systemctl start scip-backend
curl -fsS http://127.0.0.1:3001/api/v1/ready
```

---

## 9. External Browser E2E Verification (Playwright)

Run against the isolated staging instance (never production):
```bash
npm install --no-save @playwright/test
npx playwright install chromium
SCIP_E2E_BASE_URL="https://staging.scip.example.gov" \
SCIP_E2E_ADMIN_PASS="<staging-admin-password>" \
  npx playwright test -c web/e2e/playwright.config.ts
```
Runs across both **Desktop (`1280x720`)** and **Mobile (`390x844`)** viewports.

---

## 10. Rollback Procedure

1. Take an immediate pre-rollback backup snapshot (`npm --prefix web/backend run db:backup ...`) for forensic inspection.
2. Stop the current backend process (`systemctl stop scip-backend`).
3. Switch `/opt/scip/current` symlink back to the previous known-good release bundle.
4. If schema/data changed, restore the pre-deployment verified backup using `npm --prefix web/backend run db:restore -- --from <pre-deploy-backup-dir>`.
5. Start the previous release (`systemctl start scip-backend`).
6. Confirm `GET /api/v1/health` (`200`), `GET /api/v1/ready` (`200`), login flow, and public tracking (`GET /api/v1/public/track/REP-2026-001`).

---

## 11. Post-Deploy Monitoring Checklist

- [ ] `GET /api/v1/health` returns `200`, `httpsEnforced: true`, `schemaVersion: 2`.
- [ ] `GET /api/v1/ready` returns `200`, `checks.database: "ok"`, `checks.uploadStorage: "ok"`.
- [ ] Reverse proxy logs show TLS 1.2/1.3 active and `426` / `308` on cleartext HTTP attempts.
- [ ] JSON structured logs emit request IDs, status codes, and durations with **zero** `Authorization` tokens or passwords.
- [ ] First-run admin claim (`/api/v1/auth/bootstrap-status`) shows `needsAdminClaim: false`.
- [ ] Daily backup cron/timer succeeds and off-host copy matches `manifest.json` SHA-256.
- [ ] Disk usage on `/var/lib/scip` and `/var/backups/scip` alerted at `>= 80%`.
- [ ] Elevated `401`, `403` (`RBAC_ACCESS_DENIED`), `429` (rate limit), or `5xx` error rates trigger operator alerts.
- [ ] Android device test plan (`docs/ANDROID_DEVICE_TEST_PLAN.md`) signed off against staging HTTPS URL.
