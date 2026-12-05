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
- The repo is on GitHub (`hala3amme/JLI`, public). Never push to `main` directly: every change goes on a branch, is pushed only when the owner asks, and reaches `main` through a pull request that the owner (`hala3amme`) reviews and merges. Never merge a PR yourself. Every PR against `main` is reviewed by Claude (`.github/workflows/claude-review.yml`, needs the `ANTHROPIC_API_KEY` repo secret) before the owner merges.

## Run locally
```
pnpm install
pnpm db:up                                   # Postgres 16 in Docker on port 5440
cp backend/.env.example backend/.env         # then set APP_ENCRYPTION_KEY (openssl rand -hex 32)
pnpm --filter @jli/shared build
# On first startup the backend seeds a super admin (SEED_ADMIN_USERNAME, default "superadmin"). If SEED_ADMIN_PASSWORD is empty
# a random password is generated and printed once in the backend log. First login: change password, enrol 2FA, then add members.
pnpm dev                                     # backend :3001, frontend :5173 (proxies /api)
pnpm test                                    # all three packages
pnpm test:cov                                # same, and FAILS if any coverage metric is under 85% in any package
# backend tests run against the real jli_test database (needs pnpm db:up); frontend tests mock the API
```
Test DB: `docker exec jli-postgres psql -U jli -c "CREATE DATABASE jli_test"` once.

## Testing rules
Every change ships with tests, in all three packages, and each package enforces a minimum of 85% on statements, branches, functions and lines (`backend/jest.config.js`, `frontend/vite.config.ts`, `shared/vitest.config.ts`; CI runs them all). Backend tests run against a real PostgreSQL (`jli_test`), not mocks, because the guarantees that matter (append-only audit log, hash chain, constraints, transactions) live in the database: add specs in `backend/test/*.spec.ts` with the helpers in `backend/test/helpers.ts`. Frontend tests (Vitest + Testing Library) mock the network layer with `installApi()` from `frontend/test/utils.tsx`: add `frontend/test/*.test.tsx` for every page or component you touch.

## Status
Phase 1 (login with 2FA, 15 permission keys, audit log, View As, member wizard, access reviews) is built.
Phase 2 (minutes wizard) is built: sources, transcript clean-up and lock, detailed minute with the Fidelity Guard, auto summary, Secretariat inbox and reader, versions, reopening, 90-day audio purge. Backend tests: 150, coverage above 93% on every metric.
Known gaps in phase 2:
- AI is a rule-based placeholder (`RuleBasedProvider`) behind the `AiProvider` interface: it cleans and structures text but cannot transcribe audio or read scanned PDFs. A Gemini or Whisper provider is one class once the client decides (cloud vs self-hosted).
- In-browser audio extraction (`frontend/src/lib/audio.ts`, ffmpeg.wasm) is written and builds, but has not been run against a real MP4 yet.
- Live recorder, Google Drive/Zoom link import, tus resumable upload and the background queue are not built (uploads are a single request; AI steps run inside the request).
- The Fidelity Guard's name check is a heuristic on titled names (الأستاذ، الدكتور…); an LLM check can sit on top later.
Phase 3 is built: committee windows with the three work modes, decisions extracted from approved minutes, tasks with evidence and human-only closing, Say-Do ratio, the Coordinator's agenda centre with Board sessions, joint meetings (date agreement, joint minute with partner review), private committee channels with access permits, My Action Inbox and the six-committee radar. Tests: backend 198, frontend 116, shared 15 (phase 3), all above 93% coverage.
Known gaps in phase 3: who may grant a permit (a coordinator of either committee) and the "conditionally locked" keys are guesses; no milestones, plan-vs-reality timeline or conflict radar (phase 4); task merging (`master_task_id`) is a column only.
Phase 4 is built: milestones and the plan-vs-reality timeline at four levels (weekly, half-month, monthly, quarterly) with drift, a horizontal and vertical conflict detector, the three reports (weekly and half-month internal with an optional anonymous shadow appendix; the public monthly report never carries it and is locked by a database trigger once published), click-through from every number to its records, the six-field corrections clause (a correction rides in the next monthly report), anonymous meeting-quality indicators with three paths per committee, and an AES-256-GCM encrypted sovereign backup.
Tests now: backend 236, frontend 137, shared 15, all above 90% on every metric.
Known gaps in phase 4: the backup is JSON only (no PDF: Arabic PDF needs a shaping engine and an embedded font, not yet chosen); a 90-day purge reminder or audio export before purge is not built; meeting-quality indicators are simple heuristics (resolution and dispersion), not an LLM judgement; conflicts consider approved records only and no ownership of "drafts" exists to hide; week starts on Sunday and 'half-month' is 1-15 / 16-end (guesses); report access is key 9 plus Secretariat or coordinator (guess).
Still open for the whole product: the real AI provider, production Dockerfiles and a reverse proxy, background queue, live recorder and tus uploads, email or other notifications.
Plan: https://claude.ai/artifact/Fvc28PLoTFYL9wsXedJmW2 (written in the planning conversation).

## Guesses to confirm with the client
Role names (member, liaison, coordinator, deputy_coordinator, secretary, secretary_assistant); 2FA recovery via recovery codes + audited Secretariat reset; "conditionally locked" keys (1, 3, 6, 9, 14) are flagged in the UI but not yet restricted to liaison/facilitator; Gregorian dates with Western digits.

## Where the rest is written down
- `docs/OPEN_ITEMS.md`: every unfinished, unverified or undecided item (read this before planning new work).
- `docs/DECISIONS.md`: decisions by the owner, architecture rationale, guesses, delivery history.
- Permission keys 2, 8, 11 and 15 exist but no feature checks them yet.
