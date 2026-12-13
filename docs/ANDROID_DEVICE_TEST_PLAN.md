# SCIP Android Device & Emulator Verification Plan (Phase 12)

Use this checklist to verify the native Kotlin Android app (`/app`) against a live local or HTTPS staging backend on an Android Emulator (API 34–36) or physical Android device.

---

## 1. Network Security Configuration Verification

| Build Variant | Config File | Policy |
| :--- | :--- | :--- |
| **Debug** | `app/src/main/res/xml/network_security_config.xml` | `<base-config cleartextTrafficPermitted="false" />`. Cleartext HTTP permitted **only** for `10.0.2.2`, `127.0.0.1`, and `localhost`. |
| **Release** | `app/src/release/res/xml/network_security_config.xml` | `<base-config cleartextTrafficPermitted="false" />`. **Zero** cleartext domains permitted — HTTPS is enforced unconditionally. |

**Backup Hardening:** `AndroidManifest.xml` enforces `android:allowBackup="false"` so local Room database files are not extracted via unencrypted ADB backups.

**Build Commands:**
```bash
# Debug APK (for emulator local testing at http://10.0.2.2:3001)
gradle :app:assembleDebug

# Release APK (for HTTPS staging/production testing)
gradle :app:assembleRelease
```

---

## 2. Prerequisites

1. **Local Emulator Target:** Start backend locally on port `3001` (`SCIP_ENFORCE_HTTPS=false`). Emulator reaches host loopback via `http://10.0.2.2:3001`.
2. **Staging HTTPS Target (Physical Device or Release APK):** Point the app's sync base URL to `https://staging.scip.example.gov` with a valid TLS certificate (Let's Encrypt or trusted CA — do **not** install self-signed CAs into production builds).
3. Prepare one test citizen account and one test field/desk officer or admin account (created on the isolated staging backend).

---

## 3. End-to-End Verification Checklist (10 Mandatory Flows)

| # | Flow | Steps | Expected Result | Pass / Fail |
| :-: | :--- | :--- | :--- | :---: |
| 1 | **HTTPS Connection & Schema Handshake** | Configure base URL (`https://...` in release or `http://10.0.2.2:3001` in debug). Trigger connectivity check (`GET /api/v1/sync/schema-version`). Attempt `http://<non-local-ip>` in release build. | Valid HTTPS returns `contractVersion: "v1.0.0"`, `serverSchemaVersion: 2`. Plain HTTP to remote host is blocked by Android Network Security Policy (`Cleartext HTTP traffic not permitted`). | [ ] |
| 2 | **Login (In-Memory Token)** | Sign in via `ScipSyncClient.login` with valid citizen email/password. Force-stop and relaunch app. | Login succeeds (`200`), returns active user profile. Bearer token is stored strictly in memory — after process kill, user is prompted to re-authenticate (no plaintext token on disk). | [ ] |
| 3 | **Initial Sync (Pull)** | Trigger `Sync Now` with empty cursor (`since = null`). | `GET /api/v1/sync/pull` populates Room DB with citizen's reports, scoped incidents, notifications, and saves `lastPulledAt` cursor. | [ ] |
| 4 | **Report Submission (Android → Web)** | Create a new grievance offline/online on Android with a 6-digit Indian PIN (e.g., `110001`). Trigger sync. Open Web portal `/citizen/reports` and `/track`. | Android generates UUID-based `REP-MOB-XXXXXXXX` ID. `POST /api/v1/sync/push` accepts ID. Same report appears on Web with matching title, PIN, category, and AI risk metadata. Public `/track` omits citizen PII. | [ ] |
| 5 | **Evidence Upload** | Attach a real JPEG/PNG photo via Android Photo Picker (`PickMultipleVisualMedia`). Sync report. Open report on Web. | `POST /api/v1/uploads` returns `/uploads/<uuid>.<ext>`. Image loads cleanly on Web with `X-Content-Type-Options: nosniff`. Attempting a renamed `.txt` file is rejected with HTTP `400`. | [ ] |
| 6 | **Pull Updated Status (Web → Android)** | On Web, log in as Officer/Admin and update the linked incident/report status to `in_progress` (`PATCH /api/v1/operations/incidents/:id/review`). On Android, trigger `Sync Now`. | Incremental `GET /api/v1/sync/pull?since=<cursor>` delivers the updated status and notification. Android Room DB and UI reflect `in_progress`. | [ ] |
| 7 | **Retry After Network Interruption** | Enable Airplane Mode on device. Submit a new report. Trigger sync (expect IO error). Disable Airplane Mode and trigger sync twice rapidly. | Offline attempt queues pending report safely with exponential backoff. Online retry succeeds once; duplicate retry with the same `idempotencyKey` returns `replayed: true` and creates **0** duplicate rows on server. | [ ] |
| 8 | **Conflict Handling (`server_newer`)** | Edit the same report on Web first (advancing server `updatedAt`). Push an older `clientUpdatedAt` version from Android. | Server retains the newer web record and returns `{ id, reason: "server_newer", serverStatus, serverUpdatedAt }` in `conflicts[]`. Android refreshes to server state without crashing. | [ ] |
| 9 | **Withdrawal & Tombstone Sync** | Withdraw a citizen report on Web (or on Android via `withdrawnIds[]`). Sync the other client. | `deleted_records` tombstone is recorded. Next Android `pull` receives `deletedReportIds: ["REP-MOB-..."]` and removes the withdrawn record cleanly from local state. | [ ] |
| 10 | **Logout & Token Revocation** | Tap `Sign Out` on Android (`POST /api/v1/auth/logout`). Replay the previous Bearer token via `curl` against `GET /api/v1/auth/me`. | Android clears in-memory token immediately. Server stores nonce in `revoked_tokens`; replaying the old token returns `401 Unauthorized`. | [ ] |

---

## 4. Sign-Off Record

- **Tester / Engineer:** ______________________
- **Date:** ______________________
- **Device / AVD Model & API Level:** ______________________
- **APK Variant & Version:** ______________________
- **Backend URL Tested:** ______________________
- **Overall Result:** `PENDING EXTERNAL EXECUTION`
