# Security Summary

**Reviewed Files**: 14 (backend routes, auth middleware, database layer, frontend API client, Android repository/sync/manifest)
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Department Access | `web/backend/src/routes/operationsRoutes.ts` | 290 | Department Desk Officers could verify field inspections belonging to incidents outside their assigned department. | High | Fixed | Added server-side parent incident lookup and department scope verification with audit logging before updating the inspection. |
| Session Token Revocation | `web/backend/src/security/auth.ts` | 115 | Signed Bearer tokens remained valid after sign-out or administrator password/role changes until their 12-hour expiry. | High | Fixed | Added persistent revoked-token nonce tracking on `/auth/logout` and `token_not_before_ms` invalidation when an admin rotates a password, changes a role, or suspends an account. |
| Unsafe Image URLs | `web/backend/src/routes/citizenAndReportRoutes.ts` | 42 | Report and inspection image arrays accepted arbitrary strings (including `javascript:` and `data:` schemes or external URLs). | High | Fixed | Restricted all `images` and `evidencePhotos` entries across report creation, inspection logging, and sync push to validated `/uploads/<uuid>.(jpg\|jpeg\|png\|webp)` paths. |
| Spreadsheet Formula Injection | `web/backend/src/security/auth.ts` | 18 | CSV exports only replaced double quotes, allowing titles or locations beginning with `=`, `+`, `-`, `@`, or tab to execute formulas in spreadsheet tools. | Medium | Fixed | Added `escapeCsvCell` (and matching helper in Android `ScipRepository.kt`) to prefix formula-leading values with `'` and apply RFC 4180 quoting. |
| Fail-Open Department Check | `web/backend/src/routes/operationsRoutes.ts` | 104 | `dept_officer` review guard skipped checking when `departmentId` was null and allowed cross-department reassignment. | Medium | Fixed | Enforced fail-closed checks, blocked cross-department reassignment by `dept_officer`, and validated `assignedOfficerId` refers to an active officer. |
| Officer Inspection Scope | `web/backend/src/routes/operationsRoutes.ts` | 237 | Field officers could log inspections against incidents outside their visible scope. | Medium | Fixed | Checked `scopeIncidentsForActor` before inserting inspection records and logged denied attempts. |
| UTF-8 Comparison Crash | `web/backend/src/routes/authRoutes.ts` | 165 | Admin passcode check compared UTF-16 `.length` instead of UTF-8 byte length before constant-time comparison, risking a runtime error on multi-byte inputs. | Medium | Fixed | Replaced with `timingSafeStringEqual` comparing UTF-8 `Buffer.length`. |
| Admin Self-Lockout | `web/backend/src/routes/adminAndSyncRoutes.ts` | 155 | An admin could suspend their own account or demote the last active admin, or assign `dept_officer` without a department. | Medium | Fixed | Blocked self-suspension, protected the last active admin account, and enforced department assignment on user updates. |
| Sync Ownership Overwrite | `web/backend/src/routes/adminAndSyncRoutes.ts` | 395 | When an admin pushed an update to an existing report via `/sync/push`, the report's submitter identity was overwritten with the admin's account. | Medium | Fixed | Preserved original `citizenId`, `citizenName`, and `citizenEmail` on updates to existing records. |
| Audit Log Mutability | `web/backend/src/db/database.ts` | 261 | `audit_logs` lacked database-level protection against accidental or malicious `UPDATE`/`DELETE` statements. | Medium | Fixed | Added append-only `BEFORE UPDATE` and `BEFORE DELETE` triggers in both SQLite and `postgresSchema.sql`. |
| Android Transport & Backup | `app/src/main/AndroidManifest.xml` | 10 | `android:allowBackup` was enabled and cleartext network rules were not explicitly restricted. | Low | Fixed | Disabled `allowBackup` and added `network_security_config.xml` enforcing HTTPS everywhere except emulator/loopback (`10.0.2.2`, `127.0.0.1`, `localhost`). |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `web/backend/src/security/auth.ts` | Private secrets stay on the server in `process.env` (`SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, `GEMINI_API_KEY`); no hardcoded passwords or keys exist in backend, frontend, or Android code. |
| Database Queries | `web/backend/src/db/database.ts` | All SQL operations use parameterized `.prepare()` statements with foreign keys enabled (`PRAGMA foreign_keys = ON`). |
| File Uploads | `web/backend/src/routes/citizenAndReportRoutes.ts` | Uses memory storage with 5 MB / 4-file limits, MIME + binary magic-byte verification (`JPEG`/`PNG`/`WEBP`), UUID filenames, and `path.resolve` confinement. |
| Client Token Storage | `web/frontend/src/lib/api.ts`, `app/src/main/java/com/example/ui/ScipViewModel.kt` | Session tokens are held strictly in process memory (never `localStorage`, `sessionStorage`, or unencrypted disk files). |
| CORS & Security Headers | `web/backend/src/app.ts` | Explicit origin allowlist (`403` on unknown origins), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, and `Content-Security-Policy`. |
| Third-Party Dependencies | `web/backend/package-lock.json`, `web/frontend/package-lock.json` | `npm audit` reported 0 vulnerabilities across both backend (118 packages) and frontend (164 packages). |

## PoC Verification

### Cross-Department Inspection Verification Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Department Scope Check |
| Impact | High |
| Affected File | `web/backend/src/routes/operationsRoutes.ts:290` |
| Test Scenario | Roads Department Desk Officer sends `PATCH /api/v1/operations/inspections/<waterInspId>/verify` |

#### How It Was Fixed
Before marking an inspection as verified, the handler fetches the parent incident and verifies it belongs to the caller's authorized department via `ai.scopeIncidentsForActor`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `PATCH /api/v1/operations/inspections/<id>/verify` enters router with `roadsDeptToken` | Passed `requireAuth` and `requireRole('dept_officer', ...)` |
| 2 | Looks up `parentIncident` (`INC-2026-001`, category `Water & Drainage`) at line 290 | `scopeIncidentsForActor` returns empty array `[]` |
| 3 | Inserts `RBAC_ACCESS_DENIED` into `audit_logs` and returns HTTP `403` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Confirmed by automated test in `web/backend/tests/phase10.test.ts` (Roads desk gets `403`; Water desk gets `200`).

### Session Token Replay After Sign-Out & Password Reset

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Session Invalidation |
| Impact | High |
| Affected File | `web/backend/src/security/auth.ts:115` |
| Test Scenario | Client calls `POST /api/v1/auth/logout` (or admin rotates password) then replays the old Bearer token on `GET /api/v1/auth/me` |

#### How It Was Fixed
Tokens now include an `iat` timestamp and unique `nonce`. Sign-out writes the nonce to `revoked_tokens`, and admin password/role/status changes advance `users.token_not_before_ms`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Replayed Bearer token arrives at `extractAuth` (`security/auth.ts:107`) | Signature verified, payload decoded |
| 2 | Checked against `db.isTokenRevoked(payload.nonce)` (line 115) and `payload.iat < dbUser.tokenNotBeforeMs` (line 118) | Returns `null` |
| 3 | `requireAuth` responds with HTTP `401` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Both logout replay and post-password-rotation replay return `401` in `phase10.test.ts`.

### Unsafe Image URL & CSV Formula Injection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Input / Spreadsheet Formula Injection |
| Impact | High (Image URL) / Medium (CSV) |
| Affected File | `web/backend/src/security/auth.ts:9,18` |
| Test Scenario | Submit `images: ["javascript:alert(1)"]` and title `=HYPERLINK("http://evil.test","Click") pothole` |

#### How It Was Fixed
Added strict UUID `/uploads/` regex validation on all image fields and `escapeCsvCell` prefixing formula-leading characters with `'`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/v1/reports` validates `images` with `isSafeUploadUrl` | Rejected with HTTP `400` |
| 2 | `GET /api/v1/operations/export.csv` formats `title` and `locationName` through `escapeCsvCell` | Output contains `"'=HYPERLINK(..."` and `"'+Sector 5"` |

#### Conclusion
**Fix Verified** — Confirmed by automated assertions in `web/backend/tests/phase10.test.ts`.
