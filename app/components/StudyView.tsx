'use client';

import { BookOpenIcon, CardsIcon, CheckCircleIcon } from '@phosphor-icons/react';
import { StudyPractice } from './StudyPractice';
import { StudyReading } from './StudyReading';
import { StudyReview } from './StudyReview';
import { useStudy, type StudyTab } from './StudyProvider';

export function StudyView() {
  const { view, studyTab, setStudyTab, dueCards } = useStudy();

  const tabs: { id: StudyTab; label: string }[] = [
    { id: 'read', label: 'Reading & Notes' },
    { id: 'practice', label: 'Practice' },
    { id: 'review', label: `Review Queue (${dueCards.length})` },
  ];

  return (
    <section className={view === 'study' ? '' : 'is-hidden'} data-view="study" aria-labelledby="study-title">
      <div className="study-shell">
        <div className="study-topbar">
          <div>
            <h1 id="study-title" tabIndex={-1} style={{ fontFamily: 'var(--font-serif)', fontSize: 'clamp(28px, 4vw, 36px)', fontWeight: 600, margin: '0 0 4px', letterSpacing: '-0.025em' }}>
              Study
            </h1>
            <p className="field-hint" style={{ margin: 0 }}>
              Read calmly, reason through applied tradeoffs, and bring ideas back from memory.
            </p>
          </div>

          <div className="segmented-bar" role="tablist" aria-label="Study mode">
            {tabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className={`segmented-tab${studyTab === tab.id ? ' active' : ''}`}
                aria-selected={studyTab === tab.id}
                onClick={() => setStudyTab(tab.id)}
              >
                {tab.id === 'read' && <BookOpenIcon size={16} aria-hidden="true" />}
                {tab.id === 'practice' && <CheckCircleIcon size={16} aria-hidden="true" />}
                {tab.id === 'review' && <CardsIcon size={16} aria-hidden="true" />}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={studyTab === 'read' ? '' : 'is-hidden'} role="tabpanel" aria-label="Reading and notes">
          <StudyReading />
        </div>
        <div className={studyTab === 'practice' ? '' : 'is-hidden'} role="tabpanel" aria-label="Practice">
          <StudyPractice />
        </div>
        <div className={studyTab === 'review' ? '' : 'is-hidden'} role="tabpanel" aria-label="Review queue">
          <StudyReview />
        </div>
      </div>
    </section>
  );
}
