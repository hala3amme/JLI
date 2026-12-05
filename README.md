# JLI — Institutional Memory & Governance Platform

[![CI](https://github.com/hala3amme/JLI/actions/workflows/ci.yml/badge.svg)](https://github.com/hala3amme/JLI/actions/workflows/ci.yml)

**منصة الذاكرة المؤسسية والحوكمة (أمانة السر) — المبادرة الليبرالية الأردنية**

JLI is the digital secretariat of the Jordanian Liberal Initiative. It turns meetings into an
institutional memory that cannot be lost or quietly rewritten: every meeting becomes a locked, versioned
minute; every decision becomes a trackable task; every action by every member leaves a tamper-evident
fingerprint; and the Secretariat can see, audit and report on all of it.

> **The product UI is Arabic only and right to left**, in the brand's navy and gold. This README is in
> English for developers. The requirements source is the Arabic *Master Technical Specification &
> Production Engineering Blueprint v2.5-FINAL* (`docs/JLI-master-spec-v2.5.pdf`), and the visual identity is
> in `docs/brand/brand-guide-v1.pdf`.

---

## Contents

1. [What it does](#what-it-does)
2. [Status](#status)
3. [Architecture](#architecture)
4. [Repository layout](#repository-layout)
5. [Getting started](#getting-started)
6. [Configuration](#configuration)
7. [Roles, permissions and the Secretariat](#roles-permissions-and-the-secretariat)
8. [Security and governance model](#security-and-governance-model)
9. [Data model](#data-model)
10. [API overview](#api-overview)
11. [Testing and CI](#testing-and-ci)
12. [Known gaps and decisions still open](#known-gaps-and-decisions-still-open)
13. [Documentation](#documentation)

---

## What it does

The organisation is a Board (committee `00`) plus six committees (`01` Recruitment, `02` Communication &
Media, `03` Secretariat, `04` Organisation, `05` Membership, `06` Treasury — currently **suspended** and
read-only). JLI covers the four delivery phases of the specification:

### Phase 1 — Foundation, security, permissions
- **Login by username plus mandatory 2FA** (Google Authenticator or any TOTP app), with one-time recovery
  codes. Passwords are Argon2id hashes; five failed attempts lock an account for 15 minutes.
- **15 Meta-style permission keys**, each permanent or temporary (auto-expiring), with a periodic *access
  creep* review (every 2 weeks, 1, 3 or 6 months) that the Secretariat works through.
- **Member wizard** run by the Secretariat: committees and roles (multi-hat supported), account details,
  permission keys. Members are **never deleted, only frozen**, with a recorded reason.
- **Append-only audit log** with a SHA-256 hash chain: every action is fingerprinted, and any edited or
  removed row is detected by the integrity check.
- **View As**: the Secretariat can preview the system as a role or a specific member. It is strictly
  read-only (enforced on the server), private messages are masked, there are three visual anti-slip layers
  (watermark, dashed amber frame, pinned exit bar), and every session is logged.

### Phase 2 — The four-step minutes wizard
1. **Sources** — audio, Word, PDF or pasted text. Audio is prepared **in the browser** (video stripped,
   16 kHz mono Opus) so video never reaches the server.
2. **Transcript** — AI clean-up, manual edits, then a **mandatory lock** that makes the transcript an
   immutable reference (also enforced by a database trigger).
3. **Detailed minute** — drafted from the locked transcript, edited by the committee, and checked by the
   **Fidelity Guard**: rewording passes; changing a number, a responsible person or a decision status is
   flagged red and must be reverted or justified in writing. The short minute is regenerated from the
   detailed one on every edit, so the two can never disagree.
4. **Secretariat approval** — a unified inbox with a 48-hour SLA, a three-tab reader, approve-and-lock or
   return with comments. Approved minutes are versioned (`v1.0`, `v1.1`, …); changing one requires a
   reasoned reopen request that the Secretariat approves. Audio is deleted 90 days after the final lock.

### Phase 3 — Committee workspaces and coordination
- **Committee windows** with three work modes (entry, execution, analysis); the suspended Treasury opens
  read-only.
- **Decisions** are extracted from approved minutes and classified approved / deferred / rejected /
  withdrawn. **Tasks** link to decisions and close only after the owner submits evidence **and a different
  person reviews it**; the AI's pre-check is advice and can never close a task. The **Say-Do ratio** is
  computed on approved decisions only.
- **Coordinator's centre**: committees propose agenda items; the coordinator accepts into a Board session,
  returns, defers or rejects. Accepted items import straight into the Board's minute.
- **Joint meetings** between two committees: agree the date (accept, counter-propose or decline with a
  reason), then draft a joint minute that the partner approves, returns or escalates to the Secretariat.
- **Private inter-committee channels**, readable only by the two committees. The Secretariat needs an
  **access permit** approved by a coordinator of either committee; messages are append-only and are masked
  in View As.
- **My Action Inbox** (what waits for *you*) and a live **six-committee radar** for the Secretariat.

### Phase 4 — Analysis, reports, sovereignty
- **Plan vs. reality timeline** at four levels (weekly, half-month, monthly, quarterly) with drift detection
  and a **horizontal and vertical conflict detector**.
- **Three reports**: weekly and half-month (internal, with an optional anonymous shadow-governance appendix)
  and the **public monthly report**, which never carries the appendix and is **locked by a database trigger
  once published**. Every number is clickable down to the records it was counted from.
- **Corrections clause** (*Istidrak*): a mistake in a published report is fixed by a later report, with six
  mandatory fields (error, previous text, amended text, causes, responsible, prevention).
- **Shadow governance**: anonymous meeting-quality indicators (resolution and dispersion) with three target
  paths per committee: conservative, balanced, optimistic.
- **Sovereign backup**: an AES-256-GCM encrypted export of minutes, decisions, tasks, plan and published
  reports (private messages and audio are deliberately excluded), fingerprint-checked on download.

---

## Status

All four phases are implemented and tested. What is **not** production-ready yet is listed honestly in
[Known gaps](#known-gaps-and-decisions-still-open). Most importantly, the AI is a rule-based placeholder
until the client chooses between a cloud AI and a self-hosted model.

| Package    | Tests | Coverage gate | Measured (statements / branches) |
|------------|------:|:-------------:|:--------------------------------:|
| `backend`  |   236 |     85 %      |          98.8 % / 94.5 %         |
| `frontend` |   137 |     85 %      |          98.5 % / 97.3 %         |
| `shared`   |    15 |     85 %      |             100 % / n/a          |

## Architecture

```
 Browser (React, Arabic RTL)                 reverse proxy (production)
   │  ffmpeg.wasm: strip video, 16 kHz mono         │
   │  same-origin HTTPS, httpOnly session cookie    │ /     -> frontend (static)
   ▼                                                │ /api  -> backend
 ┌───────────────────────────┐   ┌─────────────────▼───────────┐
 │ frontend (React + Vite)   │   │ backend (NestJS + Fastify)  │
 │ never touches the database│──▶│ SessionGuard → can() → rule │
 └───────────────────────────┘   │ audit row in the same tx    │
                                 └───────┬───────────┬─────────┘
                                         │           │
                          PostgreSQL 16  ▼           ▼  AI provider interface
                          (triggers: append-only     (rule-based now;
                          audit, locked transcript,  Gemini / Whisper later)
                          locked reports)            + local file storage
```

Principles that shape the code:

- **The backend enforces every rule.** The frontend only reflects them; hiding a button is never the
  protection.
- **One guard builds the request context** (who, which session, which permissions, whether in View As).
  Every action writes its audit row **inside the same database transaction**, so an action cannot succeed
  without leaving a fingerprint.
- **The database is the last line of defence.** Append-only tables, locked transcripts, locked approved
  minutes and published reports are enforced by triggers, so even a bug in application code cannot rewrite
  history.
- **AI is behind an interface** (`AiProvider`), so the cloud-versus-self-hosted decision does not touch the
  rest of the system.

### Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 19, Vite, TypeScript, React Router, TanStack Query, Tailwind CSS v4, Cairo font (Dubai once its files are added) |
| Backend | NestJS (Fastify adapter), TypeScript, Drizzle ORM plus raw SQL, `pg` |
| Database | PostgreSQL 16 |
| Auth | Own implementation: Argon2id (`@node-rs/argon2`), TOTP (`otplib`), server-side sessions |
| Documents | `mammoth` (Word to text, tables preserved) |
| In-browser audio | `ffmpeg.wasm` (self-hosted core, no CDN) |
| Tests | Jest (backend), Vitest and Testing Library (frontend, shared) |
| Tooling | pnpm workspaces, Docker Compose (development database), GitHub Actions |

## Repository layout

```
JLI/
├── frontend/   React app (Arabic, RTL): src/pages, src/components, src/lib; tests in test/
├── backend/    NestJS API: one folder per domain under src/; SQL migrations in src/db/migrations; tests in test/
├── shared/     Permission keys, committees, roles, zod schemas and API types used by both sides
├── deploy/     docker-compose.dev.yml (PostgreSQL for development)
├── docs/       The specification, the brand guide, the logo
├── CLAUDE.md   Rules and context for AI-assisted development sessions
└── .github/    CI workflow
```

Backend domains: `auth`, `members`, `audit`, `viewas`, `minutes` (with `ai`), `tasks`, `agenda`, `joint`,
`messages`, `inbox`, `planning`, `reports`, `shadow`, `exports`, `storage`.

## Getting started

**Requirements:** Node.js 24 (what development and CI use), pnpm 10, and Docker for the development database.

```bash
# 1. Install and build the shared package (the backend consumes its compiled output)
pnpm install
pnpm --filter @jli/shared build

# 2. Start PostgreSQL 16 in Docker on port 5440
pnpm db:up

# 3. Configure the backend
cp backend/.env.example backend/.env
#    then set APP_ENCRYPTION_KEY to the output of:  openssl rand -hex 32

# 4. Run the backend (:3001) and the frontend (:5173, which proxies /api to the backend)
pnpm dev
```

On the **first start** the backend applies all migrations and **seeds a super admin** (`superadmin` by
default). If `SEED_ADMIN_PASSWORD` is empty, a random password is generated and printed **once** in the
backend log, so copy it then. Open <http://localhost:5173>, sign in, and you will be asked to change the
password and enrol 2FA. From there the super admin creates every other member through the *Members* wizard.

Stop the database with `pnpm db:down` (data is kept in a Docker volume).

## Configuration

Backend environment variables (`backend/.env`):

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://jli:jli_dev_password@localhost:5440/jli` | PostgreSQL connection |
| `PORT` | `3001` | API port |
| `APP_ENCRYPTION_KEY` | none (**required**) | 64 hex characters (32 bytes). Encrypts TOTP secrets; the export key is derived from it. **Losing it makes enrolled 2FA and old exports unreadable.** |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS |
| `SESSION_HOURS` | `12` | Session lifetime after a full login |
| `STORAGE_DIR` | `./storage` | Where uploaded sources and exports are written |
| `MAX_UPLOAD_MB` | `200` | Upload size limit |
| `SEED_ADMIN_USERNAME` | `superadmin` | First-start super admin |
| `SEED_ADMIN_NAME` | `مدير النظام` | Its display name |
| `SEED_ADMIN_PASSWORD` | empty (a password is generated) | Its initial password, 10+ characters |
| `TEST_DATABASE_URL` | local `jli_test` | Used by the test suite only |

## Roles, permissions and the Secretariat

Roles (a member can hold several, across committees): member, liaison, coordinator, deputy coordinator,
secretary, secretary assistant. **The Secretariat** is whoever holds `secretary` or `secretary_assistant` in
committee `03`.

The 15 permission keys (defined in `shared/src/permissions.ts`):

| # | Key | # | Key |
|--:|---|--:|---|
| 1 | Upload and transcribe minutes | 9 | Export data and reports |
| 2 | Live meeting facilitator mode | 10 | View shadow governance *(Secretariat only)* |
| 3 | Edit the detailed minute and submit | 11 | Add review comments |
| 4 | Final approval, lock, reopen *(Secretariat only)* | 12 | Official correspondence for a committee |
| 5 | Daily execution update and KPIs | 13 | View other committees (read-only) |
| 6 | Move items to the Board agenda | 14 | Request reopening of an approved minute |
| 7 | Coordination and joint meetings | 15 | View coordinators' work (read-only) |
| 8 | Reveal speaker names in meeting quality | | |

## Security and governance model

| Guarantee | How it is enforced |
|---|---|
| Every member has an individual identity and 2FA | Username, password and TOTP; no shared accounts; recovery codes are single-use and hashed |
| Nothing happens without a fingerprint | One transaction writes the action and its audit row; a request-level interceptor also logs every state-changing call |
| The audit log cannot be edited | Triggers reject `UPDATE`, `DELETE` and `TRUNCATE`; `REVOKE` for the app role; the SHA-256 chain is verified by `GET /api/audit/verify` |
| A locked transcript never changes | Database trigger on `meeting_minutes_pipeline` |
| An approved minute never changes | Trigger; changing it needs a reasoned reopen request and creates version `v1.1` (old versions are append-only) |
| A published report never changes | Trigger; corrected only by the next report's corrections clause |
| Members are never deleted | No delete path exists; a member is frozen with a recorded reason |
| View As cannot act as someone else | `SessionGuard` rejects every non-GET request while previewing; blocked attempts are logged |
| Private messages stay private | Visible only to the two committees; the Secretariat needs a logged, time-limited permit; audit rows record *that* a message was sent, never its content |
| AI cannot decide | Evidence pre-checks are advisory; only a different human closes a task; the Fidelity Guard is deterministic code, not a model |
| No video, audio expires | The browser strips video before upload (the server also rejects video files); audio is purged 90 days after the final lock |
| Sovereignty | Self-hostable; AES-256-GCM encrypted backup; the AI provider is pluggable, including a self-hosted option |

## Data model

35 tables across six migrations (`backend/src/db/migrations`): the specification's four
(`meeting_minutes_pipeline`, `minute_source_files`, `member_permissions`, `audit_logs`) plus the tables the
specification names but does not define: members, committees, memberships, sessions, View As sessions,
permission reviews, meetings, fidelity flags, minute versions, comments and reopen requests, AI jobs,
decisions, tasks (with dependencies and evidence), agenda proposals, Board sessions, joint meeting requests
and responses, message threads, messages and access permits, milestones, reports, report corrections,
meeting-quality scores and data exports. Small additions to the spec's own tables: a unique
`(member_id, permission_key)`, the audit hash-chain columns, a `deleted_at` on source files, and foreign keys
from minutes to committees.

## API overview

All routes are under `/api` and require a signed-in session unless noted.

| Area | Routes (examples) |
|---|---|
| Auth | `POST /auth/login`, `/auth/2fa/enroll/start`, `/auth/2fa/enroll/confirm`, `/auth/2fa/verify`, `/auth/2fa/recover`, `/auth/password`, `/auth/logout`, `GET /auth/me` |
| Members and access | `/members`, `/members/:id/permissions`, `/members/:id/freeze`, `/members/:id/reset-2fa`, `/permission-reviews/due`, `/view-as/start`, `/view-as/stop`, `/audit`, `/audit/verify` |
| Minutes | `/minutes`, `/minutes/:id/sources/{text,file}`, `/extract`, `/purify`, `/lock-transcript`, `/detailed`, `/flags/:id`, `/submit`, `/approve`, `/return`, `/reopen-requests`, `/secretariat/inbox` |
| Work | `/tasks`, `/tasks/:id/{evidence,review,blockers}`, `/decisions`, `/committees/:code/say-do`, `/agenda/{proposals,sessions}`, `/joint`, `/messages/...`, `/me/inbox`, `/secretariat/radar` |
| Analysis | `/milestones`, `/timeline`, `/conflicts`, `/reports`, `/reports/:id/{drill,publish,corrections}`, `/shadow`, `/secretariat/exports` |

## Testing and CI

```bash
pnpm db:up
docker exec jli-postgres psql -U jli -c "CREATE DATABASE jli_test"   # once

pnpm test        # all three packages
pnpm test:cov    # same, and FAILS if any metric is under 85 % in any package
```

- **Backend tests run against a real PostgreSQL**, not mocks, because the guarantees that matter (append-only
  audit log, locks, constraints, transactions) live in the database. Fixtures are in `backend/test/helpers.ts`.
- **Frontend tests** mock the network layer (`installApi()` in `frontend/test/utils.tsx`) and render real pages.
- **Rule for contributors:** every change ships with tests. Coverage is gated at **85 %** on statements,
  branches, functions and lines in each package. GitHub Actions builds and runs all three suites on every push.

## Known gaps and decisions still open

> The complete, up-to-date list is in [`docs/OPEN_ITEMS.md`](docs/OPEN_ITEMS.md). This section is a summary.

**Decisions the client must make**
- **AI provider.** Audio and scanned PDFs currently go through a *rule-based placeholder*, which cleans and
  structures text but **cannot transcribe speech or read scans**. The choice is a cloud AI (Gemini: best
  Jordanian-Arabic quality, but meeting audio leaves the organisation) or a self-hosted model (Whisper on a
  GPU server: audio stays in-house). The `AiProvider` interface makes either a single class.
- **Hosting.** Not specified; the system is designed to run on one server with Docker.
- **Dubai font.** Its use on the web is confirmed; drop `Dubai-Regular`, `Dubai-Medium` and `Dubai-Bold`
  (`.woff2`) into `frontend/public/fonts/`. Cairo is the fallback until then.

**Not built yet**
- Production Dockerfiles, a reverse proxy and a background job queue (AI steps currently run inside requests).
- A live in-app recorder, Google Drive and Zoom link import, and resumable (tus) uploads.
- PDF output for the sovereign backup (JSON only; Arabic PDF needs a shaping engine and a font decision).
- In-browser audio extraction (`ffmpeg.wasm`) is written and unit-tested with a mocked engine, but has not
  been run against a real MP4.
- AI agents beyond transcript clean-up, minute drafting and evidence pre-check (for example duplicate-task
  merging and milestone drift inference) are not implemented.

**Assumptions to confirm** (marked as guesses in the plan): committee role names; who may grant a message
access permit (a coordinator of either committee); the "conditionally locked" permission keys (1, 3, 6, 9, 14)
are flagged but not yet restricted to the liaison or facilitator; Gregorian dates with Western digits; weeks
start on Sunday and "half-month" means 1-15 and 16-end; report access is key 9 plus Secretariat or
coordinator; the meeting-quality indicators are simple heuristics, not a judgement of people.

## Documentation

- `docs/OPEN_ITEMS.md` — **everything not finished, not verified, or not decided**, grouped by who can move it forward.
- `docs/DECISIONS.md` — who decided what, why the architecture looks the way it does, and which choices are still guesses.
- `docs/JLI-master-spec-v2.5.pdf` — the requirements (Arabic). `docs/spec-extracted.txt` is a rough text
  extraction (word order is jumbled, so always check the PDF).
- `docs/brand/` — the brand guide and logo. Palette: navy `#0B1733`, gold `#D8AF5C`, support blue `#234990`,
  deep blue `#19366C`, light `#F3F5F8`. The logo's wordmark is white, so it is shown on navy surfaces only.
- `CLAUDE.md` — project rules and context for AI-assisted sessions.

---

*License: not yet chosen. All rights are reserved by the owner until one is added.*
