# Commonplace session handoff

Prepared 2 December 2026 from the active local workspace at `/Users/nedim/repo/CommonPlace`.

## Start here

Read `AGENTS.md`, `DESIGN.md`, `README.md`, and `docs/ai-providers.md` before making changes.

Commonplace is a local, single-user Next.js + React + TypeScript + SQLite (Prisma) study app. Do not reset the user's `data/commonplace.db` or `data/books/`.

## What was completed in the last session

1. **Direct Google Gemini API & Anthropic Claude API support (with optional n8n fallback):**
   - Installed `@google/genai` (`^3.6.1`) and `@anthropic-ai/sdk` (`^1.16.0`).
   - Added multi-provider server config in `lib/ai/config.ts`, provider adapters in `lib/ai/providers.ts`, and extended `lib/ai/contracts.ts`, `lib/ai/types.ts`, `lib/ai/jobs.ts`, `app/api/ai/runs/route.ts`, and `app/api/ai/runs/[id]/route.ts`.
   - Default provider priority: `gemini` → `claude` → `n8n` (optional `AI_PROVIDER` override). Secrets stay strictly on the server (`/api/ai/config` never leaks keys or tokens).
   - **Gemini** uses `@google/genai` Interactions API (`store: false`, `response_format` JSON Schema, `retries: { strategy: 'none' }`, `redirect: 'error'`).
   - **Claude** uses `@anthropic-ai/sdk` Messages API (`output_config.format` with `type: 'json_schema'` and an Anthropic-compatible schema without unsupported `minLength`/`maxLength`/`minItems`/`maxItems` keywords, `maxRetries: 0`, `redirect: 'error'`).
   - Existing `n8n` webhook integration remains working as a fallback; existing test harnesses (`tests/study.test.cjs`, `scripts/browser-server.cjs`) clear `GEMINI_API_KEY`/`GOOGLE_API_KEY`/`ANTHROPIC_API_KEY` so local `.env.local` keys are never hit accidentally during tests.

2. **Model presets & optional cheap-model preset recommender:**
   - Three UI presets per direct API provider:
     - **Fast & economical:** `gemini-3.5-flash-lite` / `claude-haiku-5-5`
     - **Balanced (default):** `gemini-4-hydrogen` (or `GEMINI_MODEL`) / `claude-sonnet-5-5` (or `ANTHROPIC_MODEL`)
     - **Deep academic:** `gemini-4-carbon` / `claude-opus-5-5`
   - Added `sampleBookExcerpts` in `lib/ai/sources.ts` (up to 3 excerpts from beginning/middle/end, ≤ 4,500 chars total) and `POST /api/ai/recommend` (`app/api/ai/recommend/route.ts`), which uses the active provider's fast classifier (`gemini-3.5-flash-lite` / `claude-haiku-5-5`) after explicit inline consent, displays complexity + rationale, pre-selects the preset, and resets the main analysis consent box without auto-starting analysis.

3. **Full Apple Books–inspired UI rebuild (3 destinations):**
   - Deleted the legacy 5-view UI components (`Shell`, `StudyDesk`, `Reading`, `Practice`, `Review`, `Books`, `BookAi`, `BookPractice`, `SavedPassages`, `FlowNavigation`) and temporary `/design` & `/design/folio` preview routes (`app/design/**`, `docs/layout-preview.md`, `docs/layout-folio.md`).
   - Installed `@phosphor-icons/react` and rebuilt the entire frontend in `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, and:
     - `app/components/StudyProvider.tsx` — preserves serialized queue, prototype import (`commonplace-study-v1`), notes/practice/review persistence, due-card derivation, plus 3-view navigation (`library` | `workspace` | `study`), study tabs (`read` | `practice` | `review`), and `activeBookId`.
     - `app/components/AppShell.tsx` — slim 244px macOS/iPadOS Apple Books sidebar (with desk progress & review shortcuts) collapsing cleanly below 900px, frosted 56px top bar, skip link, and heading focus management.
     - `app/components/AppearanceControl.tsx` — Apple Books `Aa` popover with **System / Light / Sepia / Dark** low-glare themes (`<meta name="color-scheme">` + FOUC-free inline init script) and **Small / Medium / Large** (`16px / 18px / 20px`) reading text size; native system fonts only (zero external font requests).
     - `app/components/LibraryView.tsx` — Apple Books visual shelf of muted-cloth typographic covers, live filter, expandable **Add book** sheet, local full-text search, keyboard/mouse exact passage selection, metadata editing, safe book deletion, and one-click jump to AI Workspace.
     - `app/components/AiWorkspaceView.tsx` — book picker, provider/preset selectors, **Recommend preset for this book…** flow, per-step consent, resumable start/pause/continue controls, draft cards with inline original-context inspection, edit/accept/discard, and jump to Study.
     - `app/components/StudyView.tsx`, `StudyReading.tsx`, `StudyPractice.tsx`, `StudyReview.tsx` — segmented tabs (**Reading & Notes** | **Practice** | **Review Queue**), centered serif reading column with collapsible side notes (`useNotes.ts` unchanged), `From your books` saved passages, curated Database indexing + book practice cards, and distraction-free recall flashcards.
   - Updated `DESIGN.md`, `README.md`, `.env.ai.example`, and added `docs/ai-providers.md`.

## Fresh verification results (2 December 2026)

All checks passed after the final edit:
- `npm run lint` — passed (0 errors, 0 warnings)
- `npm run typecheck` — passed
- `npm test` — 7/7 passed (includes new `tests/ai-providers.test.cjs` testing Gemini, Claude, presets, `/api/ai/recommend`, and n8n fallback against local mock servers)
- `npm run test:e2e` — 18/18 passed across Chromium & WebKit (updated `tests/browser/journey.spec.ts` and `tests/browser/study-state.spec.ts`; includes WCAG 2.2 AA axe scans across Light, Sepia, and Dark themes, 320px reflow, reduced motion, zero external network requests, keyboard flows, and AI Workspace provider/preset/recommender flows)
- `npm run build` — passed

- `npm audit` — passed (0 vulnerabilities; `next@15.5.29`, `@next/eslint-plugin-next@15.5.29`, `eslint@10.16.0`, `typescript-eslint@8.74.0`, `cross-spawn` updated, plus `effect@3.22.6` override for `@prisma/config`)
- **Live AI API smoke test** (read-only against real text from *A Philosophy of Software Design, 2nd Edition*, `data/commonplace.db` untouched):
  - **Gemini:** `gemini-3.5-flash-lite` passed preset recommendation (`balanced` / `intermediate`) and a live study batch (2/2 suggestions passed Zod validation and exact verbatim substring grounding). `gemini-4-hydrogen` accepted the request format but returned an upstream `503` high-demand error at test time.
  - **Claude:** `claude-haiku-5-5` passed preset recommendation (`balanced` / `intermediate`), and `claude-sonnet-5-5` passed a live study batch (3/3 suggestions passed Zod validation and exact verbatim substring grounding).

## Open follow-ups & not-yet-verified items

- **Live `gemini-4-hydrogen` / deep presets:** Re-test `gemini-4-hydrogen` (returned transient upstream `503` high demand) and optional deep presets (`gemini-4-carbon`, `claude-opus-5-5`) when desired.
- **Manual accessibility & device checks:** VoiceOver/screen-reader review and physical mobile/touch testing remain manual follow-ups beyond automated axe scans.
- **Potential next feature:** Upgrade AI Workspace from 2-chunk single-stage batches to a **2-stage tiered whole-book workflow** (fast model discovers & ranks passages across the book → deep model generates applied challenges & recall cards for chosen ideas), or build the manual subscription-chat workflow documented in `docs/subscription-study-plan.md`.
