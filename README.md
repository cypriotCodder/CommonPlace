# Commonplace

Commonplace is a local, single-user study app. Database indexing is the first complete concept.

## Run locally

Use Node.js **22.13 or newer** and npm. Run `npm install`, then `npm run dev`, and open http://127.0.0.1:3000. Stop the server with Ctrl+C. Startup creates the local database when absent and applies pending SQLite migrations. For production mode, run `npm run build`, then `npm start`. Both servers bind to loopback.

### macOS desktop app (`Commonplace.app`)

On macOS (Apple Silicon / Intel with Xcode Command Line Tools), run `npm run mac:install` to build and install a standalone native `Commonplace.app` into `~/Applications/Commonplace.app` (searchable in Spotlight and pinnable to the Dock). Launching the app automatically starts the local Next.js server on `127.0.0.1` (or attaches to an already-running `npm run dev` on port 3000) inside a native `WKWebView` window, and quitting (`⌘Q` or closing the window) stops any server it started. To use a custom app icon, save a `1024×1024` PNG to `assets/app-icon.png` and run `npm run mac:icon` (opaque square images are automatically framed inside a macOS squircle).

`npm run check` runs lint, type generation/type checking, extraction and API tests, Chromium/WebKit browser tests, and the production build. Before the first browser test, run `npx playwright install chromium webkit`. Individual commands are `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, and `npm run build`.

Tests use authored small PDF/EPUB fixtures, temporary databases, and separate local servers and compilation directories. They do not write to your study database. Browser coverage includes keyboard actions, save-error recovery, exact passage persistence, automated accessibility scans, reduced motion, and layouts down to 320 CSS pixels. See [the verification record](docs/verification.md) for evidence and testing limits.

## Interface and reading comfort

Commonplace uses a three-destination layout inspired by Apple Books:

- **Library:** Visual book shelf for importing text-based PDFs/EPUBs, filtering books, checking at-a-glance reading/AI progress, continuing right where you left off in Book Reader, searching extracted text (with direct chapter jumps), saving exact passages with attribution, and managing book metadata or deletion.
- **AI Workspace:** Slim book/provider strip above a single plain-English next-action bar (scan, continue, pick Stage 2 model preset / recommend preset, or generate) and two scannable card grids (**Ideas** and **Drafts**) where clicking any box opens a focused right-hand detail or review drawer with `Prev` / `Next` navigation and direct **Read in Book Reader** links.
- **Study:** Choose one book, combine multiple books, or study all books via quick multi-select toggles (with the built-in *Database indexing* starter tucked behind an optional toggle once books are imported). Navigation syncs with URL query parameters for browser Back/Forward and reloads. Includes a full-focus **Book Reader** (remembers your chapter and read-chapter checkmarks in SQLite, highlights key passages from your latest AI run, lets you highlight text directly on the page to save passages or append to notes, and opens direct chapter/passage jumps from Digest, Practice, Review, and Library) plus segmented tabs for **Reading & Notes**, **Practice**, and **Review Queue**.

Use the **`Aa`** button in the top bar to switch between **System**, **Light**, **Sepia**, and **Dark** themes and **Small / Medium / Large** reading text sizes. All fonts use local system typography with zero external font requests.

## Books and passages

Open **Library** to import a text-based PDF or EPUB of up to **25 MB**. You may enter a title and author or use available embedded metadata, then correct the details after extraction. Import progress and failures appear in the library. Keep the local server running until extraction finishes; interrupted imports are marked failed on the next library load, and can be deleted and re-imported. Identical files are detected rather than stored twice.

Choose a ready book, search for a word or phrase (2–200 characters), and inspect a matching section. Select text in the source field using a mouse, touch selection, or Shift and the arrow keys; choose **Use selected passage**. Review the exact quotation and source details, then save it to **Understanding indexes**. Saved passages appear under **From your books** in Reading, where you can also edit their attribution. Changing a book's metadata does not rewrite attribution already saved with a passage.

A saved quotation is an exact slice of the displayed extracted text, including whitespace. PDF text order can differ from the printed layout, and “PDF page” means the file's page number, not a printed page label. EPUB sections follow the book's reading order, with a heading when available. Check the context and correct the source location before saving. Passage length is limited to 20,000 characters; the app never silently shortens a selection.

Extraction runs in a separate process with a two-minute limit. A book is limited to 1,500 text units and 8 million extracted characters. Large sections are split into labeled parts. EPUBs are also limited to 5,000 ZIP entries, 100 MB expanded size, and 10 MB per content file. One book imports at a time, the library supports up to 200 books, and search shows up to 20 matching sections per query. Text search uses SQLite's ASCII case folding; non-ASCII case variants may need an exact-case search.

Scans/OCR, DRM-protected or password-protected books, image-only books, and non-HTML EPUB content are unsupported. Extraction does not execute imported scripts, render imported HTML, or fetch external resources. Import, search, notes, and manual study stay completely local with system fonts and zero external network requests. Optional AI analysis explicitly sends selected-book text and attribution to your configured AI provider (Google Gemini API, Anthropic Claude API, or an optional local n8n webhook). It is disabled until a provider is configured and starts only after your confirmation for that analysis step.

In **Book details and deletion**, deleting a book removes its original file and extracted text. Choose whether to retain its saved quotations and attribution or remove those too. Retained passages remain readable without the original book context. Failed imports retain the original locally until you delete the entry.

## Storage and backup

The default database is `data/commonplace.db`, with imported originals under `data/books`. The data directory is excluded from version control. Keep it and its backups private. A local SQLite URL can be set through `DATABASE_URL`; relative URLs resolve against `prisma/`, and originals live in a `books` directory alongside that database. The checked-in `.env` contains only the default local URL.

To back up, **stop the app** and copy the **entire data directory**, including the database and imported originals. To restore, stop the app and replace the data directory with that backup, then start the app again. If using a custom database URL, copy the database's containing directory and its `books` directory together. The integration test verifies copying and restoring this complete directory. This is local persistence, not cross-device sync.

## Notes and progress

Notes, reading completion, practice attempts, and review events persist in SQLite. Cards start due. “Review again” keeps a card due; “I feel confident” brings it back after 24 hours. Progress reflects actions and self-reported confidence, not mastery. Notes show saving, saved, and failure states; unsaved edits remain in the text field, with a retry action and a warning before leaving the page.

On first use in the same browser and origin, prototype data under `commonplace-study-v1` is imported once. Existing database notes are never overwritten by the import; completion flags are combined, and previously confident cards are scheduled for 24 hours later. The browser copy is retained. If import fails, the app shows an error and leaves that copy untouched. If both stores contain different notes, the browser copy remains available under that key for manual recovery.

The original visual reference is `reference/prototype.html`; `public/index.html` is the original working copy. All application views now use typed React state and event handlers. A shared study provider owns navigation, serialized persistence, progress, and the review queue; notes retain their local edits while saves are pending or fail. The prototype HTML files remain reference artifacts. See `plan.md` for the implementation assessment and future maintenance, and [the stage 4 verification record](docs/verification.md) for release checks and known limitations. The current npm audit reports zero vulnerabilities; targeted PostCSS, deepmerge-ts, and effect overrides are documented there.


## Keyboard use

Use the skip link to reach study content. Press **`⌘K` / `Ctrl+K`** anywhere (including inside Book Reader) to open the **Quick Switcher** and jump to books, chapters, or study views. In **Review Queue**, press **`Space`** to reveal an answer, **`1`** for *Review again*, and **`2`** for *I feel confident*. The main navigation and action buttons support keyboard activation, practice choices support arrow keys, and the notes and source-text fields are labeled. In the Book Reader or Library source field, Shift and the arrow keys extend a selection; Tab moves to **Use selected passage** / **Use selected text**. On macOS WebKit/Safari, Option-Tab may be needed to include buttons when full keyboard navigation is not enabled in your system/browser settings.


## Optional AI book learning (Gemini, Claude, or n8n)

**AI Workspace** includes a whole-book learning workflow: find valuable passages, inspect/edit AI drafts, and accept practice questions and review cards. Accepted material appears in **Practice → Practice from your books** and in the shared Review queue with its quotation and attribution.

Configure **Google Gemini** (`GEMINI_API_KEY`), **Anthropic Claude** (`ANTHROPIC_API_KEY`), or both in ignored `.env.local` (see [.env.ai.example](.env.ai.example) and [the direct AI provider guide](docs/ai-providers.md)). When multiple providers are configured, you can switch between them per analysis step in **AI Workspace**. Direct API providers take priority over the optional local n8n fallback (`http://localhost:5678`, importable workflow in `workflows/n8n/commonplace-book-study.json`; see [the n8n setup guide](docs/n8n-ai.md)). Generation remains disabled until a provider is configured, freshness/up-to-date checks are off, and `.env.local` stays private and out of version control.
