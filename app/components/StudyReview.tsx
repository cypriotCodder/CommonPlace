'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, CheckIcon } from '@phosphor-icons/react';
import type { ReviewOutcome } from '../../lib/study-types';
import { useStudy } from './StudyProvider';
import { describeOtherDue } from './due-copy';

export function StudyReview() {
  const {
    data,
    view,
    studyTab,
    booksMode,
    matchesStudyScope,
    selectAllBooks,
    includeStarter,
    toggleStarter,
    readerBookId,
    openBookReader,
    navigate,
    dueCards,
    scopedDueCards,
    act,
  } = useStudy();
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastRating, setLastRating] = useState<{ cardId: string; previousDueAt: number | null; outcome: ReviewOutcome; question: string } | null>(null);

  const scopedAllCards = useMemo(
    () => data.cards.filter(card => matchesStudyScope(card.source?.bookId ?? null, card.kind)),
    [data.cards, matchesStudyScope],
  );

  const card = scopedDueCards.find(item => item.id === currentId) ?? scopedDueCards[0] ?? null;
  const revealed = !!card && revealedId === card.id;

  const revealRef = useRef<HTMLButtonElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<'again' | 'next' | null>(null);

  useLayoutEffect(() => {
    if (view === 'study' && studyTab === 'review') {
      if (focusTarget.current === 'again') againRef.current?.focus();
      if (focusTarget.current === 'next') (revealRef.current ?? returnRef.current)?.focus();
    }
    focusTarget.current = null;
  });

  const submitReview = useCallback(async (outcome: ReviewOutcome) => {
    if (!card || busy) return;
    setBusy(true);
    const previous = { cardId: card.id, previousDueAt: card.dueAt, outcome, question: card.q };
    if (await act({ type: 'review', cardId: card.id, outcome })) {
      setLastRating(previous);
      if (outcome === 'again' && scopedDueCards.length > 0) {
        const nextIndex = (scopedDueCards.findIndex(item => item.id === card.id) + 1) % scopedDueCards.length;
        setCurrentId(scopedDueCards[nextIndex].id);
      }
      setRevealedId(null);
      focusTarget.current = 'next';
    }
    setBusy(false);
  }, [act, busy, card, scopedDueCards]);

  const undoRating = useCallback(async () => {
    if (!lastRating || busy) return;
    setBusy(true);
    if (await act({ type: 'review-undo', cardId: lastRating.cardId, previousDueAt: lastRating.previousDueAt })) {
      setCurrentId(lastRating.cardId);
      setRevealedId(lastRating.cardId);
      setLastRating(null);
      focusTarget.current = 'again';
    }
    setBusy(false);
  }, [act, busy, lastRating]);

  // Keyboard shortcuts while actively reviewing: Space to reveal, 1 for Review again, 2 for I feel confident
  useEffect(() => {
    if (view !== 'study' || studyTab !== 'review' || readerBookId || (!card && !lastRating)) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && lastRating) {
        event.preventDefault();
        void undoRating();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || !card) return;

      if ((event.key === ' ' || event.code === 'Space') && !revealed) {
        if (target && (target.closest('button, a, summary'))) return;
        event.preventDefault();
        setCurrentId(card!.id);
        setRevealedId(card!.id);
        focusTarget.current = 'again';
        return;
      }

      if (revealed && !busy) {
        if (event.key === '1') {
          event.preventDefault();
          void submitReview('again');
        } else if (event.key === '2') {
          event.preventDefault();
          void submitReview('confident');
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, card, lastRating, readerBookId, revealed, studyTab, submitReview, undoRating, view]);

  const otherDueCount = dueCards.length - scopedDueCards.length;
  const hiddenStarterDue = includeStarter ? 0 : dueCards.filter(item => item.kind === 'curated').length;
  const dueIndex = card ? scopedDueCards.findIndex(item => item.id === card.id) : -1;

  const undoLine = lastRating && (
    <div className="reader-inline-status" role="status" style={{ marginBottom: 14 }}>
      <span>
        {lastRating.outcome === 'confident' ? 'Marked confident: ' : 'Sent to the back of the queue: '}
        “{lastRating.question.length > 70 ? `${lastRating.question.slice(0, 70)}…` : lastRating.question}”
      </span>
      <button type="button" className="btn-ghost undo-btn" disabled={busy} onClick={() => void undoRating()} aria-keyshortcuts="Meta+Z Control+Z">
        Undo
      </button>
    </div>
  );

  return (
    <div className="focus-column" id="review-content">
      {undoLine}
      {!card ? (
        <div className="flash-card empty-state">
          <span className="pill-tag accent">{otherDueCount > 0 ? 'Selection clear' : 'All caught up'}</span>
          <h2>{otherDueCount > 0 ? 'No due cards in this selection.' : 'Your review queue is clear.'}</h2>
          <p>
            {otherDueCount > 0
              ? hiddenStarterDue === otherDueCount
                ? `${otherDueCount} ${otherDueCount === 1 ? 'card is' : 'cards are'} due in the starter lesson, which is hidden right now.`
                : `You still have ${otherDueCount} due ${otherDueCount === 1 ? 'card' : 'cards'} in other books or the starter lesson.`
              : 'Cards you marked confident come back in one day; cards you sent back stay due today. Accept more ideas from your books in AI Workspace to grow the queue.'}
          </p>
          <div className="actions">
            {otherDueCount > hiddenStarterDue && booksMode === 'custom' && (
              <button type="button" className="btn" onClick={selectAllBooks}>
                Study all books
              </button>
            )}
            {hiddenStarterDue > 0 && (
              <button type="button" className={otherDueCount > hiddenStarterDue && booksMode === 'custom' ? 'btn btn-secondary' : 'btn'} onClick={toggleStarter}>
                Include the starter lesson ({hiddenStarterDue} due)
              </button>
            )}
            <button type="button" className="btn btn-secondary" ref={returnRef} onClick={() => navigate('study', 'read')}>
              Back to reading
            </button>
            <button type="button" className="btn-ghost" onClick={() => navigate('library')}>
              Open Library <ArrowRightIcon size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flash-card">
          <div>
            <div className="flash-meta">
              <span>
                Card {dueIndex + 1} of {scopedDueCards.length} due
                {scopedAllCards.length > scopedDueCards.length ? ` · ${scopedAllCards.length} in this selection` : ''}
              </span>
              <div className="actions" style={{ gap: 12 }}>
                {card.source?.bookId ? (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => openBookReader(card.source!.bookId!, {
                      unitId: card.source!.unitId,
                      quote: card.source!.quote,
                    })}
                  >
                    Read in book
                  </button>
                ) : !card.source ? (
                  <button type="button" className="btn-ghost" onClick={() => navigate('study', 'read')}>
                    Back to reading
                  </button>
                ) : null}
              </div>
            </div>

            {card.source ? (
              <div className="actions" style={{ marginTop: 12 }}>
                <span className="pill-tag accent">{card.source.title}</span>
                <span className="field-hint" style={{ margin: 0 }}>{card.source.topic}</span>
              </div>
            ) : (
              <div className="actions" style={{ marginTop: 12 }}>
                <span className="pill-tag">Starter lesson · Database indexing</span>
              </div>
            )}

            <h2 className="flash-question">{card.q}</h2>

            {revealed && (
              <div className="flash-answer">
                <span className="pill-tag" style={{ justifySelf: 'start' }}>Answer</span>
                <p style={{ margin: 0 }}>{card.a}</p>
                {card.source && (
                  <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                    <blockquote className="quote-block">{card.source.quote}</blockquote>
                    <p className="field-hint" style={{ margin: 0 }}>
                      {card.source.title} · {card.source.author || 'Author unavailable'} · {card.source.location}
                    </p>
                    <p className="field-hint" style={{ margin: 0 }}>{card.source.freshnessNote}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flash-footer">
            <span className="field-hint" style={{ margin: 0 }}>
              {scopedDueCards.length} {scopedDueCards.length === 1 ? 'card' : 'cards'} ready
              {otherDueCount > 0 ? ` · ${describeOtherDue(otherDueCount, hiddenStarterDue)}` : ''}
              {hiddenStarterDue > 0 && (
                <>
                  {' '}
                  <button type="button" className="btn-ghost undo-btn" onClick={toggleStarter}>Include it</button>
                </>
              )}
              {' '}· “Confident” brings a card back in one day. Confidence is self-reported, not mastery.
            </span>
            {revealed ? (
              <div className="actions">
                <button type="button" className="btn btn-secondary" id="again" ref={againRef} disabled={busy} onClick={() => void submitReview('again')}>
                  <span>Review again</span>
                  <kbd className="kbd-hint" aria-hidden="true">1</kbd>
                </button>
                <button type="button" className="btn" id="confident" disabled={busy} onClick={() => void submitReview('confident')}>
                  <CheckIcon size={16} aria-hidden="true" />
                  <span>I feel confident</span>
                  <kbd className="kbd-hint kbd-on-accent" aria-hidden="true">2</kbd>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn"
                id="reveal"
                ref={revealRef}
                onClick={() => {
                  setCurrentId(card.id);
                  setRevealedId(card.id);
                  focusTarget.current = 'again';
                }}
              >
                <span>Reveal answer</span>
                <kbd className="kbd-hint kbd-on-accent" aria-hidden="true">Space</kbd>
                <ArrowRightIcon size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
