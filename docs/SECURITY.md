# Security Controls & RBAC Verification

## Authentication & Credential Protection

- **Password Storage**: Per-user 16-byte CSPRNG salt + `crypto.scryptSync(password, salt, 64)` verified using `crypto.timingSafeEqual`.
- **Zero Hardcoded Passwords**: Seeded accounts in `SeedData` initialize with `passwordHash = null`. First-run Super Administrator setup claims `admin@scip.gov` atomically once via `POST /api/v1/auth/bootstrap-admin`; the optional `SCIP_ADMIN_PASSCODE` is a server-side admin login override, not a bootstrap password. Citizen self-registration strictly enforces `role = 'citizen'`, ignoring any role field sent in request bodies.
- **Session Tokens**: HMAC-SHA256 signed payloads (`sub`, `exp`, `nonce`) signed with `SCIP_TOKEN_SECRET` (or a runtime CSPRNG key). Frontend holds Bearer tokens strictly in React JS memory (never `localStorage` or `sessionStorage`).

## Access Control & Isolation

- Unauthenticated requests to `/api/v1/reports*`, `/api/v1/operations*`, `/api/v1/admin*`, `/api/v1/sync/pull`, and `/api/v1/sync/push` fail with `401`.
- Unauthorized role transitions and cross-citizen or cross-department reads/writes fail closed with `403` and record immutable `RBAC_ACCESS_DENIED` entries in `audit_logs`.
- Public report tracking (`/api/v1/public/track/:id`) omits citizen names, emails, and user IDs.

## Upload, Transport & Abuse Controls

- **Evidence Uploads (`/api/v1/uploads`)**: `multer.memoryStorage()` enforces 5MB per-file and 4-file caps, validates allowed MIME types alongside binary magic bytes (`JPEG`, `PNG`, `WEBP`), generates UUID filenames, and confines resolved paths inside `uploadDir`.
- **HTTP Hardening**: Strict CORS allowlist, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy`, and `Content-Security-Policy` headers.
- **Rate Limiting**: Sliding-window limiters protect `/api/v1/auth` and submission/upload routes.
