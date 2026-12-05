'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRightIcon, BookOpenIcon, MagnifyingGlassIcon, PlusIcon, SparkleIcon, XIcon } from '@phosphor-icons/react';
import type { LibraryBook } from '../../lib/book-types';
import { bookApi, booksChanged, clothClass, errorMessage, jsonOptions, passagesChanged } from './book-api';
import { useStudy } from './StudyProvider';
import { HowItWorksSteps } from './HowItWorks';

type SearchResult = { id: string; location: string; snippet: string };

const searchDelayMs = 300;

export function LibraryView() {
  const { view, activeBookId, setActiveBookId, openBookInWorkspace, openBookInStudy, openBookReader, dueCards, clothById } = useStudy();
  // The details sheet opens on an explicit choice (a shelf click or a ?book= deep link),
  // not whenever another view happened to make a book active.
  const [sheetBookId, setSheetBookId] = useState<string | null>(null);
  const previousActiveBookId = useRef<string | null>(null);
  const returnFocusId = useRef<string | null>(null);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [more, setMore] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [keepPassages, setKeepPassages] = useState(true);

  const requestVersion = useRef(0);
  const trackedImport = useRef<string | null>(null);
  const sheetHeadingRef = useRef<HTMLHeadingElement>(null);

  const book = view === 'library' ? (books.find(item => item.id === sheetBookId) ?? null) : null;
  const pendingDrafts = book?.latestAiRun?.pendingDraftsCount ?? 0;
  const analysed = (book?.latestAiRun?.discoveriesCount ?? 0) > 0 || (book?.latestAiRun?.draftsCount ?? 0) > 0;

  useEffect(() => {
    if (activeBookId !== previousActiveBookId.current && view === 'library' && activeBookId) {
      returnFocusId.current = activeBookId;
      setSheetBookId(activeBookId);
    }
    previousActiveBookId.current = activeBookId;
  }, [activeBookId, view]);
  const importing = books.some(item => item.status === 'extracting' || item.status === 'deleting');

  const refresh = useCallback(async () => {
    const list = await bookApi<LibraryBook[]>('/api/books');
    setBooks(list);
    setLoaded(true);
    setLoadError('');
  }, []);

  const retryLoad = useCallback(() => {
    refresh().catch(err => setLoadError(errorMessage(err)));
  }, [refresh]);

  useEffect(() => {
    if (view === 'library') retryLoad();
  }, [view, retryLoad]);

  useEffect(() => {
    if (!importing) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { if (!cancelled) await refresh(); } catch (err) { if (!cancelled) setLoadError(errorMessage(err)); }
      if (!cancelled) timer = setTimeout(poll, 1000);
    }
    timer = setTimeout(poll, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [importing, refresh]);

  useEffect(() => {
    const imported = books.find(item => item.id === trackedImport.current);
    if (imported?.status === 'ready' || imported?.status === 'failed') {
      setNotice(imported.status === 'ready'
        ? `${imported.title} is ready. Read it, search it, or find its key ideas.`
        : `${imported.title} could not be imported. Open it to see why.`);
      trackedImport.current = null;
      booksChanged();
    }
  }, [books]);

  const resetSheet = useCallback(() => {
    requestVersion.current++;
    setResults([]);
    setSearchedQuery('');
    setMore(false);
    setDeleting(false);
    setError('');
    setSearchQuery('');
    setSearching(false);
    setBusy(false);
  }, []);

  function selectBook(id: string) {
    returnFocusId.current = id;
    resetSheet();
    setNotice('');
    setSheetBookId(id);
    previousActiveBookId.current = id;
    setActiveBookId(id);
  }

  const closeSheet = useCallback(() => {
    resetSheet();
    setSheetBookId(null);
    const id = returnFocusId.current;
    requestAnimationFrame(() => {
      if (id) document.querySelector<HTMLButtonElement>(`[data-book-tile="${CSS.escape(id)}"]`)?.focus();
    });
  }, [resetSheet]);

  // Move focus into the sheet when it opens; Escape closes it.
  const openBookId = book?.id ?? null;
  useEffect(() => {
    if (!openBookId) return;
    requestAnimationFrame(() => sheetHeadingRef.current?.focus());
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        closeSheet();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openBookId, closeSheet]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    const file = body.get('file');
    if (!(file instanceof File) || file.size === 0 || file.size > 25 * 1024 * 1024) {
      setError('Choose a PDF or EPUB file that is not empty and is at most 25 MB.');
      return;
    }
    setUploading(true);
    setError('');
    setNotice('Importing the file into your local library…');
    try {
      const result = await bookApi<{ id: string }>('/api/books', { method: 'POST', body });
      form.reset();
      trackedImport.current = result.id;
      setShowImport(false);
      await refresh();
      booksChanged();
      setNotice('File received. Extracting its text on this computer…');
    } catch (err) {
      setError(errorMessage(err));
      setNotice('');
    } finally {
      setUploading(false);
    }
  }

  // Live search inside the selected book, debounced.
  const trimmedQuery = searchQuery.trim();
  const bookIdForSearch = book?.status === 'ready' ? book.id : null;
  useEffect(() => {
    if (!bookIdForSearch) return;
    if (trimmedQuery.length < 2) {
      requestVersion.current++;
      setResults([]);
      setSearchedQuery('');
      setMore(false);
      setSearching(false);
      return;
    }
    const version = ++requestVersion.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const response = await bookApi<{ results: SearchResult[]; more: boolean }>(
          `/api/books/${bookIdForSearch}/search?q=${encodeURIComponent(trimmedQuery)}`,
        );
        if (version !== requestVersion.current) return;
        setResults(response.results);
        setMore(response.more);
        setSearchedQuery(trimmedQuery);
        setError('');
      } catch (err) {
        if (version === requestVersion.current) setError(errorMessage(err));
      } finally {
        if (version === requestVersion.current) setSearching(false);
      }
    }, searchDelayMs);
    return () => clearTimeout(timer);
  }, [bookIdForSearch, trimmedQuery]);

  async function editMetadata(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!book) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/books/${book.id}`, jsonOptions('PATCH', {
        title: fields.get('title'),
        author: fields.get('author'),
      }));
      await refresh();
      booksChanged();
      setNotice('Book details saved. Passages you already saved keep their original attribution.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteBook(reimport = false) {
    if (!book) return;
    const title = book.title;
    const keep = reimport ? true : keepPassages;
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/books/${book.id}`, jsonOptions('DELETE', { keepPassages: keep }));
      returnFocusId.current = null;
      resetSheet();
      setSheetBookId(null);
      setActiveBookId(null);
      await refresh();
      booksChanged();
      passagesChanged();
      window.dispatchEvent(new Event('commonplace:materials-changed'));
      if (reimport) {
        setShowImport(true);
        setNotice(`Removed the failed import of ${title}. Choose the file again to retry.`);
      } else {
        setNotice(keep ? `${title} deleted. Its saved passages and attribution were kept.` : `${title} and its saved passages deleted.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const visibleBooks = books.filter(item => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return true;
    return `${item.title} ${item.author} ${item.format}`.toLowerCase().includes(q);
  });

  return (
    <section className={view === 'library' ? '' : 'is-hidden'} data-view="library" aria-labelledby="library-title">
      <div className="view-header">
        <div>
          <h1 id="library-title" tabIndex={-1}>Library</h1>
          <p>Your local shelf of PDF and EPUB books. Everything stays on this computer until you choose to send text to an AI provider.</p>
        </div>
        <button
          type="button"
          className="btn"
          aria-expanded={showImport}
          onClick={() => setShowImport(value => !value)}
        >
          <PlusIcon size={16} weight="bold" aria-hidden="true" />
          <span>Add book</span>
        </button>
      </div>

      {notice && (
        <div className="notice-banner" role="status">
          <span>{notice}</span>
          <button type="button" className="btn-ghost" aria-label="Dismiss message" onClick={() => setNotice('')}>
            <XIcon size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {loadError && (
        <div className="error-banner" role="alert">
          <span>Your library could not be loaded: {loadError}</span>
          <button type="button" className="btn-ghost" onClick={retryLoad}>Try again</button>
        </div>
      )}

      {error && !book && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-ghost" aria-label="Dismiss error" onClick={() => setError('')}>
            <XIcon size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {showImport && (
        <form className="panel-card import-sheet" onSubmit={upload} aria-busy={uploading} aria-label="Import a book">
          <div className="inspector-head" style={{ paddingBottom: 12, marginBottom: 12 }}>
            <div>
              <h2>Add a PDF or EPUB</h2>
              <p className="field-hint">A text-based PDF or EPUB up to 25 MB. Scanned pages and DRM-protected files can’t be read.</p>
            </div>
            <button type="button" className="btn-ghost" aria-label="Close import form" onClick={() => setShowImport(false)}>
              <XIcon size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="field-grid">
            <label className="field-label">
              File
              <input className="field-input" type="file" name="file" accept=".pdf,.epub,application/pdf,application/epub+zip" required disabled={uploading || importing} />
            </label>
            <label className="field-label">
              Title <span className="field-hint">(optional)</span>
              <input className="field-input" name="title" maxLength={500} disabled={uploading} />
            </label>
            <label className="field-label">
              Author <span className="field-hint">(optional)</span>
              <input className="field-input" name="author" maxLength={500} disabled={uploading} />
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="btn" disabled={uploading || importing}>
              {uploading ? 'Uploading…' : importing ? 'Another import is running…' : 'Import book'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setShowImport(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="library-toolbar">
        <div className="search-box">
          <MagnifyingGlassIcon size={16} className="search-box-icon" aria-hidden="true" />
          <input
            type="search"
            aria-label="Filter library"
            placeholder="Filter by title, author, or format…"
            value={filterQuery}
            onChange={event => setFilterQuery(event.target.value)}
          />
        </div>
        <span className="pill-tag">
          {books.length} {books.length === 1 ? 'book' : 'books'}
          {books.length >= 180 ? ` · room for ${200 - books.length} more` : ''}
        </span>
      </div>

      {!loaded && !loadError && <p role="status" className="field-hint">Loading your library…</p>}

      {loaded && books.length === 0 && (
        <div className="panel-card empty-state">
          <h2>Your shelf is empty.</h2>
          <p>Import a text-based PDF or EPUB to read it, save exact quotations, and turn its key ideas into practice.</p>
          <HowItWorksSteps />
          <button type="button" className="btn" onClick={() => setShowImport(true)}>
            <PlusIcon size={16} weight="bold" aria-hidden="true" />
            <span>Add your first book</span>
          </button>
        </div>
      )}

      {visibleBooks.length > 0 && (
        <ul className="shelf-grid" aria-label="Books on your shelf">
          {visibleBooks.map(item => {
            const aiCount = item.latestAiRun?.discoveriesCount ?? 0;
            // PDFs are read page by page (the Reader says "Page N"); other formats by section.
            const unitNoun = item.format === 'pdf' ? 'page' : 'section';
            const statusText = item.status === 'ready'
              ? [
                  item.lastOrdinal !== null && item.lastOrdinal !== undefined
                    ? `${unitNoun === 'page' ? 'Page' : 'Section'} ${item.lastOrdinal + 1} of ${item._count.units}`
                    : `${item._count.units} ${unitNoun}${item._count.units === 1 ? '' : 's'}`,
                  aiCount > 0 ? `${aiCount} ideas` : null,
                ].filter(Boolean).join(' · ')
              : item.status === 'extracting'
                ? (item.total ? `Extracting ${item.progress} of ${item.total}` : 'Reading file…')
                : item.status === 'deleting'
                  ? 'Deleting…'
                  : 'Import failed';
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`shelf-tile${item.id === book?.id ? ' selected' : ''}`}
                  data-book-tile={item.id}
                  aria-haspopup="dialog"
                  aria-expanded={item.id === book?.id}
                  disabled={uploading}
                  onClick={() => selectBook(item.id)}
                >
                  <div className={`book-cover ${clothClass(item.id, clothById)}`} aria-hidden="true">
                    <span className="cover-format">{item.format.toUpperCase()}</span>
                    <span className="cover-title">{item.title}</span>
                    <span className="cover-author">{item.author || 'Author unavailable'}</span>
                  </div>
                  <div className="shelf-meta">
                    <strong>{item.title}</strong>
                    <span>{statusText}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {loaded && books.length > 0 && visibleBooks.length === 0 && (
        <div className="panel-card empty-state">
          <h2>No books match &ldquo;{filterQuery}&rdquo;.</h2>
          <button type="button" className="btn btn-secondary" onClick={() => setFilterQuery('')}>Clear filter</button>
        </div>
      )}

      {book && (
        <>
          <div className="reader-backdrop" aria-hidden="true" onClick={closeSheet} />
          <aside
            className="reader-drawer drawer-right book-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Book details: ${book.title}`}
          >
            <div className="reader-drawer-head">
              <div style={{ minWidth: 0 }}>
                <h2 id="book-sheet-title" ref={sheetHeadingRef} tabIndex={-1} className="book-sheet-title">{book.title}</h2>
                <p className="field-hint" style={{ margin: 0 }}>{book.author || 'Author unavailable'} · {book.format.toUpperCase()}</p>
              </div>
              <button type="button" className="reader-bar-btn" aria-label="Close book details" onClick={closeSheet}>
                <XIcon size={17} aria-hidden="true" />
              </button>
            </div>

            <div className="book-sheet-body">
              {error && (
                <div className="error-banner" role="alert" style={{ margin: 0 }}>
                  <span>{error}</span>
                  <button type="button" className="btn-ghost" aria-label="Dismiss error" onClick={() => setError('')}>
                    <XIcon size={16} aria-hidden="true" />
                  </button>
                </div>
              )}

              {book.status === 'ready' && (
                <div className="book-sheet-actions">
                  <button type="button" className="btn" onClick={() => openBookReader(book.id)}>
                    <BookOpenIcon size={16} aria-hidden="true" />
                    <span>{book.lastUnitId ? 'Continue reading' : 'Read book'}</span>
                  </button>
                  <div className="book-sheet-links">
                    <button type="button" className="btn-ghost" onClick={() => openBookInStudy(book.id, 'read')}>
                      Study this book <ArrowRightIcon size={13} aria-hidden="true" />
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => openBookInWorkspace(book.id)}>
                      <SparkleIcon size={14} aria-hidden="true" />
                      <span>{pendingDrafts > 0
                        ? `Review ${pendingDrafts} ${pendingDrafts === 1 ? 'draft' : 'drafts'}`
                        : analysed ? 'Open in AI Workspace' : 'Find key ideas'}</span>
                    </button>
                  </div>
                </div>
              )}

              {book.status === 'ready' && (() => {
                const bookDue = dueCards.filter(card => card.source?.bookId === book.id).length;
                const run = book.latestAiRun;
                const units = book._count.units;
                const readCount = book.readUnitsCount ?? 0;
                const accepted = book.acceptedCount ?? 0;
                const scanDone = run ? run.totalChunks > 0 && run.scannedChunks >= run.totalChunks : false;
                // Practice-directly runs make drafts without a separate ideas list; say so instead of calling them ideas.
                const ideasLabel = !run
                  ? ''
                  : run.discoveriesCount > 0
                    ? `${run.discoveriesCount} ${run.discoveriesCount === 1 ? 'idea' : 'ideas'} found`
                    : `${run.draftsCount} practice ${run.draftsCount === 1 ? 'draft' : 'drafts'} made`;
                return (
                  <dl className="book-facts" aria-label="Book progress summary">
                    <div>
                      <dt>Reading</dt>
                      <dd>
                        <span>
                          {book.lastLocation
                            ? `${book.lastLocation}${book.lastOrdinal !== null && book.lastOrdinal !== undefined ? ` (${book.lastOrdinal + 1} of ${units})` : ''}`
                            : `Not started · ${units} sections`}
                        </span>
                        {readCount > 0 && <span className="fact-note">{readCount} of {units} marked read</span>}
                      </dd>
                    </div>
                    <div>
                      <dt>AI ideas</dt>
                      <dd>
                        {!run ? (
                          <span>None yet</span>
                        ) : (
                          <>
                            <span>{ideasLabel}</span>
                            <span className="fact-note">
                              {scanDone ? 'Whole book read by AI' : `${run.scannedChunks} of ${run.totalChunks} parts read by AI so far`}
                            </span>
                          </>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Study</dt>
                      <dd>
                        <span>{accepted} accepted {accepted === 1 ? 'idea' : 'ideas'}</span>
                        {bookDue > 0 ? (
                          <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => openBookInStudy(book.id, 'review')}>
                            Review {bookDue} due {bookDue === 1 ? 'card' : 'cards'} <ArrowRightIcon size={13} aria-hidden="true" />
                          </button>
                        ) : accepted > 0 ? (
                          <span className="fact-note">Nothing due</span>
                        ) : null}
                      </dd>
                    </div>
                  </dl>
                );
              })()}

              {book.status === 'extracting' && (
                <div className="calm-note" role="status">
                  <p>{book.total ? `Extracting ${book.progress} of ${book.total} pages or sections…` : 'Opening the book and locating its text…'}</p>
                  <progress className="progress-native" aria-label="Text extraction" max={book.total || 1} value={book.total ? book.progress : undefined} />
                  <p className="field-hint">You can keep studying while this runs. Leave Commonplace open until it finishes.</p>
                </div>
              )}

              {book.status === 'failed' && (
                <div className="error-banner" role="alert" style={{ margin: 0, display: 'grid', justifyItems: 'start' }}>
                  <span>{book.error || 'The text of this file could not be extracted.'}</span>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void deleteBook(true)}>
                    {busy ? 'Removing…' : 'Remove and import again'}
                  </button>
                </div>
              )}

              {book.status === 'ready' && (
                <section aria-labelledby="book-search-label" style={{ display: 'grid', gap: 10 }}>
                  <label id="book-search-label" className="field-label" htmlFor="book-query" style={{ margin: 0 }}>
                    Search inside this book
                  </label>
                  <input
                    id="book-query"
                    className="field-input"
                    type="search"
                    value={searchQuery}
                    onChange={event => setSearchQuery(event.target.value)}
                    maxLength={200}
                    placeholder="A word or phrase"
                    aria-describedby="book-query-hint"
                    autoComplete="off"
                  />
                  <p id="book-query-hint" className="field-hint" style={{ margin: 0 }} aria-live="polite">
                    {searching
                      ? 'Searching…'
                      : trimmedQuery.length > 0 && trimmedQuery.length < 2
                        ? 'Type at least 2 characters.'
                        : searchedQuery
                          ? results.length
                            ? `${results.length} matching ${results.length === 1 ? 'section' : 'sections'}${more ? ' shown. Add a word to narrow it down.' : '.'} Open one to read it with the match selected, ready to save.`
                            : 'No matches. Try another word or phrase.'
                          : 'Results appear as you type.'}
                  </p>
                  {results.length > 0 && (
                    <ul className="search-hit-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                      {results.map(hit => (
                        <li key={hit.id}>
                          <button
                            type="button"
                            className="search-hit"
                            onClick={() => openBookReader(book.id, { unitId: hit.id, quote: searchedQuery })}
                          >
                            <strong>{hit.location}</strong>
                            <span>{hit.snippet}</span>
                            <span className="search-hit-cue">
                              <BookOpenIcon size={13} aria-hidden="true" /> Open in Reader
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {['ready', 'failed'].includes(book.status) && (
                <details className="disclosure">
                  <summary>Edit details or delete</summary>
                  <form onSubmit={editMetadata} key={`${book.id}:${book.title}:${book.author}`} style={{ marginTop: 14 }}>
                    <div className="field-grid">
                      <label className="field-label">Title<input className="field-input" name="title" defaultValue={book.title} maxLength={500} required disabled={busy} /></label>
                      <label className="field-label">Author<input className="field-input" name="author" defaultValue={book.author} maxLength={500} disabled={busy} /></label>
                    </div>
                    <button type="submit" className="btn btn-secondary" disabled={busy}>Save book details</button>
                  </form>
                  <div style={{ marginTop: 18 }}>
                    {!deleting ? (
                      <button type="button" className="btn-ghost btn-ghost-danger" onClick={() => { setDeleting(true); setKeepPassages(true); }}>
                        Delete this book…
                      </button>
                    ) : (
                      <div className="calm-note">
                        <p>Delete the original file and all extracted text for <strong>{book.title}</strong>? This can’t be undone.</p>
                        <label className="checkbox-row">
                          <input type="checkbox" checked={keepPassages} onChange={event => setKeepPassages(event.target.checked)} disabled={busy} />
                          <span>Keep saved passages and their attribution</span>
                        </label>
                        <p className="field-hint">
                          {keepPassages ? 'Kept passages stay readable without the surrounding book text.' : 'Saved passages from this book will also be deleted.'}
                        </p>
                        <div className="actions" style={{ marginTop: 12 }}>
                          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setDeleting(false)}>Cancel</button>
                          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void deleteBook()}>{busy ? 'Deleting…' : 'Delete book'}</button>
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>
          </aside>
        </>
      )}
    </section>
  );
}
