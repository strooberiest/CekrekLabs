# CekrekLabs — Isolated Public Admin & Private Gallery Deployment Guide

© 2026 Chalisa Riani Putri — CekrekLabs. All rights reserved.

## 1. Architecture & Security Boundaries

Public traffic is split across three strictly isolated backend processes behind Nginx (zero wildcard `/api/` proxy, zero published host ports):

| Service | Entrypoint | Internal Docker Alias & Port | Responsibility | Explicitly Excluded |
| --- | --- | --- | --- | --- |
| **Admin & Catalog Service** | `server/adminPublicServer.mjs` | `admin-api:4178` | `/healthz`, `/api/admin/*` (RBAC), `/api/admin/uploads/*`, read-only `/api/catalog/sync` | `boothService.mjs`, `paymentService.mjs`, `ffmpegService.mjs`, camera, printer, SMTP, operator PIN, `/api/booth/*`, `/api/admin/camera*`, `/api/admin/printer*` |
| **Private Gallery Service** | `server/galleryPublicServer.mjs` | `gallery-api:4177` | `/healthz`, `/gallery/:secureToken`, `/api/gallery/:secureToken/*`, minimal gallery SPA static assets | `boothService.mjs`, `ffmpegService.mjs`, `paymentService.mjs`, `adminApi.mjs`, uploads, directory listing |
| **Payment Service** | `server/paymentPublicServer.mjs` | `payment-api:4176` | `/healthz`, `/api/webhooks/fintar`, Fintar QRIS payment endpoints | Booth hardware, admin dashboard, customer media |

**Local Booth Hardware (`server/boothService.mjs`)** stays strictly on the booth machine (`localhost`) and is **never** exposed to the public internet.

---

## 2. Mandatory Environment Variables (No Real Secrets in Git)

### `admin-api` (`server/adminPublicServer.mjs`)

> **Fail-Closed Startup:** `adminPublicServer.mjs` validates `ADMIN_SESSION_SECRET` and `ADMIN_ENCRYPTION_KEY` before binding any port. If either variable is missing, shorter than 16 characters, or uses a placeholder string, the process exits immediately with a non-zero exit code.

| Variable | Required | Example / Format | Purpose |
| --- | --- | --- | --- |
| `ADMIN_SESSION_SECRET` | **Yes** | Output of `openssl rand -hex 32` | HMAC-SHA256 signing/hashing of HTTP-only admin session tokens |
| `ADMIN_ENCRYPTION_KEY` | **Yes** | Output of `openssl rand -hex 32` | AES-256-GCM encryption at rest for active 6-digit CASH codes |
| `CEKREKLABS_ADMIN_DB_PATH` | Recommended | `/app/.admin-runtime/cekreklabs.sqlite` | Durable SQLite database path on bind-mounted volume |
| `CEKREKLABS_ADMIN_UPLOADS_DIR` | Recommended | `/app/.admin-runtime/uploads` | Durable directory for validated PNG/WebP/LUT admin uploads |
| `CEKREKLABS_GALLERY_DIR` | Optional | `/app/.gallery-runtime` | Read-only gallery metadata visibility in `/api/admin/galleries` |
| `ADMIN_COOKIE_SECURE` | Recommended | `true` | Forces `Secure` flag on `cekreklabs_admin_session` cookie behind HTTPS Nginx |
| `ADMIN_SERVER_HOST` | Optional | `0.0.0.0` | Bind address inside container |
| `ADMIN_SERVER_PORT` | Optional | `4178` | Internal container port (not published to host) |
| `FINTAR_MODE` | Optional | `live` | Displayed as payment mode metadata on admin overview |

### `gallery-api` (`server/galleryPublicServer.mjs`)

| Variable | Required | Example / Format | Purpose |
| --- | --- | --- | --- |
| `CEKREKLABS_GALLERY_DIR` | **Yes** (in Docker) | `/app/.gallery-runtime` | Explicit bind-mounted HDD folder containing `galleries/` and `sessions/` |
| `GALLERY_SERVER_HOST` | Optional | `0.0.0.0` | Bind address inside container |
| `GALLERY_SERVER_PORT` | Optional | `4177` | Internal container port (not published to host) |

### Host Bind Mount Variables (`deploy/docker-compose.services.yml`)

- `HOST_ADMIN_RUNTIME_DIR`: Dedicated durable host directory for admin SQLite + uploads (owned by UID `1000`, `node` user).
- `HOST_GALLERY_HDD_DIR`: Dedicated host HDD directory containing `galleries/` and `sessions/` (mounted `:ro` into `gallery-api`).
- **Never** mount `.booth-runtime`, `/mnt/data`, or host `/` into public containers.

---

## 3. Bootstrapping the First `SUPER_ADMIN` Account

There are **zero default credentials** in CekrekLabs. After starting `admin-api` with durable storage mounted, create the first `SUPER_ADMIN` interactively inside the container:

```bash
docker exec -it cekreklabs-admin-api node scripts/create-super-admin.mjs
```

---

## 4. Final Explicit Route Matrix

### `admin-api:4178` (`server/adminPublicServer.mjs`)

| Method & Path | Access | Notes |
| --- | --- | --- |
| `GET /healthz` | Public (internal) | Healthcheck `{ ok: true, service: "cekreklabs-admin" }` |
| `GET /api/catalog/sync` | Public (read-only) | Public pricing, active custom frames/filters/stickers/idols only. Zero admin secrets, PINs, or filesystem paths. |
| `GET /api/admin/uploads/:category/:filename` | Public (read-only) | Validated `frames`, `stickers`, `idols`, `luts`, `branding` assets only (`nosniff`). |
| `GET /api/admin/auth/bootstrap-status` | Public | Returns `{ hasAdminUsers: boolean }` only. |
| `POST /api/admin/auth/login` | Public (rate-limited) | Bcrypt verification + `HttpOnly; Secure; SameSite=Lax` cookie. |
| `POST /api/admin/auth/logout` | Public | Revokes session in SQLite and clears cookie. |
| `GET /api/admin/auth/me` | `OPERATOR` / `SUPER_ADMIN` | Returns current authenticated user. |
| `GET /api/admin/overview` | `OPERATOR` / `SUPER_ADMIN` | Single-source SQLite CASH stats + read-only gallery counts. No dual `paymentService` state, no `lpstat`/`system_profiler`. |
| `GET / POST /api/admin/cash-codes` & `POST /api/admin/cash-codes/:id/(cancel\|replace)` | `OPERATOR` / `SUPER_ADMIN` | `FREE` code creation restricted to `SUPER_ADMIN`. |
| `GET /api/admin/transactions` & `/export` | `OPERATOR` / `SUPER_ADMIN` | Single-source SQLite transactions + CSV/XLSX export. |
| `GET /api/admin/frames`, `/filters`, `/stickers`, `/idols` | `OPERATOR` / `SUPER_ADMIN` | Write (`POST`/`PUT`/`DELETE`) restricted to `SUPER_ADMIN`. |
| `GET /api/admin/galleries` & `DELETE /api/admin/galleries/:tokenHash` | `OPERATOR` (GET) / `SUPER_ADMIN` (DELETE) | Metadata listing; physical delete requires `:rw` gallery mount + `SUPER_ADMIN`. |
| `GET / PUT /api/admin/settings` | `OPERATOR` (GET) / `SUPER_ADMIN` (PUT) | App configuration stored in SQLite. |
| `GET / POST / PUT / DELETE /api/admin/users*` | `SUPER_ADMIN` only | User & role management. |
| `GET /api/admin/audit-logs` | `OPERATOR` / `SUPER_ADMIN` | Audit trail (never logs plaintext CASH codes or passwords). |
| `GET /api/admin/sessions/active` & `POST /api/admin/sessions/:id/(extend\|waive-overtime\|end)` | Authenticated → `501` | Intentionally disabled in isolated public mode (see Section 5). |
| `/api/admin/camera*`, `/api/admin/printer*`, `/api/booth/*`, `/api/payments/*`, all other paths | **Always `404`** | Strictly excluded from allowlist. |

### `gallery-api:4177` (`server/galleryPublicServer.mjs`)

| Method & Path | Access | Notes |
| --- | --- | --- |
| `GET /healthz` | Public (internal) | Healthcheck `{ ok: true, service: "cekreklabs-public-gallery" }` |
| `GET /gallery/:secureToken` | Unlisted token | Serves gallery SPA shell only when token syntax is valid (`[A-Za-z0-9_-]{22,128}`). |
| `GET /api/gallery/:secureToken` | Unlisted token | Returns gallery metadata & asset URLs (`404` invalid, `410` expired, `402` overtime-locked). |
| `GET /api/gallery/:secureToken/file/:assetKey` | Unlisted token | Streams validated media file with HTTP `Range` support. |
| `GET /api/gallery/:secureToken/download-all` | Unlisted token | Streams lossless STORE ZIP of session assets. |
| `GET /assets/*`, `/cekreklabs-logo.png`, `/favicon.*` | Public (read-only) | Minimal static assets for gallery SPA rendering. |
| Any `POST`/`PUT`/`DELETE` or non-gallery route | **`404` / `405`** | Zero public upload endpoints; zero admin/booth/payment exposure. |

---

## 5. Intentionally Disabled / Deferred Endpoints in Isolated Public Mode

To prevent **split-brain payment state** (running a second `paymentService.mjs` with its own local JSON file) and **hardware exposure**, the following endpoints are intentionally disabled on `adminPublicServer.mjs`:

1. **`/api/admin/camera` (`GET`/`PUT`) & `/api/admin/printer*` (`GET`/`PUT`/`POST`) → `404`**: Hardware discovery (`system_profiler`, `lpstat`) and Epson L3110 spooler controls belong exclusively to the local booth machine (`boothService.mjs`), never to the public internet.
2. **`/api/admin/sessions/active` & `/api/admin/sessions/:id/(extend|waive-overtime|end)` → `501 Not Implemented`**: Active booth session timers live inside `paymentPublicServer` / local booth runtime. Exposing them from `adminPublicServer` without a shared transactional payment store would read/write stale state.
3. **`POST /api/payments/cash/redeem` → `404` on `adminPublicServer`**: Redeeming a 6-digit CASH code both marks `cash_codes.status = 'USED'` in Admin SQLite and mints a paid booth session in `paymentService`. Until `paymentPublicServer` and `adminPublicServer` share a single authoritative transactional bridge/contract, public CASH redemption is not exposed on `adminPublicServer` to guarantee zero split-brain sessions.
4. **QRIS Fintar transactions in `/api/admin/overview` & `/api/admin/transactions`**: In isolated public mode, these endpoints report single-source SQLite `cash_transactions` + `cash_codes` honestly (`dataSource: "admin-sqlite-only"`), rather than instantiating a duplicate `paymentService` state file.
