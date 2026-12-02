'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowRightIcon } from '@phosphor-icons/react';
import type { ApprovedMaterial } from '../../lib/ai/types';
import type { PracticeChoice } from '../../lib/study-types';
import { bookApi, errorMessage, jsonOptions } from './book-api';
import { useStudy } from './StudyProvider';

const curatedChoices: { id: PracticeChoice; query: string }[] = [
  { id: 'a', query: 'SELECT * FROM orders;' },
  { id: 'b', query: 'SELECT * FROM orders WHERE customer_id = 42;' },
  { id: 'c', query: 'SELECT * FROM orders WHERE total > 0;' },
];

export function StudyPractice() {
  const { view, studyTab, navigate, act } = useStudy();
  const [choice, setChoice] = useState<PracticeChoice | null>(null);
  const [submitted, setSubmitted] = useState<PracticeChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const retryRef = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<'retry' | 'first' | null>(null);

  const [materials, setMaterials] = useState<ApprovedMaterial[]>([]);
  const [selectedMaterialId, setSelectedMaterialId] = useState('');
  const [bookChoice, setBookChoice] = useState('');
  const [bookBusy, setBookBusy] = useState(false);
  const [bookError, setBookError] = useState('');
  const [bookFeedback, setBookFeedback] = useState<{ correct: boolean; correctChoice: string; explanation: string } | null>(null);

  useLayoutEffect(() => {
    if (view === 'study' && studyTab === 'practice') {
      if (focusTarget.current === 'retry') retryRef.current?.focus();
      if (focusTarget.current === 'first') optionRefs.current[0]?.focus();
    }
    focusTarget.current = null;
  });

  const loadMaterials = useCallback(async () => {
    try {
      setMaterials(await bookApi<ApprovedMaterial[]>('/api/materials'));
      setBookError('');
    } catch (err) {
      setBookError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadMaterials();
    const onRefresh = () => { void loadMaterials(); };
    window.addEventListener('commonplace:materials-changed', onRefresh);
    return () => window.removeEventListener('commonplace:materials-changed', onRefresh);
  }, [loadMaterials]);

  function moveRadio(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (submitted || busy || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
    const next = (index + direction + curatedChoices.length) % curatedChoices.length;
    setChoice(curatedChoices[next].id);
    optionRefs.current[next]?.focus();
  }

  async function submitCurated() {
    if (!choice || busy || submitted) return;
    setBusy(true);
    if (await act({ type: 'practice', choice })) {
      setSubmitted(choice);
      focusTarget.current = 'retry';
    }
    setBusy(false);
  }

  function retryCurated() {
    setChoice(null);
    setSubmitted(null);
    focusTarget.current = 'first';
  }

  const material = materials.find(item => item.id === selectedMaterialId) ?? materials[0] ?? null;

  function chooseMaterial(id: string) {
    setSelectedMaterialId(id);
    setBookChoice('');
    setBookFeedback(null);
    setBookError('');
  }

  async function submitBookPractice(event: FormEvent) {
    event.preventDefault();
    if (!material || !bookChoice) return;
    setBookBusy(true);
    setBookError('');
    try {
      setBookFeedback(await bookApi(`/api/materials/${material.id}/attempts`, jsonOptions('POST', { choice: bookChoice })));
    } catch (err) {
      setBookError(errorMessage(err));
    } finally {
      setBookBusy(false);
    }
  }

  return (
    <div className="focus-column">
      <section className="practice-card" aria-labelledby="curated-practice-heading">
        <div>
          <span className="pill-tag accent">Database indexing · Applied scenario</span>
          <h2 id="curated-practice-heading" style={{ marginTop: 12 }}>Which query is the strongest candidate?</h2>
        </div>
        <div className="scenario-box">
          An orders table has millions of rows. The app frequently retrieves a small number of orders for one customer. You are considering an index on <code>customer_id</code>.
        </div>
        <p style={{ margin: 0, color: 'var(--ink-reading)' }}>Which query is most likely to benefit from that index?</p>
        <div className="choice-list" role="radiogroup" aria-label="Choose a query">
          {curatedChoices.map((option, index) => (
            <button
              key={option.id}
              type="button"
              className={`choice-btn${choice === option.id ? ' selected' : ''}`}
              ref={element => { optionRefs.current[index] = element; }}
              role="radio"
              aria-checked={choice === option.id}
              tabIndex={choice === option.id || (!choice && index === 0) ? 0 : -1}
              disabled={busy || !!submitted}
              onClick={() => setChoice(option.id)}
              onKeyDown={event => moveRadio(event, index)}
            >
              <span className="choice-key" aria-hidden="true">{option.id.toUpperCase()}</span>
              <code>{option.query}</code>
            </button>
          ))}
        </div>

        <div id="feedback" aria-live="polite">
          {submitted && (
            <div className={`feedback-panel${submitted === 'b' ? '' : ' incorrect'}`}>
              <strong>{submitted === 'b' ? 'That’s a strong candidate.' : 'Good thought. Consider which column the query filters.'}</strong>
              <span>
                Query B filters by customer_id and returns a small subset, so the index can help locate those rows. Query A requests the whole table, while C filters on a different column. The planner still weighs the data and costs. Remember: maintaining this index adds storage and write work.
              </span>
            </div>
          )}
        </div>

        <div className="actions">
          {!submitted ? (
            <button type="button" className="btn" id="check" disabled={!choice || busy} onClick={submitCurated}>
              Check my thinking
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" id="retry" ref={retryRef} onClick={retryCurated}>
                Try again
              </button>
              <button type="button" className="btn" id="to-review" onClick={() => navigate('study', 'review')}>
                <span>Continue to review</span>
                <ArrowRightIcon size={16} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </section>

      <section className="practice-card" aria-labelledby="book-practice-title">
        <div>
          <span className="pill-tag">From your books</span>
          <h2 id="book-practice-title" style={{ marginTop: 10 }}>Practice from your books</h2>
          <p className="field-hint">Applied challenges you reviewed and accepted in AI Workspace.</p>
        </div>

        {bookError && <div className="error-banner" role="alert"><span>{bookError}</span></div>}

        {!material ? (
          <div className="empty-state" style={{ padding: '16px 0' }}>
            <p>No accepted book material yet.</p>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('workspace')}>
              Open AI Workspace <ArrowRightIcon size={15} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            {materials.length > 1 && (
              <label className="field-label">
                Practice material
                <select className="field-select" value={material.id} disabled={bookBusy} onChange={event => chooseMaterial(event.target.value)}>
                  {materials.map(value => <option key={value.id} value={value.id}>{value.title}</option>)}
                </select>
              </label>
            )}

            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: 21, margin: 0 }}>{material.title}</h3>
            <div className="scenario-box">{material.prompt}</div>

            <form onSubmit={submitBookPractice} style={{ display: 'grid', gap: 14 }}>
              <fieldset disabled={bookBusy || !!bookFeedback} className="choice-list">
                <legend className="sr-only">Choose an answer</legend>
                {material.choices.map(option => (
                  <label className={`choice-btn${bookChoice === option.id ? ' selected' : ''}`} key={option.id} style={{ cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name={`book-choice-${material.id}`}
                      value={option.id}
                      checked={bookChoice === option.id}
                      onChange={() => setBookChoice(option.id)}
                      style={{ marginTop: 4 }}
                    />
                    <span><strong>{option.id.toUpperCase()}.</strong> {option.text}</span>
                  </label>
                ))}
              </fieldset>
              {!bookFeedback && (
                <div>
                  <button type="submit" className="btn" disabled={bookBusy || !bookChoice}>
                    {bookBusy ? 'Saving…' : 'Check this answer'}
                  </button>
                </div>
              )}
            </form>

            {bookFeedback && (
              <div className={`feedback-panel${bookFeedback.correct ? '' : ' incorrect'}`} role="status">
                <strong>{bookFeedback.correct ? 'That matches the reviewed explanation.' : `Consider choice ${bookFeedback.correctChoice.toUpperCase()}.`}</strong>
                <span>{bookFeedback.explanation}</span>
                <div className="actions" style={{ marginTop: 6 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => { setBookFeedback(null); setBookChoice(''); }}>
                    Retry this question
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => navigate('study', 'review')}>
                    Review these ideas <ArrowRightIcon size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <details className="disclosure">
              <summary>Source passage and attribution</summary>
              <blockquote className="quote-block" style={{ marginTop: 12 }}>{material.passage.quote}</blockquote>
              <p className="field-hint">
                {material.passage.title} · {material.passage.author || 'Author unavailable'} · {material.passage.location}
              </p>
              <p className="field-hint">{material.freshnessNote}</p>
              {material.verifiedSource && (
                <p className="field-hint">
                  User checked on {material.checkedAt ? new Date(material.checkedAt).toLocaleDateString() : 'an unspecified date'}:{' '}
                  <a href={material.verifiedSource} target="_blank" rel="noreferrer">Current reference</a>
                </p>
              )}
            </details>
          </>
        )}
      </section>
    </div>
  );
}
