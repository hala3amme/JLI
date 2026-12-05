# Open items

Everything that is **not finished, not verified, or not decided** as of the end of phase 4. Items are grouped
by who can move them forward. Spec references are to `JLI-master-spec-v2.5.pdf` (section numbers).

## A. Decisions needed from the client / owner

| # | Decision | Why it matters | Current default |
|--:|---|---|---|
| 1 | **AI provider and data sovereignty**: cloud AI (Gemini; best Jordanian-Arabic) or self-hosted (Whisper + an LLM on a GPU server)? | Spec 1.5 stresses sovereignty yet 7.2 recommends cloud AI that receives meeting audio. Decides cost, hardware and privacy. | `RuleBasedProvider`: cleans and structures text only; **cannot transcribe audio or read scanned PDFs** |
| 2 | **Hosting**: own server, Jordan-based host, or cloud region? Who runs backups and updates? | Decides Dockerfiles, storage, TLS and the backup plan. | Single server with Docker Compose |
| 3 | **Dubai font files** (`Dubai-Regular/Medium/Bold.woff2`) | Web use is confirmed, but the files are not in the repo. | Cairo fallback |
| 4 | **License** for the repository | The repo is public with no license, so by default all rights are reserved. | None |
| 5 | **Treasury (06) activation**: spec requires a double approval (Board + Secretariat). Build the switch now or later? | Committee 06 is suspended and read-only. | Flag exists; no activation screen |
| 6 | **Notifications**: in-app only, or also email / WhatsApp? | Needed for SLA, review and permission-expiry reminders. | In-app inbox only, no push |
| 7 | **Who may grant a private-message access permit** | Spec says "documented approval" without naming who. | A coordinator of either committee; 7-day permit |
| 8 | **"Conditionally locked" keys** (1, 3, 6, 9, 14): locked to which role exactly? | Spec marks them locked for the liaison/facilitator. | Flagged in the UI, not restricted |
| 9 | **Role names** (member, liaison, coordinator, deputy coordinator, secretary, secretary assistant) | Inferred from the spec's wording. | As listed |
| 10 | **Lost authenticator policy** | Spec is silent. | Recovery codes, plus an audited Secretariat reset; the Secretariat cannot reset itself |
| 11 | **Dates and numerals** | Gregorian or Hijri; Western or Arabic-Indic digits. | Gregorian, Western digits |
| 12 | **Planning conventions**: week start, half-month boundaries, report access rule | Used by the timeline and reports. | Week starts Sunday; half-month = 1-15 and 16-end; reports need key 9 plus Secretariat or coordinator |
| 13 | **Scale**: members, meetings per month, largest audio file | Sizing of storage, queue and AI cost. | Dozens of members, a few hundred meetings a year, 200 MB upload cap |
| 14 | **The prototype `JliGovernanceApp.jsx`** referenced by the spec was never provided | Screens were designed from the spec text. | Own design in the brand identity |

## B. Specified in the spec but not built

**Minutes pipeline (spec 3)**
- Live in-app recorder with 60-second autosave; Google Drive / Zoom link import; resumable (tus) uploads.
- Background processing with a realtime "ready" notice (AI steps currently run inside the request).
- Real transcription and PDF OCR (needs item A1). Word tables are handled; scanned PDFs are not.
- Reading real Word *review comments* back from a returned `.docx`; the Secretariat's comments are plain text.

**Permissions and views (spec 2, 4, 6)**
- Keys **2** (live facilitator mode), **8** (reveal speaker names), **11** (add Word review comments) and **15**
  (view coordinators' work) exist in the catalogue and in permission screens but **no feature checks them yet**.
- Committee-draft access permits for the Secretariat (spec 4.1, wing 3); only private-message permits exist.
- Sidebar live badges; the status stepper on joint meetings and agenda items (it exists on minutes only); work
  modes that fully hide the other modes' controls (modes exist as tabs).
- Briefing-pack PDF export from the analysis mode.
- Reminder jobs: permission-expiry notices, access-review due dates, SLA warnings. Expiry is enforced when
  permissions are read; nothing notifies anyone.

**Tasks and AI agents (spec 7.1)**
- Merging repeated tasks (`master_task_id` is a column only) and AI duplicate detection (agent 3).
- Milestone drift inference from decisions (agent 5): drift is computed from planned/actual dates, not inferred.
- On freezing a member, `handed_over_to` is stored but their open tasks are **not** reassigned.

**Reports and sovereignty (spec 5.5, 1.5)**
- PDF output of the sovereign backup (JSON only; Arabic PDF needs a shaping engine and an embedded font).
- An automatic backup before the 90-day audio purge, and a scheduler for it (a simple hourly timer runs the purge).

## C. Production readiness

- **Deployment**: production Dockerfiles, Compose file, reverse proxy with TLS, `COOKIE_SECURE=true`.
- **Planned in the architecture but not implemented**: pg-boss job queue, server-sent events, S3/MinIO storage.
  Uploads are plain files on local disk (`STORAGE_DIR`) and are **not encrypted at rest**; only the backup is.
- **Database role**: the app connects as the database owner, so the `REVOKE` on `audit_logs` does not bind it. The
  append-only guarantee relies on triggers. Use a separate low-privilege application role in production.
- **Secrets**: no rotation procedure for `APP_ENCRYPTION_KEY` (losing it makes TOTP secrets and exports unreadable).
- **Hardening not done**: per-IP rate limiting (only per-account lockout), TOTP code replay protection, security
  headers, CSRF review beyond `SameSite=Strict`, dependency audit, penetration test.
- **Operations**: database backup and restore procedure, monitoring and log shipping, migration rollbacks
  (migrations are forward-only).

- **Automated Claude review of pull requests** is postponed until there is Anthropic API credit. The workflow is
  ready on branch `ci/claude-pr-review` (closed PR #2): reopen it and add the `ANTHROPIC_API_KEY` repository secret.

## D. Verification debt (built, but not proven)

- **`ffmpeg.wasm` audio extraction has never run against a real MP4.** Only a mocked engine is unit-tested.
- Jordanian-dialect transcription quality is untested (no real provider yet).
- **No browser end-to-end tests** (Playwright): coverage comes from unit and integration tests. Phases 1 and 2
  were walked through by hand in a browser; phase 3 and 4 screens were rendered but not exercised by hand in full.
- Responsive layout on phones, accessibility audit, and large-data performance have not been checked.
- Meeting-quality indicators (resolution and dispersion) and the Fidelity Guard's name check are simple
  heuristics, labelled as such; they need real-world tuning with the client's minutes.

## E. Things to know

- Failed logins for an unknown username are logged against an internal `system` member (it cannot sign in).
- `docs/spec-extracted.txt` is a rough extraction with jumbled word order; always read the PDF.
- The original implementation plan (stack rationale, schema design, 14 open questions) was written as a Claude
  document; its decisions are summarised in `docs/DECISIONS.md`.
