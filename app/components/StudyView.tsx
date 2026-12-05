'use client';

import { BookBookmarkIcon, BookOpenIcon, CardsIcon, CheckCircleIcon, CheckIcon } from '@phosphor-icons/react';
import { clothClass } from './book-api';
import { StudyPractice } from './StudyPractice';
import { StudyReading } from './StudyReading';
import { StudyReview } from './StudyReview';
import { useStudy, type StudyTab } from './StudyProvider';
import { handleTabListKeyDown } from './tabs';

const studyTabIds = ['read', 'practice', 'review'] as const;

export function StudyView() {
  const {
    view,
    studyTab,
    setStudyTab,
    studyBooks,
    booksMode,
    selectedBookIds,
    includeStarter,
    selectAllBooks,
    toggleStudyBook,
    toggleStarter,
    openBookReader,
    dueCards,
    scopedDueCards,
    clothById,
  } = useStudy();

  const tabs: { id: StudyTab; label: string }[] = [
    { id: 'read', label: 'Reading & Notes' },
    { id: 'practice', label: 'Practice' },
    { id: 'review', label: `Review Queue (${scopedDueCards.length})` },
  ];

  const dueByBook = new Map<string, number>();
  let starterDue = 0;
  for (const card of dueCards) {
    if (card.kind === 'curated') {
      starterDue++;
    } else if (card.source?.bookId) {
      dueByBook.set(card.source.bookId, (dueByBook.get(card.source.bookId) ?? 0) + 1);
    }
  }

  return (
    <section className={view === 'study' ? '' : 'is-hidden'} data-view="study" aria-labelledby="study-title">
      <div className="study-shell">
        <div className="study-topbar">
          <h1 id="study-title" tabIndex={-1} className="study-heading">
            Study
          </h1>

          <div className="study-topbar-controls">
            <div
              className="segmented-bar"
              role="tablist"
              aria-label="Study mode"
              onKeyDown={event => handleTabListKeyDown(event, studyTabIds, studyTab, setStudyTab)}
            >
              {tabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={`study-tab-${tab.id}`}
                  aria-controls={`study-panel-${tab.id}`}
                  tabIndex={studyTab === tab.id ? 0 : -1}
                  className={`segmented-tab${studyTab === tab.id ? ' active' : ''}`}
                  aria-selected={studyTab === tab.id}
                  onClick={() => setStudyTab(tab.id)}
                >
                  {tab.id === 'read' && <BookBookmarkIcon size={16} aria-hidden="true" />}
                  {tab.id === 'practice' && <CheckCircleIcon size={16} aria-hidden="true" />}
                  {tab.id === 'review' && <CardsIcon size={16} aria-hidden="true" />}
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>

            {studyBooks.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => openBookReader()}
              >
                <BookOpenIcon size={16} aria-hidden="true" />
                <span>Read book</span>
              </button>
            )}
          </div>
        </div>

        {studyBooks.length > 0 && (
          <div className="study-scope-strip" role="region" aria-label="Study scope">
            <div className="study-scope-chips" role="group" aria-label="Choose books to study">
              <button
                type="button"
                className={`scope-chip${booksMode === 'all' ? ' active' : ''}`}
                aria-pressed={booksMode === 'all'}
                onClick={selectAllBooks}
              >
                {booksMode === 'all' && <CheckIcon size={13} weight="bold" aria-hidden="true" />}
                <span>All books ({studyBooks.length})</span>
              </button>

              {studyBooks.map(book => {
                const selected = booksMode === 'custom' && selectedBookIds.includes(book.id);
                const bookDue = dueByBook.get(book.id) ?? 0;
                return (
                  <button
                    key={book.id}
                    type="button"
                    className={`scope-chip${selected ? ' active' : ''}`}
                    aria-pressed={selected}
                    title={book.author ? `${book.title} — ${book.author}` : book.title}
                    onClick={() => toggleStudyBook(book.id)}
                  >
                    <span className={`scope-dot ${clothClass(book.id, clothById)}`} aria-hidden="true" />
                    <span className="scope-chip-title">{book.title}</span>
                    {bookDue > 0 && (
                      <span className="scope-chip-count" aria-label={`${bookDue} due`}>
                        {bookDue}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="study-scope-starter">
              <button
                type="button"
                className={`scope-chip scope-chip-subtle${includeStarter ? ' active' : ''}`}
                aria-pressed={includeStarter}
                onClick={toggleStarter}
              >
                {includeStarter && <CheckIcon size={13} weight="bold" aria-hidden="true" />}
                <span>Starter: Database indexing</span>
                {starterDue > 0 && includeStarter && (
                  <span className="scope-chip-count" aria-label={`${starterDue} due`}>
                    {starterDue}
                  </span>
                )}
              </button>
            </div>
          </div>
        )}

        <div id="study-panel-read" className={studyTab === 'read' ? '' : 'is-hidden'} role="tabpanel" aria-labelledby="study-tab-read">
          <StudyReading />
        </div>
        <div id="study-panel-practice" className={studyTab === 'practice' ? '' : 'is-hidden'} role="tabpanel" aria-labelledby="study-tab-practice">
          <StudyPractice />
        </div>
        <div id="study-panel-review" className={studyTab === 'review' ? '' : 'is-hidden'} role="tabpanel" aria-labelledby="study-tab-review">
          <StudyReview />
        </div>
      </div>
    </section>
  );
}
