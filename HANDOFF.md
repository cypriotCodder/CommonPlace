# Commonplace session handoff

Prepared 3 December 2026 from the active local workspace at `/Users/nedim/repo/CommonPlace`.

## Start here

Read `AGENTS.md`, `DESIGN.md`, `README.md`, and `docs/ai-providers.md` before making changes.

Commonplace is a local, single-user Next.js + React + TypeScript + SQLite (Prisma) study app.
- **Branch:** `main` at HEAD `5d7d58e` (2 local commits ahead of `origin/main` `d2a06ce`; not pushed).
- **Uncommitted working tree:** Contains the latest bugfix/UX polish pass (raised Stage 1/2 step caps, Continue-as-primary UX, `app/icon.svg`, and `COMMONPLACE_DIST_DIR` test isolation).
- **User data (do NOT reset):** `data/commonplace.db` and `data/books/` hold two imported EPUBs (*A Philosophy of Software Design, 2nd Edition* and *Vibe Coding The Future of Programming*) plus the user's in-progress Stage 1 run (`cmx6pp4lw00018o0xaaxjlulz`, currently `48 / 95` chunks scanned, 43 verified ideas).

## What was completed in the last session

1. **Dependency security audit (`npm audit` → 0 vulnerabilities) & commit `b1bfee0`:**
   - Updated `next` and `@next/eslint-plugin-next` to `15.5.29`, `eslint` to `10.16.0`, `typescript-eslint` to `8.74.0`, and `cross-spawn` via `npm audit fix`.
   - Added `"effect": "3.22.6"` override under `@prisma/config` in `package.json` (documented in `docs/verification.md`).
   - Committed the direct Gemini/Claude provider adapters, presets, `/api/ai/recommend`, 3-destination Apple Books–inspired UI rebuild, and doc updates as `b1bfee0`.

2. **2-stage tiered whole-book AI workflow (`5d7d58e`):**
   - **Additive SQLite migration:** `prisma/migrations/20261203000000_tiered_ai_workflow/migration.sql` adds `AiRun.mode`, `AiRun.stage`, `AiRun.generated`, `AiRun.targetCount`, new table `AiDiscovery`, and `AiSuggestion.discoveryId` (existing runs and `n8n` fallback remain safely on `mode = 'single'`).
   - **Stage 1 (Fast discovery & cross-book ranking):** Scans reading-order chunks (`4 chunks/call`) with the active provider's fast tier (`gemini-3.5-flash-lite` or `claude-haiku-5-5`), verifies every quote as an exact unique substring in SQLite, and runs 1 compact metadata-only cross-book ranking/dedup pass when `> 3` discoveries are found.
   - **Local curation:** Added `PATCH /api/ai/runs/[id]/discoveries` (`app/api/ai/runs/[id]/discoveries/route.ts`) supporting single toggles and bulk presets (`essential`, `recommended`, `all`, `none`), with optimistic UI toggles and error rollback in `app/components/AiWorkspaceView.tsx`.
   - **Stage 2 (Deep material generation):** `POST /api/ai/runs/[id]` with `{ action: 'generate', consent: true, provider?, preset? }` generates applied practice & active-recall drafts only for selected ideas (`2 ideas/call`) using the learner's chosen Stage 2 preset (`Balanced`, `Deep academic`, `Fast & economical`) with `±1,200` characters of server-verified surrounding context (`extractDiscoveryContext` in `lib/ai/sources.ts`), resolved strictly by `discoveryId` into `AiSuggestion`.
   - **Providers & schemas:** Added `requestDiscoveryBatch`, `requestDiscoveryRanking`, and `requestMaterialsForDiscoveries` in `lib/ai/providers.ts` (Gemini Interactions API with `store: false` and no retries; Claude Messages API with Anthropic-compatible `json_schema` and `maxRetries: 0`).
   - **Live 2-stage smoke test** (read-only against real chapters of *A Philosophy of Software Design, 2nd Edition*, DB untouched):
     - **Gemini:** `gemini-3.5-flash-lite` passed Stage 1 discovery (4/4 verbatim-verified), Stage 1b ranking (4/4 ranked), and Stage 2 generation (2/2 valid study materials); `gemini-4-hydrogen` accepted the request format but returned transient upstream `503` (*high demand*) during testing.
     - **Claude:** `claude-haiku-5-5` passed Stage 1 discovery (4/4 verbatim-verified) and Stage 1b ranking (4/4 ranked); `claude-sonnet-5-5` passed Stage 2 generation (2/2 valid study materials).

3. **Uncommitted follow-up fixes (ready to review & commit):**
   - **Fixed frequent Stage 1 pauses (`48 / 95`):** Raised `generationLimits.discoverySegmentChunks` from `24` → `200` (50 fast calls/step, scanning normal books in 1 uninterrupted pass while keeping **Pause discovery** always available) and `generateSegmentIdeas` from `12` → `24` in `lib/ai/contracts.ts` and `docs/ai-providers.md`.
   - **Stage 1 continuation UX (`app/components/AiWorkspaceView.tsx`):** Promoted **Continue Stage 1 discovery** to the primary button when paused mid-book (with **Start fresh discovery** secondary), added an explicit pause-count explanation, and guarded `POST /api/ai/runs/[id]` with a non-empty `targetRunId` check.
   - **Console `404` fixes:** Added `app/icon.svg` to eliminate `GET /favicon.ico 404`, and fixed `tests/ai-providers.test.cjs` to set `COMMONPLACE_DIST_DIR: '.next-ai-provider-tests'` (matching `next.config.mjs`) instead of `NEXT_DIST_DIR` so test runs never overwrite `.next/` while `npm run dev` is active.

## Fresh verification results (3 December 2026)

All checks passed after the final edit:
- `npm audit` — **0 vulnerabilities**
- `npm run lint` — **passed** (0 errors, 0 warnings)
- `npm run typecheck` — **passed**
- `npm test` — **7/7 passed** (`tests/ai-providers.test.cjs` covers Gemini & Claude 2-stage discovery, cross-book ranking, curation, Stage 2 generation, Anthropic schema rules, acceptance into Practice & Review, `mode: 'single'`, `n8n` fallback, invalid-quote rejection, and `/api/ai/recommend`)
- `npm run test:e2e` — **18/18 passed** across Chromium & WebKit (`tests/browser/study-state.spec.ts` covers the full tiered UI flow, consent resets, optimistic checkbox toggling, WCAG 2.2 AA axe scans, and 320px reflow)
- `COMMONPLACE_DIST_DIR=.next-verify npm run build` — **passed** (Next.js 15.5.29; `.next-verify` cleaned up afterward so `.next` was not disturbed)

## Open follow-ups & next steps

- **Commit the uncommitted fixes:** Review and commit the 6 modified/added files (`lib/ai/contracts.ts`, `app/components/AiWorkspaceView.tsx`, `app/icon.svg`, `tests/ai-providers.test.cjs`, `docs/ai-providers.md`, `tsconfig.json`, and this `HANDOFF.md`) on `main` (and push if requested).
- **Verify any remaining console `404`:** Ask the user if any `404` still appears after restarting `npm run dev` (and get the exact URL if so).
- **Finish the user's real-book run:** The user can click **Continue Stage 1 discovery** on *A Philosophy of Software Design, 2nd Edition* (`48 / 95` → `95 / 95`) to test whole-book cross-book ranking and Stage 2 generation live in the UI.
- **Re-test `gemini-4-hydrogen` / deep presets:** Re-test `gemini-4-hydrogen` (transient `503` high demand earlier) and deep presets (`gemini-4-carbon`, `claude-opus-5-5`) when desired.
- **Manual accessibility & device checks:** VoiceOver/screen-reader review and physical mobile/touch testing remain manual follow-ups beyond automated axe scans.
- **Potential next features:** Manual subscription-chat workflow (`docs/subscription-study-plan.md`), or multi-concept study desks beyond Database indexing.
