'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpenIcon, MagnifyingGlassIcon, PlusIcon, SparkleIcon, XIcon } from '@phosphor-icons/react';
import type { LibraryBook, SourceUnit } from '../../lib/book-types';
import { bookApi, clothClass, errorMessage, jsonOptions, passagesChanged } from './book-api';
import { useStudy } from './StudyProvider';

type SearchResult = { id: string; location: string; snippet: string };
type Selection = { start: number; end: number; quote: string };

function booksChanged() {
  window.dispatchEvent(new Event('commonplace:books-changed'));
}

export function LibraryView() {
  const { view, activeBookId, setActiveBookId, openBookInWorkspace, openBookInStudy, openBookReader, dueCards } = useStudy();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [more, setMore] = useState(false);
  const [source, setSource] = useState<SourceUnit | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [keepPassages, setKeepPassages] = useState(true);

  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const focusSourceQuery = useRef<string | null>(null);
  const requestVersion = useRef(0);
  const trackedImport = useRef<string | null>(null);

  const book = books.find(item => item.id === activeBookId) ?? null;
  const importing = books.some(item => item.status === 'extracting' || item.status === 'deleting');

  const refresh = useCallback(async () => {
    const list = await bookApi<LibraryBook[]>('/api/books');
    setBooks(list);
    setLoaded(true);
  }, []);

  useEffect(() => {
    refresh().catch(err => setError(errorMessage(err)));
  }, [refresh]);

  useEffect(() => {
    if (view === 'library') {
      refresh().catch(() => {});
    }
  }, [view, refresh]);

  useEffect(() => {
    if (!importing) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { if (!cancelled) await refresh(); } catch (err) { if (!cancelled) setError(errorMessage(err)); }
      if (!cancelled) timer = setTimeout(poll, 1000);
    }
    timer = setTimeout(poll, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [importing, refresh]);

  useEffect(() => {
    const imported = books.find(item => item.id === trackedImport.current);
    if (imported?.status === 'ready' || imported?.status === 'failed') {
      setNotice(imported.status === 'ready'
        ? 'Import complete. Search the book below or open it in AI Workspace.'
        : 'Import failed. Open the book details below to inspect the error.');
      trackedImport.current = null;
      booksChanged();
    }
  }, [books]);

  function selectBook(id: string | null) {
    requestVersion.current++;
    setActiveBookId(id);
    setSource(null);
    setSelection(null);
    setResults([]);
    setSearched(false);
    setMore(false);
    setDeleting(false);
    setError('');
    setNotice('');
    setSearchQuery('');
    setBusy(false);
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    const file = body.get('file');
    if (!(file instanceof File) || file.size === 0 || file.size > 25 * 1024 * 1024) {
      setError('Choose a nonempty PDF or EPUB up to 25 MB.');
      return;
    }
    setUploading(true);
    setError('');
    setNotice('Importing file to your local library…');
    try {
      const result = await bookApi<{ id: string }>('/api/books', { method: 'POST', body });
      form.reset();
      trackedImport.current = result.id;
      setShowImport(false);
      await refresh();
      booksChanged();
      selectBook(result.id);
      setNotice('File received. Extracting text locally…');
    } catch (err) {
      setError(errorMessage(err));
      setNotice('');
    } finally {
      setUploading(false);
    }
  }

  async function searchBook(event: FormEvent) {
    event.preventDefault();
    if (!book) return;
    const version = ++requestVersion.current;
    setBusy(true);
    setError('');
    setSource(null);
    setSelection(null);
    try {
      const response = await bookApi<{ results: SearchResult[]; more: boolean }>(
        `/api/books/${book.id}/search?q=${encodeURIComponent(searchQuery.trim())}`,
      );
      if (version !== requestVersion.current) return;
      setResults(response.results);
      setMore(response.more);
      setSearched(true);
    } catch (err) {
      if (version === requestVersion.current) setError(errorMessage(err));
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (!source || focusSourceQuery.current === null) return;
    const needle = focusSourceQuery.current;
    focusSourceQuery.current = null;
    const field = sourceRef.current;
    if (!field) return;
    field.scrollIntoView({ block: 'center' });
    field.focus();
    const index = needle ? source.text.toLowerCase().indexOf(needle) : -1;
    if (index >= 0) field.setSelectionRange(index, index + needle.length);
  }, [source]);

  async function openSource(unitId: string) {
    if (!book) return;
    const version = ++requestVersion.current;
    setBusy(true);
    setError('');
    setSelection(null);
    try {
      const unit = await bookApi<SourceUnit>(`/api/books/${book.id}/units/${unitId}`);
      if (version !== requestVersion.current) return;
      focusSourceQuery.current = searchQuery.trim().toLowerCase();
      setSource(unit);
    } catch (err) {
      if (version === requestVersion.current) setError(errorMessage(err));
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  function useSelection() {
    const field = sourceRef.current;
    if (!source || !field || field.selectionEnd <= field.selectionStart) {
      setError('Select text in the source field first. You can use Shift and the arrow keys.');
      return;
    }
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const quote = source.text.slice(start, end);
    if (!quote.trim() || quote.length > 20_000) {
      setError('Select a nonempty passage of at most 20,000 characters.');
      return;
    }
    setSelection({ start, end, quote });
    setError('');
    setNotice('Review the exact passage and its source details below.');
    requestAnimationFrame(() => document.getElementById('selected-quote')?.focus());
  }

  async function savePassage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!source || !selection) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await bookApi('/api/passages', jsonOptions('POST', {
        ...selection,
        unitId: source.id,
        title: fields.get('title'),
        author: fields.get('author'),
        location: fields.get('location'),
      }));
      setSelection(null);
      setNotice('Passage saved to Understanding indexes.');
      passagesChanged();
      await refresh();
      sourceRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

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
      setNotice('Book details saved. Existing passages retain their saved attribution.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteBook() {
    if (!book) return;
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/books/${book.id}`, jsonOptions('DELETE', { keepPassages }));
      selectBook(null);
      await refresh();
      booksChanged();
      passagesChanged();
      window.dispatchEvent(new Event('commonplace:materials-changed'));
      setNotice(keepPassages ? 'Book deleted. Saved passages and attribution were kept.' : 'Book and its saved passages deleted.');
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
          <p>Your local shelf of PDF and EPUB books. Everything stays on this computer until you choose to analyze it.</p>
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

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-ghost" onClick={() => refresh().catch(err => setError(errorMessage(err)))}>
            Refresh library
          </button>
        </div>
      )}

      {showImport && (
        <form className="panel-card import-sheet" onSubmit={upload} aria-busy={uploading} aria-label="Import a book">
          <div className="inspector-head" style={{ paddingBottom: 12, marginBottom: 12 }}>
            <div>
              <h2>Add a PDF or EPUB</h2>
              <p className="field-hint">Text-based PDF or EPUB up to 25 MB. Scans and DRM-protected files are unsupported.</p>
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
              {uploading ? 'Uploading…' : importing ? 'Import in progress…' : 'Import book'}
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
        <span className="pill-tag">{books.length} / 200 books</span>
      </div>

      {!loaded && !error && <p role="status" className="field-hint">Loading your library…</p>}

      {loaded && books.length === 0 && (
        <div className="panel-card empty-state">
          <h2>Your shelf is empty.</h2>
          <p>Import a text-based PDF or EPUB to search passages, save exact quotations, or generate study material.</p>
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
            const statusText = item.status === 'ready'
              ? [
                  `${item._count.units} sections`,
                  item.lastOrdinal !== null && item.lastOrdinal !== undefined ? `Sec. ${item.lastOrdinal + 1}` : null,
                  aiCount > 0 ? `${aiCount} ideas` : `${item._count.passages} saved`,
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
                  className={`shelf-tile${item.id === activeBookId ? ' selected' : ''}`}
                  aria-pressed={item.id === activeBookId}
                  disabled={busy || uploading}
                  onClick={() => selectBook(item.id)}
                >
                  <div className={`book-cover ${clothClass(item.id)}`} aria-hidden="true">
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
          <h3>No books match &ldquo;{filterQuery}&rdquo;.</h3>
          <button type="button" className="btn btn-secondary" onClick={() => setFilterQuery('')}>Clear filter</button>
        </div>
      )}

      {book && (
        <section className="panel-card book-inspector" aria-label="Selected book tools">
          <div className="inspector-head">
            <div>
              <h2>{book.title}</h2>
              <p className="field-hint">{book.author || 'Author unavailable'} · {book.format.toUpperCase()}</p>
            </div>
            <div className="actions">
              {book.status === 'ready' && (
                <>
                  <button type="button" className="btn" onClick={() => openBookReader(book.id)}>
                    <BookOpenIcon size={16} aria-hidden="true" />
                    <span>{book.lastUnitId ? 'Continue reading' : 'Read book'}</span>
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => openBookInStudy(book.id, 'read')}>
                    <span>Study</span>
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => openBookInWorkspace(book.id)}>
                    <SparkleIcon size={16} aria-hidden="true" />
                    <span>Analyze in AI Workspace</span>
                  </button>
                </>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => selectBook(null)}>Close</button>
            </div>
          </div>

          {book.status === 'ready' && (() => {
            const bookDue = dueCards.filter(card => card.source?.bookId === book.id).length;
            const run = book.latestAiRun;
            const aiSummary = !run
              ? 'AI scan: not started'
              : run.scannedChunks >= run.totalChunks && run.totalChunks > 0
                ? `AI scan complete · ${run.discoveriesCount || run.draftsCount} ideas`
                : `AI scan ${run.scannedChunks}/${run.totalChunks} chunks${run.discoveriesCount ? ` · ${run.discoveriesCount} ideas` : ''}`;
            return (
              <div className="book-status-strip" aria-label="Book progress summary">
                <span className="pill-tag">
                  {book.lastLocation
                    ? `Reading: ${book.lastLocation}${book.lastOrdinal !== null && book.lastOrdinal !== undefined ? ` (${book.lastOrdinal + 1}/${book._count.units})` : ''}`
                    : `${book._count.units} sections`}
                </span>
                {(book.readUnitsCount ?? 0) > 0 && (
                  <span className="pill-tag">
                    {book.readUnitsCount} / {book._count.units} read
                  </span>
                )}
                <span className="pill-tag">{aiSummary}</span>
                {(book.acceptedCount ?? 0) > 0 && (
                  <span className="pill-tag accent">{book.acceptedCount} accepted in Study</span>
                )}
                {bookDue > 0 && (
                  <span className="pill-tag accent">{bookDue} review {bookDue === 1 ? 'card' : 'cards'} due</span>
                )}
              </div>
            );
          })()}

          {book.status === 'extracting' && (
            <div className="calm-note" role="status">
              <p>{book.total ? `Extracting ${book.progress} of ${book.total} pages or sections…` : 'Opening the book and locating its text…'}</p>
              <progress className="progress-native" aria-label="Text extraction" max={book.total || 1} value={book.total ? book.progress : undefined} />
              <p className="field-hint">You can continue studying while this runs. Keep the local server running until it finishes.</p>
            </div>
          )}

          {book.status === 'failed' && (
            <div className="error-banner" role="alert">
              <span>{book.error} The original is retained locally; delete this entry to remove it or re-import.</span>
            </div>
          )}

          {book.status === 'ready' && (
            <div>
              <form onSubmit={searchBook}>
                <label className="field-label" htmlFor="book-query">Search inside this book</label>
                <div className="search-row">
                  <input
                    id="book-query"
                    className="field-input"
                    type="search"
                    value={searchQuery}
                    onChange={event => setSearchQuery(event.target.value)}
                    minLength={2}
                    maxLength={200}
                    placeholder="Try indexing or query planner"
                    required
                  />
                  <button type="submit" className="btn btn-secondary" disabled={busy}>
                    {busy ? 'Searching…' : 'Search'}
                  </button>
                </div>
              </form>

              {searched && (
                <div aria-live="polite" style={{ marginTop: 14 }}>
                  <p className="field-hint">
                    {results.length
                      ? `${results.length} matching sections${more ? ' shown. Refine your search for more specific results.' : '.'}`
                      : 'No matching text. Try another word or phrase.'}
                  </p>
                  {results.map(hit => (
                    <div key={hit.id} className="search-hit-row">
                      <button type="button" className="search-hit" disabled={busy} onClick={() => openSource(hit.id)}>
                        <strong>{hit.location}</strong>
                        <span>{hit.snippet}</span>
                        <span className="btn-ghost" style={{ padding: 0 }}>Inspect context →</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary search-hit-read"
                        disabled={busy}
                        onClick={() => openBookReader(book.id, { unitId: hit.id })}
                      >
                        <BookOpenIcon size={14} aria-hidden="true" />
                        <span>Read chapter</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {source && (
                <section aria-labelledby="source-title" style={{ marginTop: 22 }}>
                  <h3 id="source-title" style={{ fontFamily: 'var(--font-serif)', margin: '0 0 6px' }}>{source.location}</h3>
                  <p id="selection-help" className="field-hint">
                    Select the words you want to keep, then choose &ldquo;Use selected passage&rdquo;. With a keyboard, use Shift and the arrow keys.
                  </p>
                  <label className="field-label" htmlFor="source-text" style={{ marginTop: 10 }}>
                    Source text and surrounding context
                  </label>
                  <textarea
                    id="source-text"
                    ref={sourceRef}
                    className="source-reader-textarea"
                    value={source.text}
                    readOnly
                    rows={12}
                    aria-describedby="selection-help"
                  />
                  <button type="button" className="btn btn-secondary" onClick={useSelection} disabled={busy}>
                    Use selected passage
                  </button>
                </section>
              )}

              {source && selection && (
                <form className="calm-note" style={{ marginTop: 18 }} onSubmit={savePassage} key={`${source.id}:${selection.start}:${selection.end}`}>
                  <h3 style={{ margin: '0 0 4px', fontFamily: 'var(--font-serif)' }}>Keep this connection</h3>
                  <p className="field-hint">Saved to Understanding indexes. The quotation is preserved exactly as selected.</p>
                  <label className="field-label" htmlFor="selected-quote" style={{ marginTop: 12 }}>Selected passage</label>
                  <textarea id="selected-quote" className="source-reader-textarea" style={{ minHeight: 100 }} value={selection.quote} readOnly rows={4} />
                  <div className="field-grid">
                    <label className="field-label">Book title<input className="field-input" name="title" defaultValue={book.title} required maxLength={500} disabled={busy} /></label>
                    <label className="field-label">Author<input className="field-input" name="author" defaultValue={book.author} maxLength={500} disabled={busy} /></label>
                    <label className="field-label">Source location<input className="field-input" name="location" defaultValue={source.location} required maxLength={250} disabled={busy} /></label>
                  </div>
                  <div className="actions">
                    <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save passage to concept'}</button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setSelection(null)}>Cancel</button>
                  </div>
                </form>
              )}
            </div>
          )}

          {['ready', 'failed'].includes(book.status) && (
            <details className="disclosure">
              <summary>Book details and deletion</summary>
              <form onSubmit={editMetadata} key={`${book.id}:${book.title}:${book.author}`} style={{ marginTop: 14 }}>
                <div className="field-grid">
                  <label className="field-label">Title<input className="field-input" name="title" defaultValue={book.title} maxLength={500} required disabled={busy} /></label>
                  <label className="field-label">Author<input className="field-input" name="author" defaultValue={book.author} maxLength={500} disabled={busy} /></label>
                </div>
                <button type="submit" className="btn btn-secondary" disabled={busy}>Save book details</button>
              </form>
              <div style={{ marginTop: 18 }}>
                {!deleting ? (
                  <button type="button" className="btn-ghost" onClick={() => { setDeleting(true); setKeepPassages(true); }}>
                    Delete this book…
                  </button>
                ) : (
                  <div className="calm-note">
                    <p>Delete the original file and all extracted text for <strong>{book.title}</strong>?</p>
                    <label className="checkbox-row">
                      <input type="checkbox" checked={keepPassages} onChange={event => setKeepPassages(event.target.checked)} disabled={busy} />
                      <span>Keep saved passages and their attribution</span>
                    </label>
                    <p className="field-hint">
                      {keepPassages ? 'Kept passages remain readable without the surrounding book text.' : 'Saved passages from this book will also be deleted.'}
                    </p>
                    <div className="actions" style={{ marginTop: 12 }}>
                      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setDeleting(false)}>Cancel</button>
                      <button type="button" className="btn" disabled={busy} onClick={deleteBook}>{busy ? 'Deleting…' : 'Delete book'}</button>
                    </div>
                  </div>
                )}
              </div>
            </details>
          )}
        </section>
      )}
    </section>
  );
}
