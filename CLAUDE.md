# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- **Start server:** `npm run start` (runs on http://localhost:3000)
- No test suite, linting, or build process configured

## Architecture

German-language appointment booking system for a hairdresser (single-user). SPA with Express v5 backend and vanilla JS frontend.

**Backend:** `server.js` (Express v5, REST API, auth, validation) + `database.js` (SQLite via better-sqlite3, schema, migrations, all prepared statements)

**Frontend:** `public/index.html` (login screen + app shell + modals), `public/app.js` (all client logic), `public/style.css` (CSS variables theming)

### Authentication

Session-based auth using `express-session` with `connect-loki` persistent store. Default password is `admin` with forced change on first login. Auth routes (`/api/auth/*`) are unprotected; all other `/api/*` routes require `requireAuth` middleware. The `api()` frontend helper auto-redirects to login on 401.

### Database

SQLite with WAL mode and foreign keys enforced. Tables: `settings`, `customers`, `services`, `appointments`, `customer_templates`. All queries use pre-compiled prepared statements exported as `stmt` from `database.js`. Foreign keys use `ON DELETE CASCADE` — deleting a customer automatically removes their appointments and templates. `database.js` includes an auto-migration that adds CASCADE to existing tables if missing.

### API patterns

- All route handlers wrapped in `asyncHandler()` for error forwarding to the global error handler
- `parseId()` validates `:id` params as positive integers
- `validateDate()` / `validateTime()` enforce format before DB queries
- Appointment create/update checks for time overlaps via `overlappingAppointments` prepared statement
- Services use soft-delete (active flag); customers use hard-delete with CASCADE

### Security middleware

helmet (CSP), express-rate-limit (500/15min API, 10/15min login), express.json limit (100kb), bcryptjs for password hashing. Session cookies are httpOnly + sameSite=lax. Enable `secure: true` on cookies when deploying with HTTPS.

### Frontend data flow

- `api()` wraps fetch — checks HTTP status, shows German error alerts, throws on failure
- `escapeHtml()` used on all user content before rendering via innerHTML
- Client state: `currentDate`, `allCustomers`, `allServices` globals
- Modal-based UX with context-aware return navigation (editing from detail view returns to detail, not list)
- Customer search and customer list search are debounced (250ms)
- Day view timeline dynamically expands beyond 8:00-18:00 if appointments exist outside that range

### Key domain patterns

- Services have duration but **no visible price** (billing handled externally)
- Customer templates are reusable appointment presets (notes, service, duration) tied to a customer
- Auto-calculated end time triggers on both service change and start time change
- Overlapping appointments are rejected server-side (409 conflict)

## Language

All UI text and API error messages are in German. Keep all user-facing strings in German.

## Deployment

Deployed on Railway. `Procfile` runs `node server.js`. `trust proxy` is set to `1` so secure cookies and rate limiting work correctly behind Railway's reverse proxy. `NODE_ENV=production` enables `secure: true` on session cookies and `upgradeInsecureRequests` in CSP.

## Environment variables

- `PORT` — server port (default: 3000)
- `SESSION_SECRET` — session signing key (auto-generated if not set; set explicitly in production)
- `NODE_ENV` — set to `production` on Railway for secure cookies and CSP upgrades
