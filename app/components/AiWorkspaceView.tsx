'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BookOpenIcon,
  CheckIcon,
  PauseIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  SparkleIcon,
  XIcon,
} from '@phosphor-icons/react';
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
import { PriorityGlossary } from './PriorityGlossary';
import { useStudy } from './StudyProvider';
import { handleTabListKeyDown } from './tabs';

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

type IdeaFilter = 'all' | 'essential' | 'useful' | 'optional' | 'selected';
const workspaceTabs = ['ideas', 'drafts'] as const;
const runStatusLabels: Record<string, string> = {
  running: 'running',
  paused: 'paused',
  completed: 'finished',
  failed: 'stopped with an error',
};
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
type IdeaGrouping = 'priority' | 'chapter';
type DraftFilter = 'all' | 'draft' | 'accepted' | 'rejected';

function DraftReviewDrawer({
  draft,
  bookId,
  bookTitle,
  index,
  total,
  onPrev,
  onNext,
  onClose,
  onDone,
  onOpenStudy,
  onReadInBook,
}: {
  draft: AiDraft;
  bookId: string;
  bookTitle: string;
  index: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  onDone: () => Promise<void>;
  onOpenStudy: () => void;
  onReadInBook: () => void;
}) {
  const [title, setTitle] = useState(draft.title);
  const [question, setQuestion] = useState(draft.question);
  const [answer, setAnswer] = useState(draft.answer);
  const [prompt, setPrompt] = useState(draft.prompt);
  const [choices, setChoices] = useState(draft.choices);
  const [correctChoice, setCorrectChoice] = useState(draft.correctChoice);
  const [explanation, setExplanation] = useState(draft.explanation);
  const [verifiedSource, setVerifiedSource] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [editing, setEditing] = useState(false);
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

  async function approve(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/ai/suggestions/${draft.id}`, jsonOptions('POST', {
        reviewed,
        material: {
          title,
          question,
          answer,
          prompt,
          choices,
          correctChoice,
          explanation,
          ...(verifiedSource.trim() ? { verifiedSource: verifiedSource.trim() } : {}),
        },
      }));
      await onDone();
      window.dispatchEvent(new Event('commonplace:materials-changed'));
      window.dispatchEvent(new Event('commonplace:passages-changed'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function setDiscarded(discard: boolean) {
    setBusy(true);
    setError('');
    try {
      await bookApi(`/api/ai/suggestions/${draft.id}`, jsonOptions('POST', { action: discard ? 'reject' : 'restore' }));
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const formRef = useRef<HTMLFormElement>(null);
  // ⌘/Ctrl+Enter accepts once the review box is ticked.
  useEffect(() => {
    if (draft.status !== 'draft') return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
      if (!reviewed || busy) return;
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, draft.status, reviewed]);

  const statusLabel = draft.status === 'accepted' ? 'Accepted' : draft.status === 'rejected' ? 'Discarded' : 'Needs review';

  return (
    <aside
      className="reader-drawer drawer-right ai-detail-drawer"
      role="dialog"
      aria-modal="true"
      aria-label={`Review draft: ${draft.title}`}
    >
      <div className="reader-drawer-head">
        <div className="actions" style={{ gap: 8 }}>
          <span className={`pill-tag${draft.status === 'accepted' ? ' accent' : ''}`}>{statusLabel}</span>
          {total > 1 && (
            <span className="field-hint" style={{ margin: 0 }}>
              {index + 1} of {total}
            </span>
          )}
        </div>
        <div className="actions" style={{ gap: 4 }}>
          {total > 1 && (
            <>
            <button type="button" className="reader-turn-btn" aria-label="Previous draft" disabled={!onPrev || busy} onClick={() => onPrev?.()}>
              <ArrowLeftIcon size={14} aria-hidden="true" />
            </button>
            <button type="button" className="reader-turn-btn" aria-label="Next draft" disabled={!onNext || busy} onClick={() => onNext?.()}>
              <ArrowRightIcon size={14} aria-hidden="true" />
            </button>
            </>
          )}
          <button type="button" className="reader-bar-btn" aria-label="Close draft review" onClick={onClose}>
            <XIcon size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="ai-drawer-body">
        <div>
          <p className="field-hint" style={{ margin: '0 0 4px' }}>{bookTitle} · {draft.unit.location}</p>
          <h2 className="ai-drawer-title">{draft.title}</h2>
        </div>

        <section className="ai-drawer-section">
          <h3 className="ai-drawer-label">Source passage</h3>
          <blockquote className="quote-block">{draft.quote}</blockquote>
          <p className="field-hint" style={{ margin: '6px 0 0' }}>{draft.reason}</p>
          <div className="actions" style={{ marginTop: 8 }}>
            <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={onReadInBook}>
              <BookOpenIcon size={14} aria-hidden="true" />
              <span>Read in book</span>
            </button>
            <button type="button" className="btn-ghost" style={{ padding: 0 }} disabled={loadingContext} onClick={toggleContext}>
              {loadingContext ? 'Loading…' : contextUnit ? 'Hide section text' : 'Inspect section text'}
            </button>
          </div>
          {contextUnit && (
            <textarea
              className="source-reader-textarea"
              style={{ minHeight: 140, marginTop: 8 }}
              value={contextUnit.text}
              readOnly
              rows={6}
              aria-label={`Section text for ${draft.title}`}
            />
          )}
        </section>

        {error && <div className="error-banner" role="alert"><span>{error}</span></div>}

        {draft.status === 'accepted' ? (
          <div className="calm-note" style={{ display: 'grid', gap: 10 }}>
            <p style={{ margin: 0 }}><strong>Accepted into Study.</strong> Available in Practice and the Review queue.</p>
            <div className="actions">
              {onNext && (
                <button type="button" className="btn" onClick={onNext}>
                  Next draft <ArrowRightIcon size={14} aria-hidden="true" />
                </button>
              )}
              <button type="button" className={onNext ? 'btn btn-secondary' : 'btn'} onClick={onOpenStudy}>
                Practice it now <ArrowRightIcon size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : draft.status === 'rejected' ? (
          <div className="calm-note" role="status">
            <div className="actions" style={{ justifyContent: 'space-between' }}>
              <p style={{ margin: 0 }}>Discarded. This draft won’t enter Study.</p>
              <button type="button" className="btn-ghost undo-btn" disabled={busy} onClick={() => void setDiscarded(false)}>
                {busy ? 'Restoring…' : 'Undo'}
              </button>
            </div>
          </div>
        ) : (
          <form ref={formRef} onSubmit={approve} className="ai-drawer-form">
            {!editing ? (
              <>
                <section className="ai-drawer-section">
                  <div className="actions" style={{ justifyContent: 'space-between' }}>
                    <h3 className="ai-drawer-label" style={{ margin: 0 }}>Recall flashcard</h3>
                    <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => setEditing(true)}>
                      Edit wording
                    </button>
                  </div>
                  <div className="ai-preview-box">
                    <p style={{ margin: '0 0 6px', fontWeight: 600 }}>{question}</p>
                    <p style={{ margin: 0, color: 'var(--ink-reading)' }}>{answer}</p>
                  </div>
                </section>

                <section className="ai-drawer-section">
                  <h3 className="ai-drawer-label">Applied practice scenario</h3>
                  <div className="ai-preview-box">
                    <p style={{ margin: '0 0 10px' }}>{prompt}</p>
                    <ul className="ai-preview-choices">
                      {choices.map(choice => (
                        <li key={choice.id} className={choice.id === correctChoice ? 'is-correct' : ''}>
                          <strong>{choice.id.toUpperCase()}.</strong> {choice.text}
                          {choice.id === correctChoice && <span className="pill-tag accent" style={{ marginLeft: 6 }}>Expected</span>}
                        </li>
                      ))}
                    </ul>
                    <p className="field-hint" style={{ margin: '10px 0 0' }}>{explanation}</p>
                  </div>
                </section>
              </>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <h3 className="ai-drawer-label" style={{ margin: 0 }}>Edit draft material</h3>
                  <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => setEditing(false)}>
                    Done editing
                  </button>
                </div>
                <label className="field-label">
                  Lesson title
                  <input className="field-input" value={title} onChange={e => setTitle(e.target.value)} required maxLength={160} disabled={busy} />
                </label>
                <label className="field-label">
                  Review question
                  <input className="field-input" value={question} onChange={e => setQuestion(e.target.value)} required maxLength={400} disabled={busy} />
                </label>
                <label className="field-label">
                  Review answer
                  <textarea className="field-textarea" value={answer} onChange={e => setAnswer(e.target.value)} required maxLength={1000} disabled={busy} rows={3} />
                </label>
                <label className="field-label">
                  Practice scenario
                  <textarea className="field-textarea" value={prompt} onChange={e => setPrompt(e.target.value)} required maxLength={1000} disabled={busy} rows={3} />
                </label>
                {choices.map((choice, idx) => (
                  <label className="field-label" key={choice.id}>
                    Choice {choice.id.toUpperCase()}
                    <input
                      className="field-input"
                      value={choice.text}
                      onChange={e => setChoices(old => old.map((item, pos) => pos === idx ? { ...item, text: e.target.value } : item))}
                      required
                      maxLength={300}
                      disabled={busy}
                    />
                  </label>
                ))}
                <label className="field-label">
                  Correct choice
                  <select className="field-select" value={correctChoice} onChange={e => setCorrectChoice(e.target.value as AiDraft['correctChoice'])} disabled={busy}>
                    {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.id.toUpperCase()}</option>)}
                  </select>
                </label>
                <label className="field-label">
                  Practice explanation
                  <textarea className="field-textarea" value={explanation} onChange={e => setExplanation(e.target.value)} required maxLength={1200} disabled={busy} rows={3} />
                </label>
                {draft.timeSensitive && (
                  <label className="field-label">
                    Verified reference URL (optional)
                    <input className="field-input" type="url" value={verifiedSource} onChange={e => setVerifiedSource(e.target.value)} placeholder="https://example.org/docs" disabled={busy} />
                  </label>
                )}
              </div>
            )}

            <div className="ai-drawer-footer">
              <label className="checkbox-row">
                <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} disabled={busy} />
                <span>I reviewed this material against the source passage.</span>
              </label>
              <div className="actions">
                <button type="submit" className="btn" disabled={busy || !reviewed} aria-keyshortcuts="Meta+Enter Control+Enter" aria-describedby={!reviewed ? 'accept-reason' : undefined}>
                  <CheckIcon size={15} weight="bold" aria-hidden="true" />
                  <span>{busy ? 'Saving…' : 'Accept practice and review material'}</span>
                  <kbd className="kbd-hint kbd-on-accent" aria-hidden="true">{isMac() ? '⌘↵' : 'Ctrl+↵'}</kbd>
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void setDiscarded(true)}>
                  Discard
                </button>
              </div>
              {!reviewed && !busy && (
                <p id="accept-reason" className="field-hint" style={{ margin: 0 }}>Tick the review box to accept.</p>
              )}
            </div>
          </form>
        )}
      </div>
    </aside>
  );
}

function IdeaDetailDrawer({
  discovery,
  bookId,
  bookTitle,
  index,
  total,
  disabled,
  onPrev,
  onNext,
  onClose,
  onToggle,
  onOpenDraft,
  onReadInBook,
}: {
  discovery: AiDiscoveryItem;
  bookId: string;
  bookTitle: string;
  index: number;
  total: number;
  disabled: boolean;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  onToggle: (selected: boolean) => void;
  onOpenDraft: (() => void) | null;
  onReadInBook: () => void;
}) {
  const [contextUnit, setContextUnit] = useState<SourceUnit | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState('');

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

  return (
    <aside
      className="reader-drawer drawer-right ai-detail-drawer"
      role="dialog"
      aria-modal="true"
      aria-label={`Idea details: ${discovery.title}`}
    >
      <div className="reader-drawer-head">
        <div className="actions" style={{ gap: 8 }}>
          <span className={`guide-badge badge-${discovery.priority}`}>{priorityLabels[discovery.priority]}</span>
          {total > 1 && <span className="field-hint" style={{ margin: 0 }}>{index + 1} of {total}</span>}
        </div>
        <div className="actions" style={{ gap: 4 }}>
          {total > 1 && (
            <>
            <button type="button" className="reader-turn-btn" aria-label="Previous idea" disabled={!onPrev} onClick={() => onPrev?.()}>
              <ArrowLeftIcon size={14} aria-hidden="true" />
            </button>
            <button type="button" className="reader-turn-btn" aria-label="Next idea" disabled={!onNext} onClick={() => onNext?.()}>
              <ArrowRightIcon size={14} aria-hidden="true" />
            </button>
            </>
          )}
          <button type="button" className="reader-bar-btn" aria-label="Close idea details" onClick={onClose}>
            <XIcon size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="ai-drawer-body">
        <div>
          <p className="field-hint" style={{ margin: '0 0 4px' }}>{bookTitle} · {discovery.unit.location}</p>
          <h2 className="ai-drawer-title">{discovery.title}</h2>
        </div>

        <section className="ai-drawer-section">
          <h3 className="ai-drawer-label">Why it matters</h3>
          <p style={{ margin: 0, lineHeight: 1.65, color: 'var(--ink-reading)' }}>{discovery.reason}</p>
        </section>

        <section className="ai-drawer-section">
          <h3 className="ai-drawer-label">Verified quote from the book</h3>
          <blockquote className="quote-block">{discovery.quote}</blockquote>
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={onReadInBook}>
              <BookOpenIcon size={14} aria-hidden="true" />
              <span>Read in book</span>
            </button>
            <button type="button" className="btn-ghost" style={{ padding: 0 }} disabled={loadingContext} onClick={toggleContext}>
              {loadingContext ? 'Loading…' : contextUnit ? 'Hide section text' : 'Inspect section text'}
            </button>
          </div>
          {contextError && <div className="error-banner" role="alert" style={{ marginTop: 8 }}>{contextError}</div>}
          {contextUnit && (
            <textarea
              className="source-reader-textarea"
              style={{ minHeight: 150, marginTop: 10 }}
              value={contextUnit.text}
              readOnly
              rows={7}
              aria-label={`Section text for ${discovery.title}`}
            />
          )}
        </section>

        <div className="ai-drawer-footer">
          {discovery.status === 'generated' ? (
            <div className="actions">
              <span className="pill-tag accent">
                {discovery.suggestion?.status === 'accepted' ? 'Accepted in Study' : 'Practice draft ready'}
              </span>
              {onOpenDraft && (
                <button type="button" className="btn" onClick={onOpenDraft}>
                  Open draft <ArrowRightIcon size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={discovery.selected}
                disabled={disabled}
                onChange={event => onToggle(event.target.checked)}
              />
              <span>Include this idea when making practice</span>
            </label>
          )}
        </div>
      </div>
    </aside>
  );
}

export function AiWorkspaceView() {
  const { view, activeBookId, setActiveBookId, navigate, openBookInStudy, openBookReader } = useStudy();
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [runs, setRuns] = useState<AiRunInfo[]>([]);
  const [page, setPage] = useState<AiPage | null>(null);
  const [selectedRun, setSelectedRun] = useState('');
  const [providerId, setProviderId] = useState<AiProviderId | ''>('');
  const [presetId, setPresetId] = useState<AiPresetId>('balanced');

  const [manualTab, setManualTab] = useState<'ideas' | 'drafts' | null>(null);
  const [ideaFilter, setIdeaFilter] = useState<IdeaFilter>('all');
  const [ideaGrouping, setIdeaGrouping] = useState<IdeaGrouping>('priority');
  const [draftFilter, setDraftFilter] = useState<DraftFilter>('all');
  const [activeIdeaId, setActiveIdeaId] = useState<string | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [showRescan, setShowRescan] = useState(false);
  const [showGenerateWhenPaused, setShowGenerateWhenPaused] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const [stage1Consent, setStage1Consent] = useState(false);
  const [reanalyseOpen, setReanalyseOpen] = useState(false);
  const [stage2Consent, setStage2Consent] = useState(false);
  const [confirmRecommend, setConfirmRecommend] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<AiPresetRecommendation | null>(null);
  const [updatingSelection, setUpdatingSelection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectedRunRef = useRef('');

  const readyBooks = books.filter(book => book.status === 'ready');
  const book = readyBooks.find(item => item.id === activeBookId) ?? readyBooks[0] ?? null;
  const bookId = book?.id ?? '';

  const activeProvider = config?.providers.find(item => item.id === providerId)
    ?? config?.providers.find(item => item.id === config.defaultProvider)
    ?? config?.providers[0]
    ?? null;
  const activePreset = activeProvider?.presets.find(item => item.id === presetId)
    ?? activeProvider?.presets.find(item => item.id === activeProvider.defaultPreset)
    ?? activeProvider?.presets[0]
    ?? null;
  const isTieredProvider = Boolean(activeProvider && activeProvider.id !== 'n8n');
  const viewingTieredRun = page ? page.run.mode === 'tiered' : isTieredProvider;
  const showTieredControls = isTieredProvider && (!page || page.run.mode === 'tiered');

  const withModel = (label: string, model: string | null | undefined) => (model ? `${label} (${model})` : label);
  const activeLabel = activeProvider
    ? withModel(activeProvider.label, activePreset?.model ?? activeProvider.model)
    : (config?.provider ?? 'configured provider');
  const fastLabel = activeProvider
    ? withModel(activeProvider.label, activeProvider.classifierModel ?? activeProvider.model)
    : activeLabel;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && (activeIdeaId || activeDraftId)) {
        event.preventDefault();
        setActiveIdeaId(null);
        setActiveDraftId(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIdeaId, activeDraftId]);

  const loadBooks = useCallback(async () => {
    setBooks(await bookApi<LibraryBook[]>('/api/books'));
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
    setReanalyseOpen(false);
    setStage2Consent(false);
    setConfirmRecommend(false);
    setRecommendation(null);
    setManualTab(null);
    setActiveIdeaId(null);
    setActiveDraftId(null);
    setShowRescan(false);
    setShowGenerateWhenPaused(false);
    setIdeaFilter('all');
    setDraftFilter('all');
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
      setReanalyseOpen(false);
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
        setShowRescan(false);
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
      setReanalyseOpen(false);
      setStage2Consent(false);
      setManualTab(null);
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
        return { ...item, selected: item.priority === 'essential' || item.priority === 'useful' };
      });
      return { ...old, discoveries: nextDiscoveries };
    });
    setUpdatingSelection(true);
    setError('');
    try {
      await bookApi(`/api/ai/runs/${selectedRun}/discoveries`, jsonOptions('PATCH', payload));
    } catch (err) {
      if (previous) setPage(old => (old ? { ...old, discoveries: previous } : old));
      setError(errorMessage(err));
    } finally {
      setUpdatingSelection(false);
    }
  }

  const discoveries = useMemo(() => page?.discoveries ?? [], [page]);
  const drafts = useMemo(() => page?.items ?? [], [page]);

  const selectedDiscoveriesCount = discoveries.filter(item => item.selected).length;
  const pendingSelectedCount = discoveries.filter(item => item.selected && item.status === 'discovered').length;
  const generatedDiscoveriesCount = discoveries.filter(item => item.status === 'generated').length;

  const essentialCount = discoveries.filter(item => item.priority === 'essential').length;
  const usefulCount = discoveries.filter(item => item.priority === 'useful').length;
  const optionalCount = discoveries.filter(item => item.priority === 'optional').length;

  const pendingDraftsCount = drafts.filter(item => item.status === 'draft').length;
  const acceptedDraftsCount = drafts.filter(item => item.status === 'accepted').length;
  const rejectedDraftsCount = drafts.filter(item => item.status === 'rejected').length;

  const ideasPerCall = preview?.tiered?.ideasPerCall ?? 2;
  const ideasPerStep = preview?.tiered?.ideasPerStep ?? 24;
  const nextStage2Ideas = Math.min(pendingSelectedCount, ideasPerStep);
  const nextStage2Calls = Math.ceil(nextStage2Ideas / ideasPerCall);

  const hasDiscoveries = viewingTieredRun && discoveries.length > 0;
  const hasDrafts = drafts.length > 0;
  const canContinueStage1 = Boolean(
    viewingTieredRun && page && ['paused', 'failed'].includes(page.run.status) && page.run.nextChunk < page.run.totalChunks,
  );
  const canContinueSingle = Boolean(
    page && page.run.mode !== 'tiered' && ['paused', 'failed'].includes(page.run.status),
  );

  const defaultTab: 'ideas' | 'drafts' = !viewingTieredRun
    ? 'drafts'
    : hasDrafts && (pendingDraftsCount > 0 || pendingSelectedCount === 0)
      ? 'drafts'
      : 'ideas';
  const activeTab: 'ideas' | 'drafts' = viewingTieredRun ? (manualTab ?? defaultTab) : 'drafts';

  const filteredDiscoveries = useMemo(() => {
    if (ideaFilter === 'all') return discoveries;
    if (ideaFilter === 'selected') return discoveries.filter(item => item.selected);
    return discoveries.filter(item => item.priority === ideaFilter);
  }, [discoveries, ideaFilter]);

  const groupedDiscoveries = useMemo(() => {
    if (ideaGrouping === 'priority') {
      return [{ heading: null as string | null, items: filteredDiscoveries }];
    }
    const groups = new Map<string, AiDiscoveryItem[]>();
    for (const item of filteredDiscoveries) {
      const key = item.unit.location || 'Book section';
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([heading, items]) => ({ heading, items }));
  }, [filteredDiscoveries, ideaGrouping]);

  const filteredDrafts = useMemo(() => {
    if (draftFilter === 'all') return drafts;
    return drafts.filter(item => item.status === draftFilter);
  }, [drafts, draftFilter]);

  const activeIdeaIndex = activeIdeaId ? filteredDiscoveries.findIndex(item => item.id === activeIdeaId) : -1;
  const activeIdea = activeIdeaIndex >= 0 ? filteredDiscoveries[activeIdeaIndex] : null;
  const activeDraftIndex = activeDraftId ? filteredDrafts.findIndex(item => item.id === activeDraftId) : -1;
  const activeDraft = activeDraftIndex >= 0 ? filteredDrafts[activeDraftIndex] : null;

  const recommendedPresetLabel = recommendation
    ? activeProvider?.presets.find(item => item.id === recommendation.preset)?.label ?? recommendation.preset
    : '';

  const reviewFirst = pendingDraftsCount > 0 && !running && !canContinueSingle;
  // A finished run (or one with drafts waiting) puts its paid re-run behind an explicit "Analyse again…" step.
  const gateRerun = (reviewFirst || page?.run.status === 'completed') && !running && !canContinueSingle;
  const singleSendScope = page && canContinueSingle
    ? `the remaining ${page.run.totalChunks - page.run.nextChunk} of ${page.run.totalChunks} parts of the book`
    : preview
      ? `the whole book (${preview.totalChunks} ${preview.totalChunks === 1 ? 'part' : 'parts'}, about ${preview.totalCalls} ${preview.totalCalls === 1 ? 'request' : 'requests'})`
      : 'the book’s text';

  // Decide which single clear Next Action mode sits at the top
  const topActionMode: 'scan' | 'running' | 'paused' | 'generate' | 'review' | 'single' = !showTieredControls
    ? 'single'
    : running
      ? 'running'
      : showRescan || !hasDiscoveries
        ? 'scan'
        : canContinueStage1 && !showGenerateWhenPaused
          ? 'paused'
          : pendingSelectedCount > 0
            ? 'generate'
            : hasDrafts
              ? 'review'
              : 'generate';

  // Plain-language size of the next idea-finding step, for the consent line.
  const partsPerStep = preview?.tiered?.discoveryChunksPerStep ?? 0;
  const remainingParts = topActionMode === 'paused' && page
    ? Math.max(0, page.run.totalChunks - page.run.nextChunk)
    : (preview?.totalChunks ?? 0);
  const nextStepParts = partsPerStep > 0 && remainingParts > 0 ? Math.min(partsPerStep, remainingParts) : partsPerStep || remainingParts;
  const discoveryStepParts = nextStepParts > 0 ? `${nextStepParts} ${nextStepParts === 1 ? 'part' : 'parts'}` : 'part';

  return (
    <section className={view === 'workspace' ? '' : 'is-hidden'} data-view="workspace" aria-labelledby="workspace-title">
      <div className="view-header" style={{ marginBottom: 18 }}>
        <div>
          <h1 id="workspace-title" tabIndex={-1}>AI Workspace</h1>
          <p>Find a book’s key ideas, pick the ones worth learning, and review the practice made from them.</p>
        </div>
        {book && (
          <button type="button" className="btn btn-secondary" onClick={() => openBookReader(book.id)}>
            <BookOpenIcon size={16} aria-hidden="true" />
            <span>{book.lastUnitId ? 'Continue reading' : 'Read book'}</span>
          </button>
        )}
      </div>

      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}

      {readyBooks.length === 0 ? (
        <div className="panel-card empty-state">
          <h2>No books ready to analyze yet.</h2>
          <p>Import a text-based PDF or EPUB in Library first, then return here to discover key ideas.</p>
          <button type="button" className="btn" onClick={() => navigate('library')}>Open Library</button>
        </div>
      ) : book && (
        <div className="workspace-grid">
          {/* Slim Book & Provider strip */}
          <div className="ai-slim-bar">
            <label className="field-label ai-slim-field" htmlFor="ai-book-select">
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
              <label className="field-label ai-slim-field" htmlFor="ai-provider-select">
                AI provider
                <select
                  id="ai-provider-select"
                  className="field-select"
                  value={activeProvider.id}
                  disabled={busy || running || recommending}
                  onChange={event => {
                    setProviderId(event.target.value as AiProviderId);
                    setStage1Consent(false);
                    setReanalyseOpen(false);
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
              <label className="field-label ai-slim-field" htmlFor="ai-single-preset-select">
                Model preset
                <select
                  id="ai-single-preset-select"
                  className="field-select"
                  value={activePreset.id}
                  disabled={busy || running || recommending}
                  onChange={event => {
                    setPresetId(event.target.value as AiPresetId);
                    setStage1Consent(false);
                    setReanalyseOpen(false);
                  }}
                >
                  {activeProvider.presets.map(item => (
                    <option key={item.id} value={item.id}>{item.label} ({item.model})</option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              className="btn-ghost ai-details-toggle"
              aria-expanded={showDetails}
              onClick={() => setShowDetails(v => !v)}
            >
              <SlidersHorizontalIcon size={15} aria-hidden="true" />
              <span>Details &amp; history</span>
            </button>
          </div>

          {showDetails && (
            <div className="panel-card ai-details-panel">
              <div className="ai-controls-grid" style={{ margin: 0 }}>
                {runs.length > 0 && (
                  <label className="field-label" htmlFor="ai-history-select">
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
                        setReanalyseOpen(false);
                        setStage2Consent(false);
                        setManualTab(null);
                        loadPage(event.target.value).catch(err => setError(errorMessage(err)));
                      }}
                    >
                      {runs.map(run => (
                        <option key={run.id} value={run.id}>
                          {new Date(run.createdAt).toLocaleString()} · {run.mode === 'tiered' ? 'Ideas, then practice' : 'Practice directly'} · {runStatusLabels[run.status] ?? run.status}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {preview?.tiered && showTieredControls && (
                <p className="field-hint" style={{ margin: 0 }}>
                  This book splits into {preview.totalChunks} parts. Finding ideas takes about {preview.tiered.discoveryCallsTotal} quick requests to {fastLabel}, up to {preview.tiered.discoveryChunksPerStep} parts per step. Making practice sends up to {ideasPerStep} ideas per step, {ideasPerCall} per request.
                </p>
              )}
              {page && page.run.skipped > 0 && (
                <p className="field-hint" style={{ margin: 0 }}>
                  {page.run.skipped} {page.run.skipped === 1 ? 'item was' : 'items were'} skipped because the quote was not an exact match in the book text.
                </p>
              )}
              {activeProvider && (
                <p className="field-hint" style={{ margin: 0 }}>
                  Book text for {activeProvider.id === 'n8n' ? 'your n8n workflow' : activeProvider.label} is sent to <code>{activeProvider.destination}</code>.
                </p>
              )}
              <p className="field-hint" style={{ margin: 0 }}>
                Every quote is checked word for word against your local copy of the book before it appears here, and nothing enters Study until you accept it. Time-sensitive facts are not checked against the web.
              </p>
              {showTieredControls && hasDiscoveries && !running && (
                <div>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ padding: 0 }}
                    onClick={() => { setShowRescan(true); setShowDetails(false); }}
                  >
                    Find ideas again from the start…
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ONE Plain-English Next Action Card */}
          <div className="panel-card ai-next-card">
            {!config && !error && <p className="field-hint" style={{ margin: 0 }}>Loading AI provider settings…</p>}

            {config && !config.configured && (
              <div className="calm-note">
                <p><strong>AI provider not connected yet.</strong> {config.message}</p>
              </div>
            )}

            {page?.run.error && (
              <div className="error-banner" role="alert" style={{ marginBottom: 4 }}>
                <span>{page.run.error}</span>
              </div>
            )}

            {config?.configured && topActionMode === 'running' && page && (
              <div className="ai-next-stack" role="status">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="ai-next-title">
                      {page.run.stage === 'generating' ? 'Making practice drafts…' : 'Finding key ideas in this book…'}
                    </h2>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      {page.run.stage === 'generating'
                        ? `${page.run.generated} of ${page.run.targetCount || selectedDiscoveriesCount} drafts ready`
                        : `${page.run.nextChunk} of ${page.run.totalChunks} parts read · ${discoveries.length} ideas found so far`}
                    </p>
                  </div>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => runAction('pause')}>
                    <PauseIcon size={15} aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                </div>
                <progress
                  className="progress-native"
                  max={page.run.stage === 'generating' ? (page.run.targetCount || 1) : (page.run.totalChunks || 1)}
                  value={page.run.stage === 'generating' ? page.run.generated : page.run.nextChunk}
                  aria-label={page.run.stage === 'generating' ? 'Practice drafting progress' : 'Idea finding progress'}
                />
              </div>
            )}

            {config?.configured && topActionMode === 'scan' && activeProvider && (
              <div className="ai-next-stack">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="ai-next-title">
                      {hasDiscoveries ? 'Find ideas again from the start' : 'Find the key ideas in this book'}
                    </h2>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      {fastLabel} reads the book in parts and ranks its most important passages. You then choose which ideas to turn into practice.
                    </p>
                  </div>
                  {showRescan && hasDiscoveries && (
                    <button type="button" className="btn-ghost" onClick={() => setShowRescan(false)}>Cancel</button>
                  )}
                </div>

                <label className="checkbox-row" htmlFor="ai-stage1-consent">
                  <input
                    id="ai-stage1-consent"
                    type="checkbox"
                    checked={stage1Consent}
                    onChange={event => setStage1Consent(event.target.checked)}
                    disabled={busy || running || recommending}
                  />
                  <span>
                    Send the next {discoveryStepParts} of the book’s text and its title and author to {fastLabel}. Provider charges may apply.
                  </span>
                </label>

                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={!stage1Consent || busy || running || recommending}
                    onClick={() => runAction('start')}
                  >
                    <PlayIcon size={15} weight="fill" aria-hidden="true" />
                    <span>{busy ? 'Working…' : 'Find key ideas'}</span>
                  </button>
                </div>
              </div>
            )}

            {config?.configured && topActionMode === 'paused' && page && activeProvider && (
              <div className="ai-next-stack">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="ai-next-title">
                      Paused · {page.run.nextChunk} of {page.run.totalChunks} parts read
                    </h2>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      {discoveries.length} ideas found so far. Finish the book for a full ranking, or make practice from what you have.
                    </p>
                  </div>
                  {pendingSelectedCount > 0 && (
                    <button type="button" className="btn-ghost" onClick={() => setShowGenerateWhenPaused(true)}>
                      Make practice now ({pendingSelectedCount}) →
                    </button>
                  )}
                </div>

                <progress className="progress-native" max={page.run.totalChunks || 1} value={page.run.nextChunk} aria-label="Idea finding progress" />

                <label className="checkbox-row" htmlFor="ai-stage1-consent">
                  <input
                    id="ai-stage1-consent"
                    type="checkbox"
                    checked={stage1Consent}
                    onChange={event => setStage1Consent(event.target.checked)}
                    disabled={busy || running || recommending}
                  />
                  <span>
                    Send the next {discoveryStepParts} of the book’s text and its title and author to {fastLabel}. Provider charges may apply.
                  </span>
                </label>

                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={!stage1Consent || busy || recommending}
                    onClick={() => runAction('continue')}
                  >
                    <PlayIcon size={15} weight="fill" aria-hidden="true" />
                    <span>{busy ? 'Working…' : 'Continue finding ideas'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost run-start-over"
                    disabled={!stage1Consent || busy || recommending}
                    onClick={() => runAction('start')}
                  >
                    Start over from the beginning
                  </button>
                </div>
              </div>
            )}

            {config?.configured && topActionMode === 'generate' && activeProvider && (
              <div className="ai-next-stack">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="ai-next-title">
                      {pendingSelectedCount > 0
                        ? `Make practice from ${pendingSelectedCount} selected ${pendingSelectedCount === 1 ? 'idea' : 'ideas'}`
                        : 'Select ideas below to make practice from them'}
                    </h2>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      {selectedDiscoveriesCount} of {discoveries.length} ideas selected · {generatedDiscoveriesCount} {generatedDiscoveriesCount === 1 ? 'draft' : 'drafts'} made · each becomes a recall card and an applied scenario
                    </p>
                  </div>
                  {canContinueStage1 && (
                    <button type="button" className="btn-ghost" onClick={() => setShowGenerateWhenPaused(false)}>
                      ← Back to finding ideas
                    </button>
                  )}
                </div>

                <div className="ai-generate-row">
                  {activeProvider.presets.length > 0 && activePreset && (
                    <label className="field-label ai-slim-field" htmlFor="ai-stage2-preset-select">
                      Model for writing practice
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

                  {activeProvider.classifierModel && !confirmRecommend && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ alignSelf: 'flex-end', marginBottom: 4 }}
                      disabled={busy || running || recommending}
                      onClick={() => setConfirmRecommend(true)}
                    >
                      <SparkleIcon size={15} aria-hidden="true" />
                      <span>Suggest a model for this book…</span>
                    </button>
                  )}
                </div>

                {activeProvider.classifierModel && confirmRecommend && (
                  <div className="calm-note">
                    <p>
                      Send up to 3 short excerpts (at most 4,500 characters in total) from <strong>{book.title}</strong> to {activeProvider.label} ({activeProvider.classifierModel}) to suggest a model for writing practice. Provider charges may apply.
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
                  </div>
                )}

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
                      Send {nextStage2Ideas} selected {nextStage2Ideas === 1 ? 'idea' : 'ideas'} and the surrounding book text to {activeLabel}, about {nextStage2Calls} {nextStage2Calls === 1 ? 'request' : 'requests'}. Provider charges may apply.
                    </span>
                  </label>
                )}

                <div className="actions" id="ai-make-practice">
                  <button
                    type="button"
                    className="btn"
                    disabled={pendingSelectedCount === 0 || !stage2Consent || busy || running || recommending}
                    onClick={() => runAction('generate')}
                  >
                    <SparkleIcon size={15} weight="fill" aria-hidden="true" />
                    <span>
                      {busy ? 'Working…' : `Make practice drafts (${pendingSelectedCount})`}
                    </span>
                  </button>
                  {hasDrafts && (
                    <button type="button" className="btn btn-secondary" onClick={() => setManualTab('drafts')}>
                      View drafts ({drafts.length})
                    </button>
                  )}
                </div>
              </div>
            )}

            {config?.configured && topActionMode === 'review' && (
              <div className="ai-next-stack">
                <div className="actions" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <h2 className="ai-next-title">
                      {pendingDraftsCount > 0
                        ? `${pendingDraftsCount} ${pendingDraftsCount === 1 ? 'draft' : 'drafts'} ready to review`
                        : `All drafts reviewed · ${acceptedDraftsCount} accepted into Study`}
                    </h2>
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      Open a draft to check it against its quote, adjust the wording, and accept it into Practice and Review.
                    </p>
                  </div>
                  <div className="actions">
                    {pendingDraftsCount > 0 && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setManualTab('drafts');
                          const firstPending = drafts.find(item => item.status === 'draft');
                          if (firstPending) setActiveDraftId(firstPending.id);
                        }}
                      >
                        <span>Review next draft</span>
                        <ArrowRightIcon size={15} aria-hidden="true" />
                      </button>
                    )}
                    {acceptedDraftsCount > 0 && (
                      <button type="button" className="btn btn-secondary" onClick={() => openBookInStudy(book.id, 'practice')}>
                        Open in Study <ArrowRightIcon size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {config?.configured && topActionMode === 'single' && activeProvider && (
              <div className="ai-next-stack">
                <div>
                  <h2 className="ai-next-title">
                    {page?.run.status === 'completed'
                      ? pendingDraftsCount > 0
                        ? `${pendingDraftsCount} ${pendingDraftsCount === 1 ? 'draft' : 'drafts'} ready to review`
                        : 'Analysis complete'
                      : page?.run.status === 'running'
                        ? 'Analysing book…'
                        : 'Analyze this book'}
                  </h2>
                  {preview && (
                    <p className="field-hint" style={{ margin: '4px 0 0' }}>
                      {page
                        ? page.run.nextChunk >= page.run.totalChunks
                          ? 'Whole book read'
                          : `${page.run.nextChunk} of ${page.run.totalChunks} parts read`
                        : `${preview.totalChunks} parts · about ${preview.totalCalls} requests`}
                    </p>
                  )}
                </div>

                {page && (
                  <progress className="progress-native" max={page.run.totalChunks || 1} value={page.run.nextChunk} aria-label="Book analysis progress" />
                )}

                {(() => {
                  const consent = (
                    <label className="checkbox-row" htmlFor="ai-stage1-consent">
                      <input
                        id="ai-stage1-consent"
                        type="checkbox"
                        checked={stage1Consent}
                        onChange={event => setStage1Consent(event.target.checked)}
                        disabled={busy || running || recommending}
                      />
                      <span>
                        {activeProvider.id === 'n8n'
                          ? `Send ${singleSendScope} with its title and author to your n8n workflow, which passes it to ${activeLabel}. Provider charges may apply.`
                          : `Send ${singleSendScope} with its title and author to ${activeLabel}. Provider charges may apply.`}
                      </span>
                    </label>
                  );
                  const consentReason = !stage1Consent && !busy && !running && (
                    <p id="ai-stage1-reason" className="field-hint" style={{ margin: 0 }}>Tick the box above to confirm what is sent.</p>
                  );
                  const startButton = (
                    <button
                      type="button"
                      className={canContinueSingle ? 'btn-ghost run-start-over' : gateRerun ? 'btn btn-secondary' : 'btn'}
                      disabled={!stage1Consent || busy || running || recommending}
                      aria-describedby={!stage1Consent ? 'ai-stage1-reason' : undefined}
                      onClick={() => runAction('start')}
                    >
                      {!canContinueSingle && <PlayIcon size={15} weight="fill" aria-hidden="true" />}
                      <span>{busy && !canContinueSingle ? 'Working…' : canContinueSingle ? 'Start over from the beginning' : 'Start new book analysis'}</span>
                    </button>
                  );

                  if (gateRerun) {
                    return (
                      <>
                        <div className="actions">
                          {pendingDraftsCount > 0 ? (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                const firstPending = drafts.find(item => item.status === 'draft');
                                if (firstPending) setActiveDraftId(firstPending.id);
                              }}
                            >
                              <span>Review next draft</span>
                              <ArrowRightIcon size={15} aria-hidden="true" />
                            </button>
                          ) : acceptedDraftsCount > 0 ? (
                            <button type="button" className="btn" onClick={() => openBookInStudy(book.id, 'practice')}>
                              <span>Study this book</span>
                              <ArrowRightIcon size={15} aria-hidden="true" />
                            </button>
                          ) : (
                            <button type="button" className="btn" onClick={() => openBookReader(book.id)}>
                              <span>Read book</span>
                              <ArrowRightIcon size={15} aria-hidden="true" />
                            </button>
                          )}
                          {/* Stays mounted so focus is kept, and toggles both ways. */}
                          <button
                            type="button"
                            className="btn-ghost run-start-over"
                            aria-expanded={reanalyseOpen}
                            aria-controls="ai-reanalyse-panel"
                            onClick={() => setReanalyseOpen(value => !value)}
                          >
                            {reanalyseOpen ? 'Cancel analysing again' : 'Analyse again…'}
                          </button>
                        </div>
                        {reanalyseOpen && (
                          <div id="ai-reanalyse-panel" className="ai-reanalyse-panel">
                            {consent}
                            <div className="actions">{startButton}</div>
                            {consentReason}
                          </div>
                        )}
                      </>
                    );
                  }

                  return (
                    <>
                      {consent}
                      <div className="actions">
                        {canContinueSingle && (
                          <button
                            type="button"
                            className="btn"
                            disabled={!stage1Consent || busy || recommending}
                            aria-describedby={!stage1Consent ? 'ai-stage1-reason' : undefined}
                            onClick={() => runAction('continue')}
                          >
                            <PlayIcon size={15} weight="fill" aria-hidden="true" />
                            <span>{busy ? 'Working…' : 'Continue analysis'}</span>
                          </button>
                        )}
                        {!running && startButton}
                        {running && (
                          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => runAction('pause')}>
                            <PauseIcon size={15} aria-hidden="true" />
                            <span>Pause analysis</span>
                          </button>
                        )}
                      </div>
                      {consentReason}
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Two simple views: Ideas grid vs Drafts grid */}
          {page && (hasDiscoveries || hasDrafts) && (
            <div className="ai-collection-shell">
              {viewingTieredRun && (
                <div className="ai-view-bar">
                  <div
                    className="segmented-bar"
                    role="tablist"
                    aria-label="Workspace items"
                    onKeyDown={event => handleTabListKeyDown(event, workspaceTabs, activeTab, setManualTab)}
                  >
                    <button
                      type="button"
                      role="tab"
                      id="ai-tab-ideas"
                      aria-controls="ai-panel-ideas"
                      tabIndex={activeTab === 'ideas' ? 0 : -1}
                      className={`segmented-tab${activeTab === 'ideas' ? ' active' : ''}`}
                      aria-selected={activeTab === 'ideas'}
                      onClick={() => setManualTab('ideas')}
                    >
                      Ideas ({discoveries.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="ai-tab-drafts"
                      aria-controls="ai-panel-drafts"
                      tabIndex={activeTab === 'drafts' ? 0 : -1}
                      className={`segmented-tab${activeTab === 'drafts' ? ' active' : ''}`}
                      aria-selected={activeTab === 'drafts'}
                      onClick={() => setManualTab('drafts')}
                    >
                      Drafts ({drafts.length})
                    </button>
                  </div>
                </div>
              )}

              {/* IDEAS CARD GRID */}
              {viewingTieredRun && activeTab === 'ideas' && (
                <section id="ai-panel-ideas" role="tabpanel" aria-labelledby="ai-tab-ideas" style={{ display: 'grid', gap: 14 }}>
                  <div className="ai-filter-row">
                    <h2 className="ai-grid-heading">Discovered ideas</h2>
                    <div className="actions" style={{ gap: 12 }}>
                      <label className="field-label ai-slim-field ai-filter-select" htmlFor="ai-idea-filter">
                        Show
                        <select id="ai-idea-filter" className="field-select" value={ideaFilter} onChange={event => setIdeaFilter(event.target.value as IdeaFilter)}>
                          <option value="all">All ideas ({discoveries.length})</option>
                          <option value="essential">Essential ({essentialCount})</option>
                          <option value="useful">Useful ({usefulCount})</option>
                          {optionalCount > 0 && <option value="optional">Optional ({optionalCount})</option>}
                          <option value="selected">Selected ({selectedDiscoveriesCount})</option>
                        </select>
                      </label>
                      <label className="field-label ai-slim-field ai-filter-select" htmlFor="ai-idea-order">
                        Order
                        <select id="ai-idea-order" className="field-select" value={ideaGrouping} onChange={event => setIdeaGrouping(event.target.value as IdeaGrouping)}>
                          <option value="priority">By priority</option>
                          <option value="chapter">By chapter</option>
                        </select>
                      </label>
                      <label className="field-label ai-slim-field ai-filter-select" htmlFor="ai-idea-select">
                        Select
                        <select
                          id="ai-idea-select"
                          className="field-select"
                          value=""
                          disabled={busy || running || updatingSelection}
                          onChange={event => {
                            const preset = event.target.value as 'essential' | 'recommended' | 'all' | 'none' | '';
                            if (preset) void updateDiscoverySelection({ action: 'preset', preset });
                          }}
                        >
                          <option value="" disabled>Choose…</option>
                          <option value="essential">Essential only</option>
                          <option value="recommended">Essential and useful</option>
                          <option value="all">All ideas</option>
                          <option value="none">None</option>
                        </select>
                      </label>
                    </div>
                  </div>
                  <PriorityGlossary />

                  {filteredDiscoveries.length === 0 ? (
                    <div className="panel-card empty-state">
                      <p>No ideas match this filter.</p>
                      <button type="button" className="btn btn-secondary" onClick={() => setIdeaFilter('all')}>
                        Show all ({discoveries.length})
                      </button>
                    </div>
                  ) : (
                    groupedDiscoveries.map(group => (
                      <div key={group.heading ?? 'all'} style={{ display: 'grid', gap: 10 }}>
                        {group.heading && <h3 className="ai-group-heading">{group.heading}</h3>}
                        <div className="ai-card-grid">
                          {group.items.map(item => {
                            const isGenerated = item.status === 'generated';
                            return (
                              <article
                                key={item.id}
                                className={`ai-grid-card${item.selected ? ' is-selected' : ''}${activeIdeaId === item.id ? ' is-active' : ''}`}
                              >
                                <div className="ai-grid-card-top">
                                  <div className="actions" style={{ gap: 6 }}>
                                    <span className={`guide-badge badge-${item.priority}`}>{priorityLabels[item.priority]}</span>
                                    {isGenerated && (
                                      <span className="pill-tag">
                                        {item.suggestion?.status === 'accepted' ? 'Accepted' : 'Draft ready'}
                                      </span>
                                    )}
                                  </div>
                                  <input
                                    type="checkbox"
                                    className="ai-grid-check"
                                    aria-label={`Select “${item.title}” for practice`}
                                    checked={item.selected}
                                    disabled={busy || running || updatingSelection || isGenerated}
                                    onChange={event => updateDiscoverySelection({
                                      action: 'toggle',
                                      discoveryId: item.id,
                                      selected: event.target.checked,
                                    })}
                                  />
                                </div>

                                <button
                                  type="button"
                                  className="ai-grid-card-trigger"
                                  onClick={() => setActiveIdeaId(item.id)}
                                >
                                  <h3 className="ai-grid-card-title">{item.title}</h3>
                                  <span className="ai-grid-card-meta">{item.unit.location}</span>
                                  <p className="ai-grid-card-excerpt">{item.reason}</p>
                                </button>
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}

                  {pendingSelectedCount > 0 && topActionMode === 'generate' && (
                    <div className="ai-selection-footer" role="region" aria-label="Selection">
                      <span>
                        <strong>{selectedDiscoveriesCount}</strong> of {discoveries.length} selected
                        {pendingSelectedCount !== selectedDiscoveriesCount ? ` · ${pendingSelectedCount} without practice yet` : ''}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          const target = document.getElementById('ai-stage2-consent') ?? document.getElementById('ai-make-practice');
                          target?.scrollIntoView({ block: 'center' });
                          target?.focus();
                        }}
                      >
                        Make practice <ArrowRightIcon size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* DRAFTS CARD GRID */}
              {(!viewingTieredRun || activeTab === 'drafts') && (
                <section
                  id="ai-panel-drafts"
                  role={viewingTieredRun ? 'tabpanel' : undefined}
                  aria-labelledby={viewingTieredRun ? 'ai-tab-drafts' : undefined}
                  aria-label={viewingTieredRun ? undefined : 'Drafts'}
                  style={{ display: 'grid', gap: 14 }}
                >
                  <div className="ai-filter-row">
                    <h2 className="ai-grid-heading">Drafts</h2>
                    {drafts.length > 1 && (
                      <div className="study-scope-chips" role="group" aria-label="Filter drafts" style={{ flex: '0 1 auto' }}>
                        {(
                          [
                            { id: 'all', label: `All (${drafts.length})` },
                            { id: 'draft', label: `Needs review (${pendingDraftsCount})` },
                            { id: 'accepted', label: `Accepted (${acceptedDraftsCount})` },
                            ...(rejectedDraftsCount > 0 ? [{ id: 'rejected' as const, label: `Discarded (${rejectedDraftsCount})` }] : []),
                          ] as { id: DraftFilter; label: string }[]
                        ).map(pill => (
                          <button
                            key={pill.id}
                            type="button"
                            className={`scope-chip${draftFilter === pill.id ? ' active' : ''}`}
                            aria-pressed={draftFilter === pill.id}
                            onClick={() => setDraftFilter(pill.id)}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {filteredDrafts.length === 0 ? (
                    <div className="panel-card empty-state">
                      <h3>{drafts.length === 0 ? 'No practice drafts yet.' : 'No drafts match this filter.'}</h3>
                      <p>
                        {drafts.length === 0
                          ? 'Select ideas in the Ideas tab, then make practice from them above.'
                          : 'Switch filter to see your other drafts.'}
                      </p>
                      {drafts.length === 0 && hasDiscoveries && (
                        <button type="button" className="btn btn-secondary" onClick={() => setManualTab('ideas')}>
                          Browse ideas ({discoveries.length})
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="ai-card-grid">
                      {filteredDrafts.map(draft => {
                        const statusText = draft.status === 'accepted' ? 'Accepted' : draft.status === 'rejected' ? 'Discarded' : 'Needs review';
                        return (
                          <article
                            key={`${draft.id}:${draft.status}`}
                            className={`ai-grid-card draft-card${activeDraftId === draft.id ? ' is-active' : ''}`}
                          >
                            <div className="ai-grid-card-top">
                              <span className={`pill-tag${draft.status === 'accepted' ? ' accent' : ''}`}>{statusText}</span>
                              <span className="ai-grid-card-meta">{draft.unit.location}</span>
                            </div>
                            <button
                              type="button"
                              className="ai-grid-card-trigger"
                              onClick={() => setActiveDraftId(draft.id)}
                            >
                              <h3 className="ai-grid-card-title">{draft.title}</h3>
                              <p className="ai-grid-card-excerpt">{draft.question}</p>
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )}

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
                </section>
              )}
            </div>
          )}

          {page && !running && !hasDiscoveries && !hasDrafts && (
            <div className="panel-card empty-state">
              <h3>No usable ideas found in the parts read so far.</h3>
              <p>Continue finding ideas if parts remain, or start over from the beginning.</p>
            </div>
          )}
        </div>
      )}

      {(activeIdea || activeDraft) && (
        <div
          className="reader-backdrop"
          aria-hidden="true"
          onClick={() => {
            setActiveIdeaId(null);
            setActiveDraftId(null);
          }}
        />
      )}

      {book && activeIdea && (
        <IdeaDetailDrawer
          key={activeIdea.id}
          discovery={activeIdea}
          bookId={book.id}
          bookTitle={book.title}
          index={activeIdeaIndex}
          total={filteredDiscoveries.length}
          disabled={busy || running || updatingSelection}
          onPrev={activeIdeaIndex > 0 ? () => setActiveIdeaId(filteredDiscoveries[activeIdeaIndex - 1].id) : null}
          onNext={activeIdeaIndex < filteredDiscoveries.length - 1 ? () => setActiveIdeaId(filteredDiscoveries[activeIdeaIndex + 1].id) : null}
          onClose={() => setActiveIdeaId(null)}
          onToggle={selected => updateDiscoverySelection({ action: 'toggle', discoveryId: activeIdea.id, selected })}
          onOpenDraft={activeIdea.suggestion?.id ? () => {
            const targetDraftId = activeIdea.suggestion!.id;
            setActiveIdeaId(null);
            setManualTab('drafts');
            setDraftFilter('all');
            setActiveDraftId(targetDraftId);
          } : null}
          onReadInBook={() => {
            setActiveIdeaId(null);
            openBookReader(book.id, { unitId: activeIdea.unitId, quote: activeIdea.quote });
          }}
        />
      )}

      {book && activeDraft && (
        <DraftReviewDrawer
          key={`${activeDraft.id}:${activeDraft.status}`}
          draft={activeDraft}
          bookId={book.id}
          bookTitle={book.title}
          index={activeDraftIndex}
          total={filteredDrafts.length}
          onPrev={activeDraftIndex > 0 ? () => setActiveDraftId(filteredDrafts[activeDraftIndex - 1].id) : null}
          onNext={activeDraftIndex < filteredDrafts.length - 1 ? () => setActiveDraftId(filteredDrafts[activeDraftIndex + 1].id) : null}
          onClose={() => setActiveDraftId(null)}
          onDone={() => refreshBookAi(book.id)}
          onOpenStudy={() => {
            setActiveDraftId(null);
            openBookInStudy(book.id, 'practice');
          }}
          onReadInBook={() => {
            setActiveDraftId(null);
            openBookReader(book.id, { unitId: activeDraft.unitId, quote: activeDraft.quote });
          }}
        />
      )}
    </section>
  );
}
