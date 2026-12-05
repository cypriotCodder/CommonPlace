'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRightIcon,
  BookOpenIcon,
  NotePencilIcon,
  SparkleIcon,
} from '@phosphor-icons/react';
import type { ApprovedMaterial } from '../../lib/ai/types';
import type { PassagePage, SavedPassage } from '../../lib/book-types';
import { bookApi, errorMessage, jsonOptions } from './book-api';
import { useNotes, type NotesTarget } from './useNotes';
import { useStudy } from './StudyProvider';

const forthcoming = [
  { title: 'Separation of concerns', description: 'Give each part a clear responsibility', category: 'Engineering' },
  { title: 'Principle of least privilege', description: 'Give access only where it is needed', category: 'Security' },
  { title: 'Time complexity', description: 'Reason about work as inputs grow', category: 'Programming' },
];

export function StudyReading() {
  const {
    data,
    studyBooks,
    booksMode,
    selectedBookIds,
    includeStarter,
    matchesStudyScope,
    navigate,
    activeBookId,
    openBookReader,
    readTarget,
    readTargetLabel,
    openBookInWorkspace,
    act,
    completedCount,
    confidentCount,
  } = useStudy();

  const scopedBooks = useMemo(
    () => (booksMode === 'all' ? studyBooks : studyBooks.filter(book => selectedBookIds.includes(book.id))),
    [booksMode, selectedBookIds, studyBooks],
  );
  const hasScopedBooks = scopedBooks.length > 0;

  const [preferredNotesTargetKey, setPreferredNotesTargetKey] = useState<string>('');

  const noteOptions = useMemo(() => {
    const options: { key: string; label: string; target: NotesTarget }[] = scopedBooks.map(book => ({
      key: `book:${book.id}`,
      label: book.title,
      target: { kind: 'book', bookId: book.id },
    }));
    if (includeStarter) {
      options.push({ key: 'starter', label: 'Database indexing (starter)', target: { kind: 'starter' } });
    }
    return options;
  }, [includeStarter, scopedBooks]);

  const activeNoteOption = useMemo(() => {
    if (noteOptions.length === 0) return { key: 'starter', label: 'Database indexing', target: { kind: 'starter' as const } };
    if (noteOptions.length === 1) return noteOptions[0];
    // Default to the book the learner is working in (last opened elsewhere), then one they have started reading.
    const startedBook = scopedBooks.find(book => book.lastUnitId);
    return noteOptions.find(opt => opt.key === preferredNotesTargetKey)
      ?? noteOptions.find(opt => activeBookId && opt.key === `book:${activeBookId}`)
      ?? noteOptions.find(opt => startedBook && opt.key === `book:${startedBook.id}`)
      ?? noteOptions[0];
  }, [activeBookId, noteOptions, preferredNotesTargetKey, scopedBooks]);

  const { notes, status, saveFailed, changeNotes, retrySave } = useNotes(activeNoteOption.target);
  const [busy, setBusy] = useState(false);
  const [showNotes, setShowNotes] = useState(true);

  const [passages, setPassages] = useState<SavedPassage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [passagesLoaded, setPassagesLoaded] = useState(false);
  const [passageError, setPassageError] = useState('');
  const [passageNotice, setPassageNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [passageBusy, setPassageBusy] = useState(false);
  const editButtons = useRef<Record<string, HTMLButtonElement | null>>({});

  const [materials, setMaterials] = useState<ApprovedMaterial[]>([]);

  const passageFilterParam = useMemo(() => {
    if (booksMode === 'custom' && selectedBookIds.length > 0) {
      return `bookIds=${encodeURIComponent(selectedBookIds.join(','))}`;
    }
    return '';
  }, [booksMode, selectedBookIds]);

  const loadPassages = useCallback(async () => {
    try {
      const url = passageFilterParam ? `/api/passages?${passageFilterParam}` : '/api/passages';
      const page = await bookApi<PassagePage>(url);
      setPassages(page.items);
      setNextCursor(page.nextCursor);
      setPassagesLoaded(true);
      setPassageError('');
    } catch (err) {
      setPassageError(errorMessage(err));
    }
  }, [passageFilterParam]);

  const loadMaterials = useCallback(async () => {
    try {
      setMaterials(await bookApi<ApprovedMaterial[]>('/api/materials'));
    } catch {
      // Non-blocking for reading digest.
    }
  }, []);

  useEffect(() => {
    void loadPassages();
    void loadMaterials();
    const onPassages = () => { void loadPassages(); };
    const onMaterials = () => { void loadMaterials(); void loadPassages(); };
    window.addEventListener('commonplace:passages-changed', onPassages);
    window.addEventListener('commonplace:materials-changed', onMaterials);
    return () => {
      window.removeEventListener('commonplace:passages-changed', onPassages);
      window.removeEventListener('commonplace:materials-changed', onMaterials);
    };
  }, [loadPassages, loadMaterials]);

  async function loadMorePassages() {
    if (!nextCursor) return;
    setPassageBusy(true);
    try {
      const prefix = passageFilterParam ? `${passageFilterParam}&` : '';
      const page = await bookApi<PassagePage>(`/api/passages?${prefix}before=${encodeURIComponent(nextCursor)}`);
      setPassages(old => [...old, ...page.items.filter(item => !old.some(existing => existing.id === item.id))]);
      setNextCursor(page.nextCursor);
      setPassageError('');
    } catch (err) {
      setPassageError(errorMessage(err));
    } finally {
      setPassageBusy(false);
    }
  }

  async function savePassageMetadata(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPassageBusy(true);
    setPassageError('');
    try {
      await bookApi(`/api/passages/${id}`, jsonOptions('PATCH', {
        title: fields.get('title'),
        author: fields.get('author'),
        location: fields.get('location'),
      }));
      setEditingId(null);
      await loadPassages();
      setPassageNotice('Source details saved.');
      editButtons.current[id]?.focus();
    } catch (err) {
      setPassageError(errorMessage(err));
    } finally {
      setPassageBusy(false);
    }
  }

  async function finishReading() {
    if (busy) return;
    setBusy(true);
    if (await act({ type: 'read' })) navigate('study', 'practice');
    setBusy(false);
  }

  const scopedMaterials = useMemo(
    () => materials.filter(item => matchesStudyScope(item.passage.bookId, 'book')),
    [materials, matchesStudyScope],
  );
  const materialPassageIds = useMemo(() => new Set(scopedMaterials.map(item => item.passage.id)), [scopedMaterials]);
  const manualPassages = useMemo(
    () => passages.filter(item => !materialPassageIds.has(item.id)),
    [materialPassageIds, passages],
  );

  const notesLabel = activeNoteOption.target.kind === 'starter'
    ? 'Your notes on indexing'
    : `Your notes on ${activeNoteOption.label}`;

  function renderPassageFigure(item: SavedPassage) {
    return (
      <figure className="saved-passage-card" key={item.id}>
        <blockquote>{item.quote}</blockquote>
        <figcaption>
          <cite>{item.title}</cite>
          {item.author ? ` · ${item.author}` : ' · Author unavailable'} · {item.location}
          {!item.bookId && <div>Original book removed; quotation and attribution retained.</div>}
        </figcaption>
        <div className="actions">
          <button
            type="button"
            className="btn-ghost"
            ref={element => { editButtons.current[item.id] = element; }}
            aria-expanded={editingId === item.id}
            onClick={() => setEditingId(editingId === item.id ? null : item.id)}
          >
            Edit source details
          </button>
          {item.bookId && item.unitId && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => openBookReader(item.bookId!, { unitId: item.unitId, quote: item.quote })}
            >
              Read in book <ArrowRightIcon size={13} aria-hidden="true" />
            </button>
          )}
        </div>
        {editingId === item.id && (
          <form onSubmit={event => savePassageMetadata(event, item.id)}>
            <div className="field-grid">
              <label className="field-label">Book title<input className="field-input" name="title" defaultValue={item.title} required maxLength={500} disabled={passageBusy} /></label>
              <label className="field-label">Author<input className="field-input" name="author" defaultValue={item.author} maxLength={500} disabled={passageBusy} /></label>
              <label className="field-label">Source location<input className="field-input" name="location" defaultValue={item.location} required maxLength={250} disabled={passageBusy} /></label>
            </div>
            <button type="submit" className="btn btn-secondary" disabled={passageBusy}>
              {passageBusy ? 'Saving…' : 'Save source details'}
            </button>
          </form>
        )}
      </figure>
    );
  }

  // With books in scope the toggle sits in the digest's meta row instead of a row of its own.
  const notesToggle = (
    <button
      type="button"
      className="btn-ghost notes-toggle"
      aria-pressed={showNotes}
      onClick={() => setShowNotes(value => !value)}
    >
      <NotePencilIcon size={16} aria-hidden="true" />
      <span>{showNotes ? 'Hide notes' : 'Show notes'}</span>
    </button>
  );

  return (
    <div>
      {!hasScopedBooks && (
        <div className="actions" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <span className="field-hint" style={{ margin: 0 }}>
            Starter lesson progress: {completedCount} of 5 activities · {data.read ? 'Read' : 'Unread'} · {data.practice ? 'Practiced' : 'Not practiced'} · {confidentCount} / 3 confident
          </span>
          {notesToggle}
        </div>
      )}

      <div className={`reading-grid${showNotes ? '' : ' notes-collapsed'}`}>
        <div style={{ display: 'grid', gap: 24, minWidth: 0 }}>
          {hasScopedBooks && (
            <article className="reading-paper" aria-labelledby="book-digest-title">
              {scopedBooks.length === 1 ? (
                <>
                  <h2 id="book-digest-title" className="article-title">{scopedBooks[0].title}</h2>
                  <div className="article-meta">
                    {scopedBooks[0].author && <span>{scopedBooks[0].author}</span>}
                    <span>{scopedBooks[0]._count.units} {scopedBooks[0]._count.units === 1 ? 'section' : 'sections'}</span>
                    <span>{scopedMaterials.length} accepted {scopedMaterials.length === 1 ? 'idea' : 'ideas'}</span>
                    <span>{manualPassages.length} saved {manualPassages.length === 1 ? 'passage' : 'passages'}</span>
                    {notesToggle}
                  </div>
                </>
              ) : (
                <>
                  <h2 id="book-digest-title" className="article-title">Study digest</h2>
                  <p className="lead">
                    Accepted key ideas and saved quotations from {scopedBooks.map(book => book.title).join(' · ')}.
                  </p>
                  <div className="article-meta">
                    <span>{scopedMaterials.length} accepted {scopedMaterials.length === 1 ? 'idea' : 'ideas'}</span>
                    <span>{manualPassages.length} saved {manualPassages.length === 1 ? 'passage' : 'passages'}</span>
                    {notesToggle}
                  </div>
                </>
              )}

              {scopedMaterials.length > 0 && (
                <section className="digest-section" aria-labelledby="accepted-ideas-title">
                  <div className="actions" style={{ justifyContent: 'space-between' }}>
                    <div>
                      <h3 id="accepted-ideas-title" style={{ margin: 0 }}>Accepted key ideas</h3>
                      <p className="field-hint" style={{ margin: '4px 0 0' }}>
                        Source-verified takeaways you reviewed and accepted.
                      </p>
                    </div>
                    <button type="button" className="btn-ghost" onClick={() => navigate('study', 'practice')}>
                      Practice these <ArrowRightIcon size={14} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="digest-idea-list">
                    {scopedMaterials.map(material => (
                      <div className="digest-idea-card" key={material.id}>
                        <div className="digest-idea-head">
                          {scopedBooks.length > 1 && (
                            <span className="pill-tag">{material.passage.title}</span>
                          )}
                          <span className="field-hint" style={{ margin: 0 }}>{material.passage.location}</span>
                        </div>
                        <h4 className="digest-idea-title">{material.title}</h4>
                        <p className="digest-idea-answer">{material.answer}</p>
                        <figure className="digest-idea-quote">
                          <blockquote>{material.passage.quote}</blockquote>
                          <figcaption>
                            <cite>{material.passage.title}</cite>
                            {material.passage.author ? ` · ${material.passage.author}` : ''} · {material.passage.location}
                          </figcaption>
                        </figure>
                        {material.passage.bookId && (
                          <div>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: 0 }}
                              onClick={() => openBookReader(material.passage.bookId!, {
                                unitId: material.passage.unitId,
                                quote: material.passage.quote,
                              })}
                            >
                              Read in book <ArrowRightIcon size={13} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="saved-passages" aria-labelledby="saved-passages-title">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h3 id="saved-passages-title" style={{ margin: 0 }}>Saved passages</h3>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      Exact quotations clipped from {scopedBooks.length === 1 ? 'this book' : 'your selected books'}.
                    </p>
                  </div>
                  <div className="actions">
                    {readTarget && (
                      <button type="button" className="btn-ghost" onClick={() => openBookReader(readTarget.id)}>
                        <span className="btn-label-truncate">{readTargetLabel}</span> <ArrowRightIcon size={14} aria-hidden="true" />
                      </button>
                    )}
                    <button type="button" className="btn-ghost" onClick={() => navigate('library')}>
                      Search in Library <ArrowRightIcon size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {passageError && (
                  <div className="error-banner" role="alert">
                    <span>{passageError}</span>
                    <button type="button" className="btn-ghost" onClick={loadPassages}>Try again</button>
                  </div>
                )}
                {!passagesLoaded && !passageError && <p role="status" className="field-hint">Loading saved passages…</p>}
                {passageNotice && <div role="status" className="field-hint">{passageNotice}</div>}

                {passagesLoaded && manualPassages.length === 0 && scopedMaterials.length === 0 && (
                  <div className="empty-state" style={{ padding: '20px 0' }}>
                    <p style={{ margin: 0 }}>
                      No saved passages or accepted ideas for {scopedBooks.length === 1 ? scopedBooks[0].title : 'these books'} yet.
                    </p>
                    <div className="actions">
                      {readTarget && (
                        <button type="button" className="btn" onClick={() => openBookReader(readTarget.id)}>
                          <BookOpenIcon size={16} aria-hidden="true" />
                          <span className="btn-label-truncate">{readTargetLabel}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => openBookInWorkspace(scopedBooks[0].id)}
                      >
                        <SparkleIcon size={16} aria-hidden="true" />
                        <span>Discover ideas in AI Workspace</span>
                      </button>
                    </div>
                  </div>
                )}

                {passagesLoaded && manualPassages.length === 0 && scopedMaterials.length > 0 && (
                  <p className="field-hint">
                    No separate manual passages yet. Open <strong>Read book</strong> or <strong>Library</strong> to clip exact quotes.
                  </p>
                )}

                {manualPassages.map(renderPassageFigure)}

                {nextCursor && (
                  <div>
                    <button type="button" className="btn btn-secondary" onClick={loadMorePassages} disabled={passageBusy}>
                      {passageBusy ? 'Loading…' : 'Load more passages'}
                    </button>
                  </div>
                )}
              </section>
            </article>
          )}

          {includeStarter && (
            <article className="reading-paper" aria-labelledby="reading-article-title">
              <h2 id="reading-article-title" className="article-title">Understanding indexes</h2>
              <p className="lead">A way to find the rows you need without searching through every row you have.</p>
              <div className="article-meta">
                <span>Starter lesson · Databases</span>
                <span>8 min read</span>
                <span>Foundations</span>
                <span>Read, practice, review</span>
              </div>

              <h3 id="idea">The idea</h3>
              <p className="prose">
                Imagine looking for a name in a book with no index. You might have to turn every page. A database faces a similar problem when it searches a table: without a useful index, it may need to examine many rows.
              </p>
              <p className="prose">
                An index is a separate data structure that helps the database locate rows by the values in one or more columns. It gives the query planner another route to the data, but it does not guarantee that the planner will take it.
              </p>
              <div className="reading-callout">
                <strong>Think of it this way.</strong> An index is a shortcut to possible locations, not a copy of the whole table and not a promise that every query will be faster.
              </div>

              <h3 id="works">How it helps</h3>
              <p className="prose">
                Suppose an application often looks up orders for one customer. An index on <code>customer_id</code> can help find matching entries without scanning the entire orders table.
              </p>
              <pre className="code-block"><code>{'SELECT * FROM orders\nWHERE customer_id = 42;'}</code></pre>
              <p className="prose">
                Common B-tree indexes keep values in an ordered structure. That can help with equality and range conditions, depending on the query and the data. If a query needs most of the table anyway, a scan may be cheaper.
              </p>

              <h3 id="tradeoffs">The tradeoff</h3>
              <p className="prose">
                Indexes take space, and the database must maintain them as rows are inserted, updated, or deleted. More indexes can make reads faster while adding work to writes. Choose them for queries that matter, then measure the result with the database’s query plan.
              </p>

              <h3>Sources</h3>
              <p className="field-hint">
                Original explanation informed by:{' '}
                <a href="https://www.postgresql.org/docs/current/indexes-intro.html" target="_blank" rel="noreferrer">
                  PostgreSQL documentation: Introduction to indexes
                </a>{' '}
                and{' '}
                <a href="https://www.postgresql.org/docs/current/using-explain.html" target="_blank" rel="noreferrer">
                  Using EXPLAIN
                </a>.
              </p>

              {!hasScopedBooks && (
                <section className="saved-passages" aria-labelledby="saved-passages-title">
                  <div className="actions" style={{ justifyContent: 'space-between' }}>
                    <div>
                      <h3 id="saved-passages-title" style={{ margin: 0 }}>From your books</h3>
                      <p className="field-hint" style={{ margin: '4px 0 0' }}>Exact quotations you saved alongside this concept.</p>
                    </div>
                    <button type="button" className="btn-ghost" onClick={() => navigate('library')}>
                      Find in Library <ArrowRightIcon size={14} aria-hidden="true" />
                    </button>
                  </div>

                  {passageError && (
                    <div className="error-banner" role="alert">
                      <span>{passageError}</span>
                      <button type="button" className="btn-ghost" onClick={loadPassages}>Try again</button>
                    </div>
                  )}
                  {!passagesLoaded && !passageError && <p role="status" className="field-hint">Loading saved passages…</p>}
                  {passagesLoaded && passages.length === 0 && (
                    <p className="field-hint">No saved passages yet. Import a PDF or EPUB in Library to keep verbatim passages here.</p>
                  )}
                  {passageNotice && <div role="status" className="field-hint">{passageNotice}</div>}

                  {passages.map(renderPassageFigure)}

                  {nextCursor && (
                    <div>
                      <button type="button" className="btn btn-secondary" onClick={loadMorePassages} disabled={passageBusy}>
                        {passageBusy ? 'Loading…' : 'Load more passages'}
                      </button>
                    </div>
                  )}
                </section>
              )}

              <div className="reading-callout" style={{ marginTop: 32 }}>
                <strong>Ready to put it to work?</strong> Try a short scenario and reason through the tradeoff.
              </div>

              <button type="button" className="btn" id="finish-read" disabled={busy} onClick={finishReading}>
                <span>Mark read &amp; try the challenge</span>
                <ArrowRightIcon size={16} aria-hidden="true" />
              </button>

              <details className="disclosure" style={{ marginTop: 28 }}>
                <summary>Forthcoming curated concepts</summary>
                <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: 'var(--muted)', display: 'grid', gap: 6, fontSize: 14 }}>
                  {forthcoming.map(item => (
                    <li key={item.title}><strong style={{ color: 'var(--ink)' }}>{item.title}</strong> ({item.category}) — {item.description}</li>
                  ))}
                </ul>
              </details>
            </article>
          )}
        </div>

        {showNotes && (
          <aside className="notes-aside" aria-label="Reading notes and contents">
            <div className="notes-card">
              <h3>Your notes</h3>
              {noteOptions.length > 1 ? (
                <label className="field-label" style={{ gap: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>Notebook</span>
                  <select
                    className="field-select"
                    aria-label="Choose notebook"
                    value={activeNoteOption.key}
                    onChange={event => setPreferredNotesTargetKey(event.target.value)}
                  >
                    {noteOptions.map(option => (
                      <option key={option.key} value={option.key}>{option.label}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="field-hint" style={{ margin: 0 }}>
                  {activeNoteOption.target.kind === 'starter'
                    ? 'What would you explain in your own words?'
                    : `Notes for ${activeNoteOption.label}`}
                </p>
              )}

              <label className="sr-only" htmlFor="notes">{notesLabel}</label>
              <textarea
                id="notes"
                className="notes-textarea"
                placeholder={activeNoteOption.target.kind === 'starter' ? 'Write an insight here…' : `Write notes for ${activeNoteOption.label}…`}
                value={notes}
                onChange={event => changeNotes(event.target.value)}
              />
              <div className="field-hint" id="save-status" role="status" style={{ margin: 0 }}>{status}</div>
              <div>
                {saveFailed && <button type="button" className="btn-ghost" onClick={retrySave}>Retry save</button>}
              </div>
            </div>

            {hasScopedBooks ? (
              <div className="notes-card notes-toc">
                <h3>On this page</h3>
                <ul className="toc-list">
                  {scopedMaterials.length > 0 && <li><a href="#accepted-ideas-title">Accepted key ideas ({scopedMaterials.length})</a></li>}
                  <li><a href="#saved-passages-title">Saved passages ({manualPassages.length})</a></li>
                  {includeStarter && <li><a href="#reading-article-title">Understanding indexes</a></li>}
                </ul>
              </div>
            ) : (
              <div className="notes-card notes-toc">
                <h3>On this page</h3>
                <ul className="toc-list">
                  <li><a href="#idea">The idea</a></li>
                  <li><a href="#works">How it helps</a></li>
                  <li><a href="#tradeoffs">The tradeoff</a></li>
                  <li><a href="#saved-passages-title">From your books</a></li>
                </ul>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
