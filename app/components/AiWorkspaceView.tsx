'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRightIcon, CheckIcon, PauseIcon, PlayIcon, SparkleIcon } from '@phosphor-icons/react';
import type { AiConfig, AiDraft, AiPage, AiPresetId, AiPresetRecommendation, AiPreview, AiProviderId, AiRunInfo } from '../../lib/ai/types';
import type { LibraryBook, SourceUnit } from '../../lib/book-types';
import { bookApi, errorMessage, jsonOptions } from './book-api';
import { useStudy } from './StudyProvider';

const complexityLabels: Record<AiPresetRecommendation['complexity'], string> = {
  introductory: 'Introductory / light text',
  intermediate: 'Intermediate technical text',
  dense_academic: 'Dense academic / formal text',
};

function DraftCard({ draft, bookId, bookTitle, onDone, onOpenStudy }: {
  draft: AiDraft;
  bookId: string;
  bookTitle: string;
  onDone: () => Promise<void>;
  onOpenStudy: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [contextUnit, setContextUnit] = useState<SourceUnit | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);

  async function toggleContext() {
    if (contextUnit) { setContextUnit(null); return; }
    setLoadingContext(true);
    setError('');
    try {
      setContextUnit(await bookApi<SourceUnit>(`/api/books/${bookId}/units/${draft.unitId}`));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingContext(false);
    }
  }

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const text = (name: string) => String(fields.get(name) ?? '');
    try {
      await bookApi(`/api/ai/suggestions/${draft.id}`, jsonOptions('POST', {
        reviewed: fields.get('reviewed') === 'on',
        ...(text('verifiedSource') ? { verifiedSource: text('verifiedSource') } : {}),
        material: {
          title: text('title'),
          question: text('question'),
          answer: text('answer'),
          prompt: text('prompt'),
          choices: draft.choices.map(choice => ({ id: choice.id, text: text(`choice-${choice.id}`) })),
          correctChoice: text('correctChoice'),
          explanation: text('explanation'),
        },
      }));
      window.dispatchEvent(new Event('commonplace:materials-changed'));
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/ai/suggestions/${draft.id}`, jsonOptions('POST', { action: 'reject' }));
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="draft-card">
      <div className="draft-head">
        <h3>{draft.title}</h3>
        <span className={`pill-tag${draft.status === 'accepted' ? ' accent' : ''}`}>
          {draft.status === 'accepted' ? 'Accepted' : draft.status === 'rejected' ? 'Discarded' : 'AI draft'}
        </span>
      </div>
      <p style={{ margin: 0, color: 'var(--ink-reading)' }}>{draft.reason}</p>
      <blockquote className="quote-block">{draft.quote}</blockquote>
      <div className="actions" style={{ justifyContent: 'space-between' }}>
        <span className="field-hint" style={{ margin: 0 }}>{bookTitle} · {draft.unit.location}</span>
        <button type="button" className="btn-ghost" disabled={loadingContext} onClick={toggleContext}>
          {loadingContext ? 'Loading context…' : contextUnit ? 'Hide original context' : 'Inspect original context'}
        </button>
      </div>

      {contextUnit && (
        <div className="calm-note">
          <p className="field-hint" style={{ margin: '0 0 8px' }}>{contextUnit.location}</p>
          <textarea className="source-reader-textarea" style={{ minHeight: 160, margin: 0 }} value={contextUnit.text} readOnly rows={8} aria-label="Original source context" />
        </div>
      )}

      {draft.status === 'draft' && (
        <details className="disclosure">
          <summary>Review and edit learning material</summary>
          <form onSubmit={accept}>
            {error && <div className="error-banner" role="alert" style={{ marginTop: 12 }}>{error}</div>}
            <fieldset disabled={busy} className="editor-fieldset">
              <legend>Learning material</legend>
              <label className="field-label">Lesson title<input className="field-input" name="title" defaultValue={draft.title} maxLength={180} required /></label>
              <label className="field-label">Review question<textarea className="field-textarea" name="question" defaultValue={draft.question} maxLength={1000} required rows={2} /></label>
              <label className="field-label">Review answer<textarea className="field-textarea" name="answer" defaultValue={draft.answer} maxLength={3000} required rows={3} /></label>
              <label className="field-label">Practice scenario and question<textarea className="field-textarea" name="prompt" defaultValue={draft.prompt} maxLength={2000} required rows={3} /></label>
              {draft.choices.map(choice => (
                <label className="field-label" key={choice.id}>
                  Choice {choice.id.toUpperCase()}
                  <textarea className="field-textarea" style={{ minHeight: 68 }} name={`choice-${choice.id}`} defaultValue={choice.text} maxLength={1000} required rows={2} />
                </label>
              ))}
              <label className="field-label">
                Correct choice
                <select className="field-select" name="correctChoice" defaultValue={draft.correctChoice}>
                  {draft.choices.map(choice => <option key={choice.id} value={choice.id}>{choice.id.toUpperCase()}</option>)}
                </select>
              </label>
              <label className="field-label">Practice explanation<textarea className="field-textarea" name="explanation" defaultValue={draft.explanation} maxLength={3000} required rows={3} /></label>
              <label className="checkbox-row">
                <input type="checkbox" name="reviewed" required />
                <span>I reviewed this material against the source passage.</span>
              </label>
            </fieldset>
            <div className="actions" style={{ marginTop: 16 }}>
              <button type="submit" className="btn" disabled={busy}>
                <CheckIcon size={16} aria-hidden="true" />
                <span>{busy ? 'Saving…' : 'Accept practice and review material'}</span>
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={reject}>Discard draft</button>
            </div>
          </form>
        </details>
      )}

      {draft.status === 'accepted' && (
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <span className="field-hint" style={{ margin: 0 }}>Available in Practice and the Review queue.</span>
          <button type="button" className="btn-ghost" onClick={onOpenStudy}>
            Open in Study <ArrowRightIcon size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </article>
  );
}

export function AiWorkspaceView() {
  const { view, activeBookId, setActiveBookId, navigate } = useStudy();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [runs, setRuns] = useState<AiRunInfo[]>([]);
  const [page, setPage] = useState<AiPage | null>(null);
  const [selectedRun, setSelectedRun] = useState('');
  const [providerId, setProviderId] = useState<AiProviderId | ''>('');
  const [presetId, setPresetId] = useState<AiPresetId>('balanced');
  const [consent, setConsent] = useState(false);
  const [confirmRecommend, setConfirmRecommend] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<AiPresetRecommendation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectedRunRef = useRef('');
  const readyBooks = books.filter(item => item.status === 'ready');
  const book = readyBooks.find(item => item.id === activeBookId) ?? readyBooks[0] ?? null;
  const bookId = book?.id ?? null;

  const activeProvider = config?.providers.find(item => item.id === providerId)
    ?? config?.providers.find(item => item.id === config.defaultProvider)
    ?? config?.providers[0]
    ?? null;
  const activePreset = activeProvider?.presets.find(item => item.id === presetId)
    ?? activeProvider?.presets.find(item => item.id === activeProvider.defaultPreset)
    ?? activeProvider?.presets[0]
    ?? null;
  const activeLabel = activeProvider
    ? (activePreset ? `${activeProvider.label} (${activePreset.model})` : activeProvider.label)
    : '';

  const loadBooks = useCallback(async () => {
    const list = await bookApi<LibraryBook[]>('/api/books');
    setBooks(list);
  }, []);

  useEffect(() => {
    void loadBooks().catch(err => setError(errorMessage(err)));
    bookApi<AiConfig>('/api/ai/config').then(setConfig).catch(err => setError(errorMessage(err)));
    const onBooksChanged = () => { void loadBooks().catch(() => {}); };
    window.addEventListener('commonplace:books-changed', onBooksChanged);
    return () => window.removeEventListener('commonplace:books-changed', onBooksChanged);
  }, [loadBooks]);

  const loadPage = useCallback(async (id: string, more?: string) => {
    const response = await bookApi<AiPage>(`/api/ai/runs/${id}${more ? `?before=${encodeURIComponent(more)}` : ''}`);
    if (selectedRunRef.current !== id) return;
    setRuns(old => old.map(item => item.id === id ? { ...item, ...response.run } : item));
    setPage(old => more && old ? { ...response, items: [...old.items, ...response.items] } : response);
  }, []);

  const refreshBookAi = useCallback(async (targetBookId: string) => {
    const [plan, list] = await Promise.all([
      bookApi<AiPreview>(`/api/ai/preview?bookId=${targetBookId}`),
      bookApi<AiRunInfo[]>(`/api/ai/runs?bookId=${targetBookId}`),
    ]);
    setPreview(plan);
    setRuns(list);
    const runId = selectedRunRef.current && list.some(item => item.id === selectedRunRef.current)
      ? selectedRunRef.current
      : (list[0]?.id ?? '');
    selectedRunRef.current = runId;
    setSelectedRun(runId);
    if (runId) await loadPage(runId);
    else setPage(null);
  }, [loadPage]);

  useEffect(() => {
    selectedRunRef.current = '';
    setSelectedRun('');
    setPage(null);
    setPreview(null);
    setRuns([]);
    setConsent(false);
    setConfirmRecommend(false);
    setRecommendation(null);
    if (!bookId) return;
    refreshBookAi(bookId).catch(err => setError(errorMessage(err)));
  }, [bookId, refreshBookAi]);

  const running = page?.run.status === 'running';

  useEffect(() => {
    if (!running || !selectedRun) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { await loadPage(selectedRun); } catch (err) { if (!cancelled) setError(errorMessage(err)); }
      if (!cancelled) timer = setTimeout(poll, 1500);
    }
    timer = setTimeout(poll, 1500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [running, selectedRun, loadPage]);

  async function recommendPreset() {
    if (!bookId || !activeProvider || activeProvider.id === 'n8n') return;
    setRecommending(true);
    setError('');
    try {
      const result = await bookApi<AiPresetRecommendation>('/api/ai/recommend', jsonOptions('POST', {
        bookId,
        provider: activeProvider.id,
        consent: true,
      }));
      setRecommendation(result);
      setPresetId(result.preset);
      setConsent(false);
      setConfirmRecommend(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRecommending(false);
    }
  }

  async function runAction(kind: 'start' | 'continue' | 'pause') {
    if (!bookId) return;
    setBusy(true);
    setError('');
    try {
      const provider = activeProvider?.id;
      const preset = activePreset?.id;
      const target = { ...(provider ? { provider } : {}), ...(preset ? { preset } : {}) };
      if (kind === 'start') {
        const created = await bookApi<{ id: string }>('/api/ai/runs', jsonOptions('POST', { bookId, consent, ...target }));
        selectedRunRef.current = created.id;
        setSelectedRun(created.id);
      } else {
        await bookApi(`/api/ai/runs/${selectedRun}`, jsonOptions('POST', {
          action: kind,
          ...(kind === 'continue' ? { consent, ...target } : {}),
        }));
      }
      setConsent(false);
      await refreshBookAi(bookId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const recommendedPresetLabel = recommendation
    ? activeProvider?.presets.find(item => item.id === recommendation.preset)?.label ?? recommendation.preset
    : '';

  return (
    <section className={view === 'workspace' ? '' : 'is-hidden'} data-view="workspace" aria-labelledby="workspace-title">
      <div className="view-header">
        <div>
          <h1 id="workspace-title" tabIndex={-1}>AI Workspace</h1>
          <p>Discover high-value passages in reading order and review AI-drafted practice and recall cards before accepting them.</p>
        </div>
      </div>

      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}

      {readyBooks.length === 0 ? (
        <div className="panel-card empty-state">
          <h2>No books ready to analyze yet.</h2>
          <p>Import a text-based PDF or EPUB in Library first, then return here to generate source-grounded study drafts.</p>
          <button type="button" className="btn" onClick={() => navigate('library')}>Open Library</button>
        </div>
      ) : book && (
        <div className="workspace-grid">
          <div className="panel-card" aria-label="Analysis settings">
            <div className="ai-controls-grid" style={{ marginTop: 0 }}>
              <label className="field-label">
                Book to analyze
                <select
                  className="field-select"
                  value={book.id}
                  disabled={busy || running || recommending}
                  onChange={event => setActiveBookId(event.target.value)}
                >
                  {readyBooks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>
              </label>

              {config && config.providers.length > 1 && activeProvider && (
                <label className="field-label">
                  AI provider
                  <select
                    className="field-select"
                    value={activeProvider.id}
                    disabled={busy || running || recommending}
                    onChange={event => {
                      setProviderId(event.target.value as AiProviderId);
                      setConsent(false);
                      setConfirmRecommend(false);
                      setRecommendation(null);
                    }}
                  >
                    {config.providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
              )}

              {activeProvider && activeProvider.presets.length > 0 && activePreset && (
                <label className="field-label">
                  Model preset
                  <select
                    className="field-select"
                    value={activePreset.id}
                    disabled={busy || running || recommending}
                    onChange={event => {
                      setPresetId(event.target.value as AiPresetId);
                      setConsent(false);
                    }}
                  >
                    {activeProvider.presets.map(item => (
                      <option key={item.id} value={item.id}>{item.label} ({item.model})</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {!config && !error && <p role="status" className="field-hint">Loading AI provider settings…</p>}
            {config && !config.configured && (
              <div className="calm-note" style={{ marginBottom: 14 }}>
                <p><strong>AI provider not connected yet.</strong> {config.message}</p>
              </div>
            )}

            {activePreset && <p className="field-hint" style={{ marginBottom: 10 }}>{activePreset.summary}</p>}

            {preview && (
              <p className="field-hint" style={{ marginBottom: 14 }}>
                {preview.totalChunks} text chunks · approximately {preview.totalCalls} model calls for the complete book. Each step sends up to 12 chunks (60,000 characters) in at most 6 calls, then pauses for your decision. The first step is estimated at {preview.charactersPerStep.toLocaleString()} characters.
              </p>
            )}

            {activeProvider?.classifierModel && !confirmRecommend && (
              <div style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy || running || recommending}
                  onClick={() => setConfirmRecommend(true)}
                >
                  <SparkleIcon size={15} aria-hidden="true" />
                  <span>Recommend preset for this book…</span>
                </button>
              </div>
            )}

            {activeProvider?.classifierModel && confirmRecommend && (
              <div className="calm-note" style={{ marginBottom: 14 }}>
                <p>
                  Send up to 3 short excerpts (at most 4,500 characters) from <strong>{book.title}</strong> to {activeProvider.label} ({activeProvider.classifierModel}) at {activeProvider.destination} to suggest a preset. Provider charges may apply.
                </p>
                <div className="actions">
                  <button type="button" className="btn btn-secondary" disabled={recommending || busy || running} onClick={recommendPreset}>
                    {recommending ? 'Checking sample…' : 'Get recommendation'}
                  </button>
                  <button type="button" className="btn-ghost" disabled={recommending} onClick={() => setConfirmRecommend(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {recommendation && recommendation.provider === activeProvider?.id && (
              <div className="calm-note" role="status" style={{ marginBottom: 14 }}>
                <p><strong>Recommended: {recommendedPresetLabel} ({recommendation.recommendedModel})</strong> · {complexityLabels[recommendation.complexity]}</p>
                <p>{recommendation.reason}</p>
                <p className="field-hint">
                  Checked {recommendation.excerptCount} sample {recommendation.excerptCount === 1 ? 'excerpt' : 'excerpts'} ({recommendation.sampledChars.toLocaleString()} characters) with {recommendation.classifierModel}. You can still pick any preset before starting.
                </p>
              </div>
            )}

            {config?.configured && activeProvider && (
              <label className="checkbox-row" style={{ marginBottom: 16 }}>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={event => setConsent(event.target.checked)}
                  disabled={busy || running || recommending}
                />
                <span>
                  {activeProvider.id === 'n8n'
                    ? `Send this step’s book text and attribution to ${activeProvider.destination} and its configured provider, ${activeLabel}. Provider charges may apply.`
                    : `Send this step’s book text and attribution to ${activeLabel} (${activeProvider.destination}). Provider charges may apply.`}
                </span>
              </label>
            )}

            <div className="actions">
              <button type="button" className="btn" disabled={!config?.configured || !consent || busy || running || recommending} onClick={() => runAction('start')}>
                <PlayIcon size={15} weight="fill" aria-hidden="true" />
                <span>{busy ? 'Working…' : 'Start new book analysis'}</span>
              </button>
              {page && ['paused', 'failed'].includes(page.run.status) && (
                <button type="button" className="btn btn-secondary" disabled={!config?.configured || !consent || busy || recommending} onClick={() => runAction('continue')}>
                  Continue analysis
                </button>
              )}
              {running && (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => runAction('pause')}>
                  <PauseIcon size={15} aria-hidden="true" />
                  <span>Pause analysis</span>
                </button>
              )}
            </div>

            {runs.length > 0 && (
              <label className="field-label" style={{ marginTop: 18, maxWidth: 360 }}>
                Analysis history
                <select
                  className="field-select"
                  value={selectedRun}
                  disabled={busy || running}
                  onChange={event => {
                    selectedRunRef.current = event.target.value;
                    setSelectedRun(event.target.value);
                    setPage(null);
                    loadPage(event.target.value).catch(err => setError(errorMessage(err)));
                  }}
                >
                  {runs.map(run => (
                    <option key={run.id} value={run.id}>{new Date(run.createdAt).toLocaleString()} · {run.status}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {page && (
            <div className="draft-list">
              <div className="calm-note" role="status">
                <p>
                  <strong>
                    {page.run.status === 'running' ? 'Analysing' : page.run.status === 'completed' ? 'Analysis complete' : page.run.status === 'failed' ? 'Analysis needs attention' : 'Analysis paused'}
                  </strong>{' '}
                  · {page.run.nextChunk} / {page.run.totalChunks} chunks checked
                </p>
                <progress className="progress-native" max={page.run.totalChunks || 1} value={page.run.nextChunk} aria-label="Book analysis progress" />
                {page.run.error && <p>{page.run.error}</p>}
                {page.run.skipped > 0 && (
                  <p className="field-hint">{page.run.skipped} suggestions were not retained because the quote/format was invalid or the draft limit was reached.</p>
                )}
                <p className="field-hint">Freshness checks are off. Drafts reflect the book’s source text and require your review before entering Study.</p>
              </div>

              {page.items.length === 0 && !running && (
                <div className="panel-card empty-state">
                  <h3>No usable drafts in the completed portion yet.</h3>
                  <p>Continue the analysis if text remains, or switch model preset and start a fresh pass.</p>
                </div>
              )}

              {page.items.map(draft => (
                <DraftCard
                  key={`${draft.id}:${draft.status}`}
                  draft={draft}
                  bookId={book.id}
                  bookTitle={book.title}
                  onDone={() => refreshBookAi(book.id)}
                  onOpenStudy={() => navigate('study', 'practice')}
                />
              ))}

              {page.nextCursor && (
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || running}
                    onClick={() => loadPage(selectedRun, page.nextCursor!).catch(err => setError(errorMessage(err)))}
                  >
                    Load more drafts
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
