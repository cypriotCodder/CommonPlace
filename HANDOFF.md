# Commonplace session handoff

Prepared 4 December 2026 from the active local workspace at `/Users/nedim/repo/CommonPlace`.

## Start here

Read `AGENTS.md`, `DESIGN.md`, `README.md`, and `docs/ai-providers.md` before making changes.

Commonplace is a local, single-user Next.js + React + TypeScript + SQLite (Prisma) study app.
- **Branch:** `main` at HEAD `904622e` (3 local commits ahead of `origin/main` `d2a06ce`; not pushed).
- **Uncommitted working tree:** Contains the navigation & UX redesign batch (persistent reading position `Book.lastUnitId`, URL query-param history sync + browser Back/Forward, direct chapter/highlight deep-links, Library at-a-glance status & `Continue reading`, and the redesigned AI Workspace with Next Action bar, Ideas/Drafts card grids, and slide-over detail/review drawers). Ready to review & commit once the user finishes testing.
- **User data (do NOT reset):** `data/commonplace.db` and `data/books/` hold two imported EPUBs (*A Philosophy of Software Design, 2nd Edition* and *Vibe Coding The Future of Programming*) plus the user's in-progress Stage 1 run (`cmx6pp4lw00018o0xaaxjlulz`, `48 / 95` chunks scanned, 43 verified ideas). Both additive migrations (`20261203120000_book_notes` and `20261203220000_reading_position`) are already applied cleanly to `data/commonplace.db`.

## What was completed in the last session

1. **Multi-book Study scope, per-book notes, reading guide highlights, and full-focus Book Reader — committed as `904622e`:**
   - **Additive migration (`20261203120000_book_notes`):** Added `Book.notes` (`TEXT NOT NULL DEFAULT ''`) so every book has its own persistent SQLite notebook (while keeping existing `database-indexing` notes untouched in `ConceptProgress`).
   - **Quick multi-select Study scope (`StudyView.tsx`, `StudyProvider.tsx`):** Slim 2-row Study header with segmented tabs (`Reading & Notes` | `Practice` | `Review Queue`), primary **Read book** button, and a borderless multi-select book strip (`All books`, individual book pills with Library cover-color dots and due counts, and an optional **Starter: Database indexing** toggle tucked off by default whenever books are imported).
   - **Scoped Study sub-tabs (`StudyReading.tsx`, `StudyPractice.tsx`, `StudyReview.tsx`, `useNotes.ts`):**
     - `StudyReading`: Clean Study digest (accepted key ideas + saved passages filtered by `?bookIds=` without duplicating quotes) + per-book debounced notes (`beforeunload` + `Retry save`).
     - `StudyPractice`: Filtered to selected book(s) with quiet inline `Challenge X of N · Previous / Next` navigation and book-grouped jump selector; starter scenario hidden unless toggled on.
     - `StudyReview`: Filtered strictly to selected book(s) with scoped `Review Queue (N)` badge and 1-click switch to all books if other books have due cards.
   - **AI-powered Reading Guide & Full-Focus Apple Books Reader (`BookReaderView.tsx`, `app/api/books/[id]/guide/route.ts`, `app/api/books/[id]/units/route.ts`, `lib/reading-highlights.ts`):**
     - Surfaces **all** `Essential`, `Useful`, and `Optional` discoveries from the book's latest non-empty AI run (plus manual saved passages) using exact SQLite `start`/`end` character offsets—zero extra AI calls.
     - Dedicated full-focus reading screen hiding the app sidebar behind a minimal `52px` frosted top bar (`← Study`, `Chapters`, reading position, `Highlights`, `Notes`, `Aa`) with a hairline 2px progress bar and centered `~62ch` serif book page.
     - Quiet collapsed **Chapter guide** pill under key chapter titles, soft theme-calibrated inline highlights (Light, Sepia, Dark) with click-to-inspect callouts, left slide-over **Chapters** drawer (`All` / `Key` filter + importance badges), and right slide-over **Notes** drawer (`Esc` / outside-click dismissal).
   - Also included the prior session's Stage 1/2 step-cap increases (`200` chunks / `24` ideas), `app/icon.svg`, and `COMMONPLACE_DIST_DIR` test isolation in `904622e`.

2. **Navigation, "never lose your place", Library status, and AI Workspace card-grid redesign — uncommitted (ready to test & commit):**
   - **Persistent reading position (`20261203220000_reading_position`, `app/api/books/[id]/position/route.ts`):** Added `Book.lastUnitId` in SQLite and `PATCH /api/books/[id]/position`; `BookReaderView` resumes automatically at your last chapter and persists chapter changes without cancelling in-flight chapter fetches.
   - **URL history & Browser Back/Forward (`StudyProvider.tsx`):** Syncs `?view=`, `?tab=`, `?read=`, `&unit=`, `&books=`, `&starter=` via `pushState` (view/tab/reader transitions) and `replaceState` (chapter turns / scope toggles) with `popstate` support so browser Back/Forward and reloads preserve your exact spot.
   - **Direct chapter & passage highlight deep-links (`StudyProvider.tsx`, `BookReaderView.tsx`, `StudyReading.tsx`, `StudyPractice.tsx`, `StudyReview.tsx`, `LibraryView.tsx`):** Added `unitId` to `StudyCard.source` and `ApprovedMaterial.passage`; clicking **Open in Reading** (Review), **Read in book** (Digest), **Open this passage in Book Reader** (Practice), or **Read chapter** (Library search hits) opens Book Reader straight to that chapter and auto-opens + scrolls to the matching highlight.
   - **Library status at a glance (`lib/books.ts`, `LibraryView.tsx`):** Enriched `GET /api/books` with `lastUnitId`/`lastLocation`/`lastOrdinal`, `acceptedCount`, and `latestAiRun` summary. Selected book inspector shows a calm status strip and promotes **Continue reading / Read book** as the primary button alongside **Study** and **Analyze in AI Workspace**.
   - **Redesigned AI Workspace (`AiWorkspaceView.tsx`, `app/globals.css`):**
     - Slim book/provider strip with technical estimates & run history tucked inside **Details & history** (plus a **Continue reading / Read book** button).
     - One plain-English **Next Action** card right at the top (Scan / Running / Paused + Continue / Stage 2 preset + recommender + Generate / Review next draft)—no more scrolling past 40+ items to reach Generate.
     - Two clean views: **`Ideas (N)`** card grid (filterable by `All`, `Essential`, `Useful`, `Optional`, `Selected`; orderable `By priority` or `By chapter`) and **`Drafts (M)`** card grid (filterable by status).
     - Clicking any idea box or draft box opens a focused right slide-over drawer (`IdeaDetailDrawer` / `DraftReviewDrawer`) with `Prev` / `Next` navigation, `Esc` / outside-click dismissal, verbatim quote & chapter context inspection, **Read in Book Reader** deep-links, inline wording edits, and explicit review-before-accept confirmation.
   - Updated `DESIGN.md` and `README.md` to match all new behaviors.

## Fresh verification results (3–4 December 2026)

All checks passed after the final edit:
- `npm run lint` — **passed** (0 errors, 0 warnings)
- `npm run typecheck` — **passed**
- `npm test` — **7/7 passed** (`tests/study.test.cjs` covers per-book notes, `/api/books/[id]/units`, `/api/books/[id]/position`, enriched `GET /api/books`, `?bookIds=` passage filtering, `source.unitId`, and backup/restore; `tests/ai-providers.test.cjs` covers `/api/books/[id]/guide` and full 2-stage Gemini/Claude workflows)
- `npm run test:e2e` — **20/20 passed** across Chromium & WebKit (`tests/browser/journey.spec.ts` and `tests/browser/study-state.spec.ts` cover multi-book Study scope, full-focus Book Reader + slide-over drawers, Chapter guide pill & inline highlights, reading position persistence, `page.goBack()`, Review → exact highlight deep-link, Library status strip, redesigned AI Workspace card grids & detail/review drawers, WCAG 2.2 AA axe scans, and 320px narrow reflow)
- `COMMONPLACE_DIST_DIR=.next-verify npm run build` — **passed** (Next.js 15.5.29; `.next-verify` cleaned up afterward and removed from `tsconfig.json`)

## Open follow-ups & next steps

- **Review & commit uncommitted changes:** Once the user has tested the redesigned AI Workspace, Library status strip, and Book Reader deep-links in `npm run dev` (restart `npm run dev` once if it was running before `Book.lastUnitId` was migrated), review and commit the 21 modified/untracked files on `main` (and push if requested).
- **Finish the user's real-book run:** Click **Continue Stage 1 discovery** on *A Philosophy of Software Design, 2nd Edition* (`48 / 95` → `95 / 95`) to test whole-book ranking, the Ideas card grid, Stage 2 draft generation, and full-book reading highlights live.
- **Remaining UX improvements discussed earlier (if desired next):**
  - **Direct on-page text highlighting in Book Reader** (floating `Save passage` / `Add to notes` action on rendered prose selection, keeping the keyboard `<textarea>` clipper as fallback).
  - **Mark chapters read + quick switcher (`⌘K` / `Ctrl+K`) + Review keyboard shortcuts** (`Space` reveal, `1` again, `2` confident).
- **Manual accessibility & device checks:** VoiceOver/screen-reader review and physical mobile/touch testing remain manual follow-ups beyond automated axe scans.
