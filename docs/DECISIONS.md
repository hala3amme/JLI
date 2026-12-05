# Decisions and history

How the project got its shape, who decided what, and which choices are still guesses.

## Source of truth
- Requirements: `JLI-master-spec-v2.5.pdf` (Arabic), treated as the BRD.
- **Brand guide v1 (2 Nov 2026) overrides the spec's visual identity.** Spec colours (`#0F172A`, `#D4AF37`) and
  fonts (Cairo/Tajawal) were replaced by the guide's navy `#0B1733`, gold `#D8AF5C`, support blue `#234990`,
  deep blue `#19366C`, light `#F3F5F8`, and the Dubai font. The guide itself calls its values approximations
  taken from the logo. The logo's wordmark is white, so it appears on navy surfaces only.
- The product UI is Arabic only and right to left; all discussion with the owner is in English.

## Decisions made by the owner
| Decision | Detail |
|---|---|
| Project location | `~/Projects/JLI`, later pushed to GitHub account `hala3amme` |
| Monorepo | `frontend/` and `backend/` in separate folders (plus `shared/`) |
| Dubai font | Web use confirmed (files still to be added) |
| Super admin | A super admin is seeded on first startup to add all other users |
| Testing | Every change ships with unit tests; at least **85 %** coverage on all code, enforced in CI |
| Repository | Public repo `hala3amme/JLI` |
| Change workflow | Nothing is pushed to `main` directly: every change goes through a pull request against `main` that the owner reviews and merges |
| Merge rules on `main` | Two GitHub rulesets. *main: always* (no bypass): pull request required, CI `test` must pass on an up-to-date branch, no force push or deletion. *main: owner approval*: one approval from a code owner (`.github/CODEOWNERS` names `hala3amme`), given after the latest push; the repository admin may bypass it only through a pull request, so the owner's own pull requests merge without self-approval |
| Commit identity | Commits use the GitHub no-reply address `5744281+hala3amme@users.noreply.github.com` (the history was rewritten once to remove a personal address) |

## Architecture decisions and why
| Choice | Reason |
|---|---|
| PostgreSQL 16, spec's schema kept | Spec section 8 is Postgres; triggers give database-level guarantees |
| Not Supabase-hosted | Hosted auth is email/phone-centred and a foreign region conflicts with spec 1.5; schema stays compatible |
| Own auth: username + Argon2id + TOTP, server-side sessions | Spec requires username login and mandatory Google Authenticator 2FA |
| NestJS + React in two folders | Owner's monorepo request; permission checks live only in the API |
| One `can()`-style guard + audit in the same transaction | An action cannot succeed without its fingerprint |
| `AiProvider` interface | Lets the client choose cloud vs self-hosted AI without touching the rest of the system |
| Triggers for locks | Transcript, approved minutes, published reports, messages and audit rows cannot be rewritten even by a bug |
| Deterministic Fidelity Guard | Same edit always gets the same verdict; no model can approve a contradiction |
| Real PostgreSQL in backend tests | The guarantees that matter live in the database |

Originally planned but **not** implemented: pg-boss queue, server-sent events, MinIO storage (see `OPEN_ITEMS.md` C).

## Design choices that are still guesses
Listed with their defaults in `OPEN_ITEMS.md` section A: role names, who grants a message permit, what
"conditionally locked" keys restrict, 2FA recovery policy, calendar and digits, week/half-month boundaries,
report access, Treasury activation timing.

Other judgement calls made while building: the audit hash chain is assigned under a database lock (a
concurrency bug fixed in migration 0002); `DATE` columns are read as plain `YYYY-MM-DD` strings so server time
zone cannot shift them; reports are generated on demand from live data and frozen only when published; an
unclassified line under "Decisions" counts as approved; the unified inbox is computed live rather than stored.

## Delivery history
1. Plan written and approved (stack, 35-table schema, phases, open questions).
2. Phase 1: foundation, login + 2FA, permissions, audit log, View As.
3. Phase 2: minutes wizard, Fidelity Guard, Secretariat approval, versions, audio retention.
4. Phase 3: committee workspaces, tasks and Say-Do, agenda, joint meetings, private channels, inbox, radar.
5. Phase 4: timeline and conflicts, reports with corrections, shadow governance, encrypted backup.
6. Tests: 85 % gates added to all three packages; CI added after the GitHub token received `workflow` scope.
