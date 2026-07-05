# Fremgang Repo Investigation Report

A full-stack training-activity tracker (SvelteKit frontend + Express/SQLite backend).

## Security

| # | Issue | Location |
|---|-------|----------|
| S1 | **Hardcoded JWT secret** in source (comment even says "use env var"). Anyone with repo access can forge tokens for any user. | `server/src/index.ts:29` |
| S2 | **CORS wide open** (`cors()` with no allowlist) — any origin can hit auth'd endpoints. | `server/src/index.ts:19` |
| S3 | **JWT in localStorage** — vulnerable to XSS; HttpOnly cookie preferred. | `client-svelte/src/routes/login/+page.svelte:25` |
| S4 | **No password policy** — any non-empty password accepted (min length, complexity absent). | `server/src/index.ts:34-57` |
| S5 | **No email format validation**. | `server/src/index.ts:37` |
| S6 | **DB errors leaked to client** (`error: err.message`) in many responses. | `index.ts` multiple |
| S7 | **No security headers** (helmet/CSP/HSTS). | `server/src/index.ts` |
| S8 | **Global rate limit (100/15min) too loose for auth** — no separate stricter limiter on `/login`,`/register` (brute force). | `server/src/index.ts:20` |
| S9 | **No token revocation** — 30-day JWTs can't be invalidated if compromised. | `index.ts:87` |
| S10 | **bcrypt rounds = 10** — 12+ recommended for prod. | `index.ts:42` |

## Bugs

| # | Issue | Location |
|---|-------|----------|
| B1 | **Broken transaction in delete-activity** — nested callbacks in `db.serialize`; `res.status(500)` may fire after headers sent; ROLLBACK/COMMIT not coordinated with response. | `index.ts:189-211` |
| B2 | **`migrate-timestamps.ts` filter is wrong** — `r.timestamp.includes('-')` matches already-migrated local timestamps, causing re-migration/corruption. | `scripts/migrate-timestamps.ts:30` |
| B3 | **`change-password.ts` never calls `initDatabase()`** — on a fresh DB the `users` table doesn't exist. | `scripts/change-password.ts` |
| B4 | **Timestamp format mismatch** — migration converts to `sv-SE` local (`YYYY-MM-DD HH:mm:ss`), but `new Date()` parsing and `slice(0,16)` for `datetime-local` assume ISO `T` separator → broken in EventList edit and chart date parsing (Safari NaN). | `EventList.svelte:60`, `DataCharts.svelte` |
| B5 | **Dead/duplicate pagination code** — frontend calls `/api/events/all` then slices in memory; `events`/`currentPage`/`/api/events` paginated endpoint unused. | `+page.svelte:57`, `index.ts:215` |
| B6 | **Debug `console.log` left in production** (logs token store object). | `+layout.svelte:16,27,31` |
| B7 | **`Header.svelte` uses `get(isAuthenticated)`** outside reactive context — logout button won't reactively show/hide; should be `$isAuthenticated`. | `Header.svelte:45` |
| B8 | **Svelte 5 deprecation** — `on:click`/`on:change` used in Header, EventForm, ExportButton while project is on Svelte 5.39 (should be `onclick`/`onchange`). | several |
| B9 | **Unused imports** (`get`, `token`) in EventForm and ExportButton. | `EventForm.svelte:4-5`, `ExportButton.svelte:3-4` |
| B10 | **`authFetch` reads token from localStorage**, bypassing the `token` store — can diverge from store state. | `auth.ts:8` |
| B11 | **`.gitignore` paths wrong** — references `client/` but actual dir is `client-svelte/` (some ignores ineffective). | `.gitignore:3,7,12` |
| B12 | **`bcrypt.compare` not wrapped in try/catch** in login — unhandled rejection if it throws. | `index.ts:82` |

## Performance

| # | Issue | Location |
|---|-------|----------|
| P1 | **Entire event history loaded on dashboard mount** via `/api/events/all` — no server aggregation; scales poorly. | `+page.svelte:42` |
| P2 | **`calculateProgress` + `calculateEstimatedCompletion` run in template loop** for every activity on every render (each does filter + sort + regression). O(activities × events) per reactivity tick. Memoize via `$derived`. | `ActivityProgress.svelte:211-216` |
| P3 | **No DB indexes** on `events.activity_id`, `events.timestamp`, `activities.user_id` — JOINs/WHERE do full scans. | `database.ts` |
| P4 | **SQLite not in WAL mode** — concurrent reads/writes block. Add `PRAGMA journal_mode=WAL;`. | `database.ts` |
| P5 | **Charts destroyed & recreated** on every filter change instead of `chart.update()`. | `DataCharts.svelte` |
| P6 | **`processVolumeData`/`processTimeOfDayData` re-iterate all events** on each chart rebuild. | `DataCharts.svelte` |
| P7 | **No cache headers** on static assets (`express.static` with no `maxAge`). | `index.ts:362` |
| P8 | **Client-side pagination of `allEvents`** defeats server pagination and keeps all data in memory. | `+page.svelte:74` |

## Proposed New Features

1. **Password reset via email** (currently CLI-only).
2. **Email verification on registration**.
3. **2FA / TOTP** for stronger auth.
4. **Account deletion & self-service data export (GDPR)**.
5. **PWA / offline support** — log without network, sync later; installable.
6. **Streaks, achievements, badges** — gamification.
7. **Quick-log / recurring entries** — one-tap for common activities.
8. **Activity categories/tags** (e.g. "Upper body").
9. **Notes & metadata per event** (sets, weight, duration, heart-rate for cardio).
10. **CSV import** (export already exists).
11. **Goal templates** (e.g., "10,000 pushups" preset).
12. **Session management** — view/revoke active tokens.
13. **Weekly email digest** of progress.
14. **REST API key / webhook** for third-party logging (watch, IFTTT).
15. **Auto theme** following OS preference.
16. **Unit tests + CI** — current `test` script exits 1.

### Top priority fixes
- **S1** (JWT secret), **B1** (transaction), **B4** (timestamp format), **P1/P3** (load + indexes), **S8** (auth rate limit).
