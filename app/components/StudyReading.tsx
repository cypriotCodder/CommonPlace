'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRightIcon, NotePencilIcon } from '@phosphor-icons/react';
import type { PassagePage, SavedPassage } from '../../lib/book-types';
import { bookApi, errorMessage, jsonOptions } from './book-api';
import { useNotes } from './useNotes';
import { useStudy } from './StudyProvider';

const forthcoming = [
  { title: 'Separation of concerns', description: 'Give each part a clear responsibility', category: 'Engineering' },
  { title: 'Principle of least privilege', description: 'Give access only where it is needed', category: 'Security' },
  { title: 'Time complexity', description: 'Reason about work as inputs grow', category: 'Programming' },
];

export function StudyReading() {
  const { data, navigate, act, completedCount, confidentCount } = useStudy();
  const { notes, status, changeNotes, retrySave } = useNotes();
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

  const loadPassages = useCallback(async () => {
    try {
      const page = await bookApi<PassagePage>('/api/passages');
      setPassages(page.items);
      setNextCursor(page.nextCursor);
      setPassagesLoaded(true);
      setPassageError('');
    } catch (err) {
      setPassageError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadPassages();
    const onChanged = () => { void loadPassages(); };
    window.addEventListener('commonplace:passages-changed', onChanged);
    return () => window.removeEventListener('commonplace:passages-changed', onChanged);
  }, [loadPassages]);

  async function loadMorePassages() {
    if (!nextCursor) return;
    setPassageBusy(true);
    try {
      const page = await bookApi<PassagePage>(`/api/passages?before=${encodeURIComponent(nextCursor)}`);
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

  return (
    <div>
      <div className="actions" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
        <span className="field-hint" style={{ margin: 0 }}>
          Indexing progress: {completedCount} / 5 activities · {data.read ? 'Read' : 'Unread'} · {data.practice ? 'Practiced' : 'Not practiced'} · {confidentCount} / 3 confident
        </span>
        <button
          type="button"
          className="btn-ghost"
          aria-pressed={showNotes}
          onClick={() => setShowNotes(value => !value)}
        >
          <NotePencilIcon size={16} aria-hidden="true" />
          <span>{showNotes ? 'Hide notes' : 'Show notes'}</span>
        </button>
      </div>

      <div className={`reading-grid${showNotes ? '' : ' notes-collapsed'}`}>
        <article className="reading-paper" aria-labelledby="reading-article-title">
          <p className="eyebrow">Databases · Concept 01</p>
          <h2 id="reading-article-title" className="article-title">Understanding indexes</h2>
          <p className="lead">A way to find the rows you need without searching through every row you have.</p>
          <div className="article-meta">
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

            {passages.map(item => (
              <figure className="saved-passage-card" key={item.id}>
                <blockquote>{item.quote}</blockquote>
                <figcaption>
                  <cite>{item.title}</cite>
                  {item.author ? ` · ${item.author}` : ' · Author unavailable'} · {item.location}
                  {!item.bookId && <div>Original book removed; quotation and attribution retained.</div>}
                </figcaption>
                <div>
                  <button
                    type="button"
                    className="btn-ghost"
                    ref={element => { editButtons.current[item.id] = element; }}
                    aria-expanded={editingId === item.id}
                    onClick={() => setEditingId(editingId === item.id ? null : item.id)}
                  >
                    Edit source details
                  </button>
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
            ))}

            {nextCursor && (
              <div>
                <button type="button" className="btn btn-secondary" onClick={loadMorePassages} disabled={passageBusy}>
                  {passageBusy ? 'Loading…' : 'Load more passages'}
                </button>
              </div>
            )}
          </section>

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

        {showNotes && (
          <aside className="notes-aside" aria-label="Reading notes and contents">
            <div className="notes-card">
              <h3>Your notes</h3>
              <p className="field-hint" style={{ margin: 0 }}>What would you explain in your own words?</p>
              <label className="sr-only" htmlFor="notes">Your notes on indexing</label>
              <textarea
                id="notes"
                className="notes-textarea"
                placeholder="Write an insight here…"
                value={notes}
                onChange={event => changeNotes(event.target.value)}
              />
              <div className="field-hint" id="save-status" role="status" style={{ margin: 0 }}>{status}</div>
              <div>
                <button type="button" className="btn-ghost" onClick={retrySave}>Retry save</button>
              </div>
            </div>

            <div className="notes-card">
              <h3>On this page</h3>
              <ul className="toc-list">
                <li><a href="#idea">The idea</a></li>
                <li><a href="#works">How it helps</a></li>
                <li><a href="#tradeoffs">The tradeoff</a></li>
                <li><a href="#saved-passages-title">From your books</a></li>
              </ul>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
