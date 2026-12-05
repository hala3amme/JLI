# JLI — Jordanian Liberal Initiative governance platform

Institutional memory and governance system ("أمانة السر"). Source of truth for requirements: `docs/JLI-master-spec-v2.5.pdf` (Arabic; extracted text in `docs/spec-extracted.txt`, order of words is jumbled, check the PDF when in doubt). Visual identity: `docs/brand/brand-guide-v1.pdf` and `docs/brand/logo-transparent.png`.

## Hard rules
- The product UI is **Arabic only, right to left**. Use Tailwind logical utilities (`ms-`, `ps-`, `text-start`), never left/right. Talk to the owner in English; all user-facing strings are Arabic.
- Brand tokens live in `frontend/src/index.css` (navy #0B1733, gold #D8AF5C, support blue #234990, deep blue #19366C, light #F3F5F8). Do not reintroduce the spec's older colors. Logo only on navy (its wordmark is white). Font: Dubai (web use confirmed by the owner); drop the .woff2 files in `frontend/public/fonts/` (Dubai-Regular/Medium/Bold), Cairo is the fallback until they exist.
- Monorepo: `frontend/` (React + Vite), `backend/` (NestJS + Drizzle + PostgreSQL), `shared/` (permission keys, zod schemas, API types; backend uses its CommonJS build, frontend aliases the TypeScript source). Run `pnpm --filter @jli/shared build` after editing `shared/`.
- Every rule is enforced in the backend; the frontend only reflects it. One global `SessionGuard` builds the request context; `AuditService.log(..., tx)` runs inside the same transaction as the action.
- `audit_logs` is append-only (trigger + REVOKE) with a SHA-256 hash chain. Never write code that updates or deletes it.
- Members are never deleted, only frozen. Locked minutes are never edited, only reopened with a reason as a new version.
- View As is read-only, enforced server-side in `SessionGuard`.
- Do not push to GitHub or create a remote until the owner (GitHub `hala3amme`) says so.

## Run locally
```
pnpm install
pnpm db:up                                   # Postgres 16 in Docker on port 5440
cp backend/.env.example backend/.env         # then set APP_ENCRYPTION_KEY (openssl rand -hex 32)
pnpm --filter @jli/shared build
pnpm --filter @jli/backend create-admin <username> "<الاسم>" "<temp password 10+ chars>"
pnpm dev                                     # backend :3001, frontend :5173 (proxies /api)
pnpm --filter @jli/backend test              # 150 tests against the real jli_test database (needs pnpm db:up)
pnpm --filter @jli/backend test:cov          # same, and FAILS if any coverage metric is under 85%
```
Test DB: `docker exec jli-postgres psql -U jli -c "CREATE DATABASE jli_test"` once.

## Testing rules
Every backend change ships with tests. Tests run against a real PostgreSQL (`jli_test`), not mocks, because the guarantees that matter (append-only audit log, hash chain, constraints, transactions) live in the database. Coverage gate (85% statements, branches, functions, lines) is enforced in `backend/jest.config.js` and in CI (`.github/workflows/ci.yml`). Add the test with the feature, in `backend/test/*.spec.ts`; shared fixtures are in `backend/test/helpers.ts`.

## Status
Phase 1 (login with 2FA, 15 permission keys, audit log, View As, member wizard, access reviews) is built.
Phase 2 (minutes wizard) is built: sources, transcript clean-up and lock, detailed minute with the Fidelity Guard, auto summary, Secretariat inbox and reader, versions, reopening, 90-day audio purge. Backend tests: 150, coverage above 93% on every metric.
Known gaps in phase 2:
- AI is a rule-based placeholder (`RuleBasedProvider`) behind the `AiProvider` interface: it cleans and structures text but cannot transcribe audio or read scanned PDFs. A Gemini or Whisper provider is one class once the client decides (cloud vs self-hosted).
- In-browser audio extraction (`frontend/src/lib/audio.ts`, ffmpeg.wasm) is written and builds, but has not been run against a real MP4 yet.
- Live recorder, Google Drive/Zoom link import, tus resumable upload and the background queue are not built (uploads are a single request; AI steps run inside the request).
- The Fidelity Guard's name check is a heuristic on titled names (الأستاذ، الدكتور…); an LLM check can sit on top later.
Phases 3 (committee workspaces, joint meetings, agenda, tasks) and 4 (analysis, reports, sovereign export) follow spec section 9.
Plan: https://claude.ai/artifact/Fvc28PLoTFYL9wsXedJmW2 (written in the planning conversation).

## Guesses to confirm with the client
Role names (member, liaison, coordinator, deputy_coordinator, secretary, secretary_assistant); 2FA recovery via recovery codes + audited Secretariat reset; "conditionally locked" keys (1, 3, 6, 9, 14) are flagged in the UI but not yet restricted to liaison/facilitator; Gregorian dates with Western digits.
