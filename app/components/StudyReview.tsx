'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRightIcon, CheckIcon } from '@phosphor-icons/react';
import type { ReviewOutcome } from '../../lib/study-types';
import { useStudy } from './StudyProvider';

export function StudyReview() {
  const { data, view, studyTab, navigate, dueCards, act } = useStudy();
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const card = dueCards.find(item => item.id === currentId) ?? dueCards[0] ?? null;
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

  async function submitReview(outcome: ReviewOutcome) {
    if (!card || busy) return;
    setBusy(true);
    if (await act({ type: 'review', cardId: card.id, outcome })) {
      if (outcome === 'again') {
        const nextIndex = (dueCards.findIndex(item => item.id === card.id) + 1) % dueCards.length;
        setCurrentId(dueCards[nextIndex].id);
      }
      setRevealedId(null);
      focusTarget.current = 'next';
    }
    setBusy(false);
  }

  return (
    <div className="focus-column" id="review-content">
      {!card ? (
        <div className="flash-card empty-state">
          <span className="pill-tag accent">All caught up</span>
          <h2>Your review queue is clear.</h2>
          <p>Cards marked confident return after one day. Revisit Reading or add more material from your books anytime.</p>
          <div className="actions">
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
              <span>Card {data.cards.findIndex(item => item.id === card.id) + 1} of {data.cards.length}</span>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => navigate(card.source ? 'library' : 'study', card.source ? undefined : 'read')}
              >
                {card.source ? 'View in Library' : 'Back to reading'}
              </button>
            </div>

            {card.source && (
              <p className="field-hint" style={{ marginTop: 12 }}>
                From your books · {card.source.topic}
              </p>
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
              {dueCards.length} {dueCards.length === 1 ? 'card' : 'cards'} ready · Confidence is self-reported, not mastery.
            </span>
            {revealed ? (
              <div className="actions">
                <button type="button" className="btn btn-secondary" id="again" ref={againRef} disabled={busy} onClick={() => submitReview('again')}>
                  Review again
                </button>
                <button type="button" className="btn" id="confident" disabled={busy} onClick={() => submitReview('confident')}>
                  <CheckIcon size={16} aria-hidden="true" />
                  <span>I feel confident</span>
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
                <ArrowRightIcon size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
