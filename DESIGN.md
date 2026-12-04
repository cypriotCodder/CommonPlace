# Commonplace design system

This document describes the current Commonplace user interface—an Apple Books–inspired, eye-friendly local study space built for sustained technical reading, applied practice, and active recall.

## Product character

Commonplace should feel like opening a calm, well-lit book on a quiet desk: never harsh on the eyes, never cluttered with dashboard noise.

- **Low-glare comfort first:** Avoid glaring pure white (`#ffffff`) and harsh pure black (`#000000`) reading canvases. Support **System**, **Light** (soft warm paper), **Sepia** (classic book paper), and **Dark** (warm low-glare charcoal) themes alongside **Small / Medium / Large** reading text sizes via the `Aa` appearance menu.
- **Content over chrome:** Keep persistent bars slim (`56px` frosted top bar, `244px` collapsible macOS/iPadOS-style sidebar) and place secondary forms (book upload, book metadata/deletion, source context, preset recommendation confirmation) behind clean on-demand disclosures.
- **Honest feedback:** Progress reflects actions taken and self-reported confidence, never proof of mastery. Notes show saving, saved, and retryable error states. AI sharing always requires explicit per-step consent naming the exact model and destination.

## Foundations

### Color tokens (`app/globals.css`)

All color palettes maintain WCAG 2.2 AA contrast (≥ 4.5:1 for text, ≥ 3:1 for UI boundaries) and adapt native browser controls via `<meta name="color-scheme" content="light dark">`, `:root { color-scheme: light dark }`, and `accent-color`.

- **Light (soft daylight):** canvas `#f5f5f2`, sidebar `#eeede7`, paper surface `#fcfcfa`, primary ink `#1d211f`, reading ink `#2b302d`, muted `#58605b`, accent `#255a49`.
- **Sepia (warm book paper):** canvas `#efe7d6`, sidebar `#e7dec9`, paper surface `#f8f2e4`, primary ink `#2c231a`, reading ink `#3b2f23`, muted `#615342`, accent `#704922`.
- **Dark (low-glare charcoal):** canvas `#161718`, sidebar `#1c1e20`, paper surface `#202224`, primary ink `#e8e6e0`, reading ink `#d5d2ca`, muted `#9e9d96`, accent `#72bda3`.
- **Feedback:** Calm sage tones for confirmation (`--ok-*`) and warm amber tones for corrections/errors (`--warn-*`), always paired with text headings rather than color alone.

### Typography

Zero external font requests; uses crisp local system reading stacks for instant rendering and offline privacy:

- **UI & controls:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", system-ui, sans-serif`
- **Reading prose, book covers & headings:** `"New York", "Iowan Old Style", Charter, "Palatino Linotype", Georgia, Cambria, serif`
- **Code & metadata:** `"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace`
- **Reading scale (`data-text-size`):** Small `16px` (`1.76` line-height), Medium `18px` (`1.82`), Large `20px` (`1.86`), constrained to `~64ch` line measure.

## Information architecture (3 destinations)

1. **Library (`LibraryView.tsx`):** Apple Books visual shelf of deterministic muted-cloth typographic book covers, live filter bar, collapsible **Add book** PDF/EPUB upload sheet, and an expandable selected-book inspector with at-a-glance status pills (last reading position, chapters read, AI scan coverage, accepted ideas, due review cards), primary **Continue reading / Read book** action alongside **Study** and **Analyze in AI Workspace**, local full-text search with direct **Read chapter** jumps, exact passage selection, attribution editing, and safe deletion.
2. **AI Workspace (`AiWorkspaceView.tsx`):** Slim book/provider strip (with technical estimates and run history tucked inside **Details & history**) above a single plain-English **Next Action** card (scan, continue, generate with Stage 2 presets/recommender, or review next draft) and two scannable card grids (**Ideas** with priority/selected filters and priority/chapter ordering, and **Drafts** with status filters). Clicking any card opens a focused right slide-over detail/review drawer with `Prev` / `Next` navigation, verbatim quote & chapter context inspection, **Read in Book Reader** deep-links, inline editing, and explicit review-before-accept confirmation.
3. **Study (`StudyView.tsx` & `BookReaderView.tsx`):** Slim 2-row header—clean segmented tabs (`Reading & Notes` | `Practice` | `Review Queue`) plus a primary **Read book** launcher above a borderless multi-select book toggle strip (`All books` + per-book chips with cover-color accents and due counts + an optional **Starter: Database indexing** toggle tucked out of the way once books are imported). Navigation syncs cleanly with URL query parameters for reload safety and browser Back/Forward:
   - **Full-focus Book Reader (`BookReaderView.tsx`):** Persists your reading position (`Book.lastUnitId`) and read chapters (`TextUnit.readAt`) in SQLite, supports direct chapter + passage highlight jumps from Digest, Practice, Review, and Library search, and offers direct on-page prose highlighting with a floating `Save passage` / `Add to notes` toolbar (while keeping the keyboard `<textarea>` clipper as fallback). Hides the app sidebar and Study bars behind one minimal `52px` frosted top bar (`← Study`, `Chapters`, reading progress, `Jump`, `Highlights`, `Notes`, `Aa`) with a hairline progress bar and a centered `~62ch` warm book page. **Chapters** (left slide-over drawer with `All` / `Key` filter, read checkmarks, and chapter importance badges) and **Notes** (right slide-over per-book notebook) open on demand and dismiss on `Esc` or outside click. Each key chapter starts with a single quiet collapsed **Chapter guide** pill and soft theme-calibrated inline highlights.
   - **Reading & Notes (Digest):** Accepted key ideas and saved passages for the selected book(s) beside collapsible **per-book notes** (350 ms debounced autosave and `beforeunload` protection).
   - **Practice:** Scoped to the selected book(s) with quiet inline `Challenge X of N` Previous / Next navigation, book-grouped challenge jumping, session progress hints, and expandable source passages (the built-in *Database indexing* scenario appears only when the starter toggle is enabled).
   - **Review Queue:** Distraction-free flashcard queue filtered strictly to the selected book(s), showing scoped due counts, book attribution, reveal, *"Review again"* rotation, and *"I feel confident"* (+24h scheduling), with optional keyboard shortcuts (`Space` reveal, `1` review again, `2` confident).
4. **Quick Switcher (`QuickSwitcher.tsx`, `⌘K` / `Ctrl+K`):** Native modal `<dialog>` accessible from any view or inside Book Reader (and via the top-bar **Jump** trigger) to filter and jump straight to destinations, books, or chapters of the active book.

## Responsiveness & accessibility

- Desktop (`> 900px`): `244px` sticky sidebar + centered content (`max-width: 1120px`).
- Narrow (`<= 900px`): Sidebar collapses to a clean horizontal top navigation bar; Reading & Notes stack vertically. Verified down to `320px` with zero horizontal overflow.
- Supports skip link, visible focus rings, `prefers-reduced-motion`, `prefers-reduced-transparency`, and `forced-colors: active`.
