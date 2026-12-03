'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRightIcon, CheckIcon, PauseIcon, PlayIcon, SparkleIcon } from '@phosphor-icons/react';
import type {
  AiConfig,
  AiDiscoveryItem,
  AiDraft,
  AiPage,
  AiPresetId,
  AiPresetRecommendation,
  AiPreview,
  AiProviderId,
  AiRunInfo,
  DiscoveryPriority,
} from '../../lib/ai/types';
import type { LibraryBook, SourceUnit } from '../../lib/book-types';
import { bookApi, errorMessage, jsonOptions } from './book-api';
import { useStudy } from './StudyProvider';

const complexityLabels: Record<AiPresetRecommendation['complexity'], string> = {
  introductory: 'Introductory / light text',
  intermediate: 'Intermediate technical text',
  dense_academic: 'Dense academic / formal text',
};

const priorityLabels: Record<DiscoveryPriority, string> = {
  essential: 'Essential',
  useful: 'Useful',
  optional: 'Optional',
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
        <button
          type="button"
          className="btn-ghost"
          disabled={loadingContext}
          aria-label={`${contextUnit ? 'Hide original context' : 'Inspect original context'} for ${draft.title}`}
          onClick={toggleContext}
        >
          {loadingContext ? 'Loading context…' : contextUnit ? 'Hide original context' : 'Inspect original context'}
        </button>
      </div>

      {contextUnit && (
        <div className="calm-note">
          <p className="field-hint" style={{ margin: '0 0 8px' }}>{contextUnit.location}</p>
          <textarea className="source-reader-textarea" style={{ minHeight: 160, margin: 0 }} value={contextUnit.text} readOnly rows={8} aria-label={`Original source context for ${draft.title}`} />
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

function DiscoveryRow({ discovery, bookId, bookTitle, disabled, onToggle }: {
  discovery: AiDiscoveryItem;
  bookId: string;
  bookTitle: string;
  disabled: boolean;
  onToggle: (id: string, selected: boolean) => Promise<void>;
}) {
  const [contextUnit, setContextUnit] = useState<SourceUnit | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState('');
  const checkboxId = `discovery-${discovery.id}`;

  async function toggleContext() {
    if (contextUnit) { setContextUnit(null); return; }
    setLoadingContext(true);
    setContextError('');
    try {
      setContextUnit(await bookApi<SourceUnit>(`/api/books/${bookId}/units/${discovery.unitId}`));
    } catch (err) {
      setContextError(errorMessage(err));
    } finally {
      setLoadingContext(false);
    }
  }

  const draftBadge = discovery.suggestion?.status === 'accepted'
    ? 'Accepted'
    : discovery.status === 'generated'
      ? 'Draft ready'
      : discovery.status === 'skipped'
        ? 'Not generated'
        : null;

  return (
    <div className={`discovery-row${discovery.selected ? ' is-selected' : ''}`}>
      <div className="discovery-row-top">
        <label className="discovery-check-label" htmlFor={checkboxId}>
          <input
            id={checkboxId}
            type="checkbox"
            checked={discovery.selected}
            disabled={disabled}
            onChange={event => { void onToggle(discovery.id, event.target.checked); }}
          />
          <span className="discovery-title">{discovery.title}</span>
        </label>
        <div className="discovery-badges">
          {discovery.rank > 0 && <span className="pill-tag">#{discovery.rank}</span>}
          <span className={`pill-tag${discovery.priority === 'essential' ? ' accent' : ''}`}>
            {priorityLabels[discovery.priority]}
          </span>
          {draftBadge && <span className="pill-tag">{draftBadge}</span>}
        </div>
      </div>

      <p style={{ margin: 0, color: 'var(--ink-reading)', fontSize: 14, lineHeight: 1.55 }}>{discovery.reason}</p>

      <details className="disclosure" style={{ paddingTop: 10 }}>
        <summary>View verified quote ({bookTitle} · {discovery.unit.location})</summary>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <blockquote className="quote-block">{discovery.quote}</blockquote>
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <span className="field-hint" style={{ margin: 0 }}>{bookTitle} · {discovery.unit.location}</span>
            <button
              type="button"
              className="btn-ghost"
              disabled={loadingContext}
              aria-label={`${contextUnit ? 'Hide original context' : 'Inspect original context'} for ${discovery.title}`}
              onClick={toggleContext}
            >
              {loadingContext ? 'Loading context…' : contextUnit ? 'Hide original context' : 'Inspect original context'}
            </button>
          </div>
          {contextError && <div className="error-banner" role="alert">{contextError}</div>}
          {contextUnit && (
            <div className="calm-note">
              <p className="field-hint" style={{ margin: '0 0 8px' }}>{contextUnit.location}</p>
              <textarea className="source-reader-textarea" style={{ minHeight: 150, margin: 0 }} value={contextUnit.text} readOnly rows={7} aria-label={`Original source context for ${discovery.title}`} />
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

export function AiWorkspaceView() {
  const { view, activeBookId, setActiveBookId, navigate, openBookInStudy } = useStudy();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [runs, setRuns] = useState<AiRunInfo[]>([]);
  const [page, setPage] = useState<AiPage | null>(null);
  const [selectedRun, setSelectedRun] = useState('');
  const [providerId, setProviderId] = useState<AiProviderId | ''>('');
  const [presetId, setPresetId] = useState<AiPresetId>('balanced');
  const [stage1Consent, setStage1Consent] = useState(false);
  const [stage2Consent, setStage2Consent] = useState(false);
  const [confirmRecommend, setConfirmRecommend] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<AiPresetRecommendation | null>(null);
  const [updatingSelection, setUpdatingSelection] = useState(false);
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
  const fastModel = activeProvider?.classifierModel
    ?? activeProvider?.presets.find(item => item.id === 'fast')?.model
    ?? activeProvider?.model
    ?? null;
  const activeLabel = activeProvider
    ? (activePreset ? `${activeProvider.label} (${activePreset.model})` : activeProvider.label)
    : '';
  const fastLabel = activeProvider
    ? (fastModel ? `${activeProvider.label} (${fastModel})` : activeProvider.label)
    : '';

  const isTieredProvider = Boolean(activeProvider && activeProvider.id !== 'n8n');
  const viewingTieredRun = page?.run.mode === 'tiered';
  const showTieredControls = isTieredProvider && (!page || viewingTieredRun);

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
    setPage(old => more && old
      ? { ...response, discoveries: old.discoveries, items: [...old.items, ...response.items] }
      : { ...response, discoveries: response.discoveries ?? [] });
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
    setStage1Consent(false);
    setStage2Consent(false);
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
      setStage1Consent(false);
      setStage2Consent(false);
      setConfirmRecommend(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRecommending(false);
    }
  }

  async function runAction(kind: 'start' | 'continue' | 'pause' | 'generate') {
    if (!bookId) return;
    setBusy(true);
    setError('');
    try {
      const provider = activeProvider?.id;
      const preset = activePreset?.id;
      const target = { ...(provider ? { provider } : {}), ...(preset ? { preset } : {}) };
      if (kind === 'start') {
        const mode = isTieredProvider ? 'tiered' : 'single';
        const created = await bookApi<{ id: string }>('/api/ai/runs', jsonOptions('POST', {
          bookId,
          consent: stage1Consent,
          mode,
          ...(provider ? { provider } : {}),
          ...(mode === 'single' && preset ? { preset } : {}),
        }));
        selectedRunRef.current = created.id;
        setSelectedRun(created.id);
      } else if (kind === 'generate') {
        const targetRunId = selectedRunRef.current || selectedRun || page?.run.id;
        if (!targetRunId) return;
        await bookApi(`/api/ai/runs/${targetRunId}`, jsonOptions('POST', {
          action: 'generate',
          consent: stage2Consent,
          ...target,
        }));
      } else {
        const targetRunId = selectedRunRef.current || selectedRun || page?.run.id;
        if (!targetRunId) return;
        await bookApi(`/api/ai/runs/${targetRunId}`, jsonOptions('POST', {
          action: kind,
          ...(kind === 'continue' ? { consent: stage1Consent, ...target } : {}),
        }));
      }
      setStage1Consent(false);
      setStage2Consent(false);
      await refreshBookAi(bookId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function updateDiscoverySelection(payload: { action: 'toggle'; discoveryId: string; selected: boolean } | { action: 'preset'; preset: 'essential' | 'recommended' | 'all' | 'none' }) {
    if (!selectedRun) return;
    const previous = page?.discoveries ?? null;
    setPage(old => {
      if (!old) return old;
      const nextDiscoveries = old.discoveries.map(item => {
        if (payload.action === 'toggle') return item.id === payload.discoveryId ? { ...item, selected: payload.selected } : item;
        if (payload.preset === 'all') return { ...item, selected: true };
        if (payload.preset === 'none') return { ...item, selected: false };
        if (payload.preset === 'essential') return { ...item, selected: item.priority === 'essential' };
        return { ...item, selected: item.priority !== 'optional' };
      });
      return { ...old, discoveries: nextDiscoveries };
    });
    setStage2Consent(false);
    setUpdatingSelection(true);
    setError('');
    try {
      await bookApi(`/api/ai/runs/${selectedRun}/discoveries`, jsonOptions('PATCH', payload));
      await loadPage(selectedRun);
    } catch (err) {
      if (previous) setPage(old => old ? { ...old, discoveries: previous } : old);
      setError(errorMessage(err));
    } finally {
      setUpdatingSelection(false);
    }
  }

  const discoveries = page?.discoveries ?? [];
  const selectedDiscoveriesCount = discoveries.filter(item => item.selected).length;
  const pendingSelectedCount = discoveries.filter(item => item.selected && item.status === 'discovered').length;
  const generatedDiscoveriesCount = discoveries.filter(item => item.status === 'generated').length;

  const ideasPerCall = preview?.tiered?.ideasPerCall ?? 2;
  const ideasPerStep = preview?.tiered?.ideasPerStep ?? 24;
  const nextStage2Ideas = Math.min(pendingSelectedCount, ideasPerStep);
  const nextStage2Calls = Math.ceil(nextStage2Ideas / ideasPerCall);
  const totalStage2Calls = Math.ceil(pendingSelectedCount / ideasPerCall);

  const stage1Complete = Boolean(viewingTieredRun && page && page.run.nextChunk >= page.run.totalChunks);
  const hasDiscoveries = viewingTieredRun && discoveries.length > 0;
  const hasDrafts = Boolean(page && page.items.length > 0);
  const canContinueStage1 = Boolean(
    viewingTieredRun && page && ['paused', 'failed'].includes(page.run.status) && page.run.nextChunk < page.run.totalChunks,
  );
  const canContinueSingle = Boolean(
    page && page.run.mode !== 'tiered' && ['paused', 'failed'].includes(page.run.status),
  );

  const step1State = stage1Complete ? 'done' : 'active';
  const step2State = hasDrafts && pendingSelectedCount === 0 && stage1Complete
    ? 'done'
    : hasDiscoveries && (!running || page?.run.stage === 'curating')
      ? 'active'
      : 'pending';
  const step3State = page?.run.stage === 'completed'
    ? 'done'
    : (running && page?.run.stage === 'generating') || hasDrafts
      ? 'active'
      : 'pending';

  const recommendedPresetLabel = recommendation
    ? activeProvider?.presets.find(item => item.id === recommendation.preset)?.label ?? recommendation.preset
    : '';

  return (
    <section className={view === 'workspace' ? '' : 'is-hidden'} data-view="workspace" aria-labelledby="workspace-title">
      <div className="view-header">
        <div>
          <h1 id="workspace-title" tabIndex={-1}>AI Workspace</h1>
          <p>
            {showTieredControls
              ? 'Scan the whole book cheaply first, pick the ideas worth mastering, then generate applied practice and recall cards.'
              : 'Discover high-value passages in reading order and review AI-drafted practice and recall cards before accepting them.'}
          </p>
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
          {showTieredControls && (
            <ol className="stage-strip" aria-label="Tiered study workflow steps">
              <li className={`stage-step ${step1State}`}>
                <span className="stage-num" aria-hidden="true">1</span>
                <span>Discover &amp; rank (fast model)</span>
              </li>
              <li className={`stage-step ${step2State}`}>
                <span className="stage-num" aria-hidden="true">2</span>
                <span>Choose ideas locally</span>
              </li>
              <li className={`stage-step ${step3State}`}>
                <span className="stage-num" aria-hidden="true">3</span>
                <span>Generate &amp; review drafts</span>
              </li>
            </ol>
          )}

          <div className="panel-card">
            <div className="ai-controls-grid" style={{ marginTop: 0 }}>
              <label className="field-label" htmlFor="ai-book-select">
                Book to analyze
                <select
                  id="ai-book-select"
                  className="field-select"
                  value={book.id}
                  disabled={busy || running || recommending}
                  onChange={event => setActiveBookId(event.target.value)}
                >
                  {readyBooks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>
              </label>

              {config && config.providers.length > 1 && activeProvider && (
                <label className="field-label" htmlFor="ai-provider-select">
                  AI provider
                  <select
                    id="ai-provider-select"
                    className="field-select"
                    value={activeProvider.id}
                    disabled={busy || running || recommending}
                    onChange={event => {
                      setProviderId(event.target.value as AiProviderId);
                      setStage1Consent(false);
                      setStage2Consent(false);
                      setConfirmRecommend(false);
                      setRecommendation(null);
                    }}
                  >
                    {config.providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>
              )}

              {!showTieredControls && activeProvider && activeProvider.presets.length > 0 && activePreset && (
                <label className="field-label" htmlFor="ai-single-preset-select">
                  Model preset
                  <select
                    id="ai-single-preset-select"
                    className="field-select"
                    value={activePreset.id}
                    disabled={busy || running || recommending}
                    onChange={event => {
                      setPresetId(event.target.value as AiPresetId);
                      setStage1Consent(false);
                    }}
                  >
                    {activeProvider.presets.map(item => (
                      <option key={item.id} value={item.id}>{item.label} ({item.model})</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {!config && !error && <p className="field-hint">Loading AI provider settings…</p>}
            {config && !config.configured && (
              <div className="calm-note" style={{ marginBottom: 14 }}>
                <p><strong>AI provider not connected yet.</strong> {config.message}</p>
              </div>
            )}

            {showTieredControls && preview?.tiered && activeProvider && (
              <p className="field-hint" style={{ marginBottom: 14 }}>
                <strong>Stage 1 (Fast discovery):</strong> {preview.totalChunks} text chunks · approximately {preview.tiered.discoveryCallsTotal} fast model calls with {fastLabel} (up to {preview.tiered.discoveryChunksPerStep} chunks / {preview.tiered.discoveryCallsPerStep} calls per step, plus 1 compact cross-book ranking pass when more than 3 ideas are found). You can pause anytime.
              </p>
            )}

            {!showTieredControls && preview && (
              <p className="field-hint" style={{ marginBottom: 14 }}>
                {preview.totalChunks} text chunks · approximately {preview.totalCalls} model calls for the complete book. Each step sends up to 12 chunks (60,000 characters) in at most 6 calls, then pauses for your decision. The first step is estimated at {preview.charactersPerStep.toLocaleString()} characters.
              </p>
            )}

            {config?.configured && activeProvider && (
              <label className="checkbox-row" htmlFor="ai-stage1-consent" style={{ marginBottom: 16 }}>
                <input
                  id="ai-stage1-consent"
                  type="checkbox"
                  checked={stage1Consent}
                  onChange={event => setStage1Consent(event.target.checked)}
                  disabled={busy || running || recommending}
                />
                <span>
                  {showTieredControls
                    ? `Send this Stage 1 discovery step’s book text and attribution to ${fastLabel} (${activeProvider.destination}). Provider charges may apply.`
                    : activeProvider.id === 'n8n'
                      ? `Send this step’s book text and attribution to ${activeProvider.destination} and its configured provider, ${activeLabel}. Provider charges may apply.`
                      : `Send this step’s book text and attribution to ${activeLabel} (${activeProvider.destination}). Provider charges may apply.`}
                </span>
              </label>
            )}

            <div className="actions">
              {canContinueStage1 && (
                <button
                  type="button"
                  className="btn"
                  disabled={!config?.configured || !stage1Consent || busy || recommending}
                  onClick={() => runAction('continue')}
                >
                  <PlayIcon size={15} weight="fill" aria-hidden="true" />
                  <span>{busy ? 'Working…' : 'Continue Stage 1 discovery'}</span>
                </button>
              )}
              <button
                type="button"
                className={canContinueStage1 ? 'btn btn-secondary' : 'btn'}
                disabled={!config?.configured || !stage1Consent || busy || running || recommending}
                onClick={() => runAction('start')}
              >
                {!canContinueStage1 && <PlayIcon size={15} weight="fill" aria-hidden="true" />}
                <span>
                  {busy
                    ? 'Working…'
                    : showTieredControls
                      ? (canContinueStage1 ? 'Start fresh discovery' : 'Start Stage 1 discovery')
                      : 'Start new book analysis'}
                </span>
              </button>
              {canContinueSingle && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!config?.configured || !stage1Consent || busy || recommending}
                  onClick={() => runAction('continue')}
                >
                  Continue analysis
                </button>
              )}
              {running && (!viewingTieredRun || page?.run.stage === 'discovering') && (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => runAction('pause')}>
                  <PauseIcon size={15} aria-hidden="true" />
                  <span>{viewingTieredRun ? 'Pause discovery' : 'Pause analysis'}</span>
                </button>
              )}
            </div>

            {runs.length > 0 && (
              <label className="field-label" htmlFor="ai-history-select" style={{ marginTop: 18, maxWidth: 420 }}>
                Analysis history
                <select
                  id="ai-history-select"
                  className="field-select"
                  value={selectedRun}
                  disabled={busy || running}
                  onChange={event => {
                    selectedRunRef.current = event.target.value;
                    setSelectedRun(event.target.value);
                    setPage(null);
                    setStage1Consent(false);
                    setStage2Consent(false);
                    loadPage(event.target.value).catch(err => setError(errorMessage(err)));
                  }}
                >
                  {runs.map(run => (
                    <option key={run.id} value={run.id}>
                      {new Date(run.createdAt).toLocaleString()} · {run.mode === 'tiered' ? '2-stage' : '1-stage'} · {run.status}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {page && (
            <div className="draft-list">
              <div className="calm-note" role="status">
                {viewingTieredRun ? (
                  <>
                    <p>
                      <strong>
                        {running && page.run.stage === 'discovering'
                          ? 'Stage 1: Discovering ideas'
                          : running && page.run.stage === 'generating'
                            ? 'Stage 2: Generating study drafts'
                            : page.run.stage === 'completed'
                              ? 'Analysis complete'
                              : page.run.status === 'failed'
                                ? 'Analysis needs attention'
                                : stage1Complete
                                  ? 'Stage 1 discovery complete'
                                  : 'Stage 1 paused'}
                      </strong>{' '}
                      · {page.run.nextChunk} / {page.run.totalChunks} chunks scanned · {discoveries.length} verified {discoveries.length === 1 ? 'idea' : 'ideas'}
                    </p>
                    <progress className="progress-native" max={page.run.totalChunks || 1} value={page.run.nextChunk} aria-label="Stage 1 discovery progress" />
                    {canContinueStage1 && !page.run.error && (
                      <p className="field-hint" style={{ marginTop: 6 }}>
                        Paused at {page.run.nextChunk} of {page.run.totalChunks} chunks ({page.run.totalChunks - page.run.nextChunk} remaining). Check the Stage 1 consent box above and click <strong>Continue Stage 1 discovery</strong> to scan the rest of the book.
                      </p>
                    )}
                    {(page.run.stage === 'generating' || page.run.targetCount > 0) && (
                      <>
                        <p className="field-hint" style={{ marginTop: 6 }}>
                          Stage 2 drafts: {page.run.generated} / {page.run.targetCount || selectedDiscoveriesCount} selected ideas processed
                        </p>
                        <progress className="progress-native" max={page.run.targetCount || 1} value={page.run.generated} aria-label="Stage 2 generation progress" />
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <p>
                      <strong>
                        {page.run.status === 'running' ? 'Analysing' : page.run.status === 'completed' ? 'Analysis complete' : page.run.status === 'failed' ? 'Analysis needs attention' : 'Analysis paused'}
                      </strong>{' '}
                      · {page.run.nextChunk} / {page.run.totalChunks} chunks checked
                    </p>
                    <progress className="progress-native" max={page.run.totalChunks || 1} value={page.run.nextChunk} aria-label="Book analysis progress" />
                  </>
                )}
                {page.run.error && <p>{page.run.error}</p>}
                {page.run.skipped > 0 && (
                  <p className="field-hint">{page.run.skipped} {page.run.skipped === 1 ? 'item was' : 'items were'} not retained because the quote, format, or source support was invalid or a limit was reached.</p>
                )}
                <p className="field-hint">Freshness checks are off. Drafts reflect the book’s source text and require your review before entering Study.</p>
              </div>

              {viewingTieredRun && !running && discoveries.length === 0 && (
                <div className="panel-card empty-state">
                  <h3>No usable passages discovered yet.</h3>
                  <p>Continue Stage 1 if chunks remain, or start a fresh discovery pass.</p>
                </div>
              )}

              {hasDiscoveries && (
                <div className="panel-card discovery-panel">
                  <div className="discovery-head">
                    <h2>Discovered ideas</h2>
                    <span className="field-hint" style={{ margin: 0 }}>
                      {selectedDiscoveriesCount} of {discoveries.length} selected · {generatedDiscoveriesCount} {generatedDiscoveriesCount === 1 ? 'draft' : 'drafts'} ready
                    </span>
                  </div>

                  {!stage1Complete && (
                    <p className="field-hint" style={{ margin: 0 }}>
                      Partial coverage: Stage 1 has checked {page.run.nextChunk} of {page.run.totalChunks} chunks. You can continue Stage 1 above for whole-book ranking, or generate provisional drafts from these ideas now.
                    </p>
                  )}

                  <div className="discovery-toolbar" role="group" aria-label="Quick idea selection">
                    <button type="button" className="btn-ghost" disabled={busy || running || updatingSelection} onClick={() => updateDiscoverySelection({ action: 'preset', preset: 'essential' })}>Essential only</button>
                    <button type="button" className="btn-ghost" disabled={busy || running || updatingSelection} onClick={() => updateDiscoverySelection({ action: 'preset', preset: 'recommended' })}>Recommended</button>
                    <button type="button" className="btn-ghost" disabled={busy || running || updatingSelection} onClick={() => updateDiscoverySelection({ action: 'preset', preset: 'all' })}>Select all</button>
                    <button type="button" className="btn-ghost" disabled={busy || running || updatingSelection} onClick={() => updateDiscoverySelection({ action: 'preset', preset: 'none' })}>Clear</button>
                  </div>

                  <fieldset className="discovery-fieldset">
                    <legend className="visually-hidden">Discovered ideas to include in Stage 2 generation</legend>
                    {discoveries.map(item => (
                      <DiscoveryRow
                        key={item.id}
                        discovery={item}
                        bookId={book.id}
                        bookTitle={book.title}
                        disabled={busy || running || updatingSelection}
                        onToggle={(discoveryId, selected) => updateDiscoverySelection({ action: 'toggle', discoveryId, selected })}
                      />
                    ))}
                  </fieldset>

                  {activeProvider && activeProvider.id !== 'n8n' && (
                    <div className="stage2-box">
                      <h3>Stage 2: Generate practice &amp; recall drafts</h3>

                      <div className="ai-controls-grid" style={{ margin: 0 }}>
                        {activeProvider.presets.length > 0 && activePreset && (
                          <label className="field-label" htmlFor="ai-stage2-preset-select">
                            Stage 2 model preset
                            <select
                              id="ai-stage2-preset-select"
                              className="field-select"
                              value={activePreset.id}
                              disabled={busy || running || recommending}
                              onChange={event => {
                                setPresetId(event.target.value as AiPresetId);
                                setStage2Consent(false);
                              }}
                            >
                              {activeProvider.presets.map(item => (
                                <option key={item.id} value={item.id}>{item.label} ({item.model})</option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>

                      {activePreset && <p className="field-hint" style={{ margin: 0 }}>{activePreset.summary}</p>}

                      {activeProvider.classifierModel && !confirmRecommend && (
                        <div>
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

                      {activeProvider.classifierModel && confirmRecommend && (
                        <div className="calm-note">
                          <p>
                            Send up to 3 short excerpts (at most 4,500 characters) from <strong>{book.title}</strong> to {activeProvider.label} ({activeProvider.classifierModel}) at {activeProvider.destination} to suggest a Stage 2 preset. Provider charges may apply.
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

                      {recommendation && recommendation.provider === activeProvider.id && (
                        <div className="calm-note" role="status">
                          <p><strong>Recommended: {recommendedPresetLabel} ({recommendation.recommendedModel})</strong> · {complexityLabels[recommendation.complexity]}</p>
                          <p>{recommendation.reason}</p>
                          <p className="field-hint">
                            Checked {recommendation.excerptCount} sample {recommendation.excerptCount === 1 ? 'excerpt' : 'excerpts'} ({recommendation.sampledChars.toLocaleString()} characters) with {recommendation.classifierModel}. You can still pick any Stage 2 preset before generating.
                          </p>
                        </div>
                      )}

                      <p className="field-hint" style={{ margin: 0 }}>
                        {pendingSelectedCount > 0
                          ? `Ready to generate drafts for ${pendingSelectedCount} selected ${pendingSelectedCount === 1 ? 'idea' : 'ideas'} (~${totalStage2Calls} ${totalStage2Calls === 1 ? 'call' : 'calls'} total; this step sends ${nextStage2Ideas} ${nextStage2Ideas === 1 ? 'idea' : 'ideas'} in ${nextStage2Calls} ${nextStage2Calls === 1 ? 'call' : 'calls'} with verified quotes and surrounding source context).`
                          : 'Select at least one idea without a draft above to generate study material.'}
                      </p>

                      {pendingSelectedCount > 0 && (
                        <label className="checkbox-row" htmlFor="ai-stage2-consent">
                          <input
                            id="ai-stage2-consent"
                            type="checkbox"
                            checked={stage2Consent}
                            onChange={event => setStage2Consent(event.target.checked)}
                            disabled={busy || running || recommending}
                          />
                          <span>
                            Send {nextStage2Ideas} selected {nextStage2Ideas === 1 ? 'idea' : 'ideas'} and surrounding book context to {activeLabel} ({activeProvider.destination}). Provider charges may apply.
                          </span>
                        </label>
                      )}

                      <div className="actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={!config?.configured || pendingSelectedCount === 0 || !stage2Consent || busy || running || recommending}
                          onClick={() => runAction('generate')}
                        >
                          <SparkleIcon size={15} weight="fill" aria-hidden="true" />
                          <span>
                            {busy
                              ? 'Working…'
                              : page.run.stage === 'generating' && ['paused', 'failed'].includes(page.run.status)
                                ? `Continue generating (${pendingSelectedCount} left)`
                                : `Generate study drafts (${pendingSelectedCount})`}
                          </span>
                        </button>
                        {running && page.run.stage === 'generating' && (
                          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => runAction('pause')}>
                            <PauseIcon size={15} aria-hidden="true" />
                            <span>Pause generation</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!viewingTieredRun && page.items.length === 0 && !running && (
                <div className="panel-card empty-state">
                  <h3>No usable drafts in the completed portion yet.</h3>
                  <p>Continue the analysis if text remains, or switch model preset and start a fresh pass.</p>
                </div>
              )}

              {viewingTieredRun && page.items.length > 0 && (
                <h2 className="drafts-section-title">Study drafts to review</h2>
              )}

              {page.items.map(draft => (
                <DraftCard
                  key={`${draft.id}:${draft.status}`}
                  draft={draft}
                  bookId={book.id}
                  bookTitle={book.title}
                  onDone={() => refreshBookAi(book.id)}
                  onOpenStudy={() => openBookInStudy(book.id, 'practice')}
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
