'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BookBookmarkIcon, BookOpenIcon, CardsIcon, CaretDownIcon, CheckCircleIcon, CheckIcon } from '@phosphor-icons/react';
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
    activeBookId,
    dueCards,
    scopedDueCards,
    clothById,
  } = useStudy();

  const tabs: { id: StudyTab; label: string }[] = [
    { id: 'read', label: 'Reading & Notes' },
    { id: 'practice', label: 'Practice' },
    { id: 'review', label: `Review Queue (${scopedDueCards.length})` },
  ];

  // The book behind "Read book": the one last opened this session, else one already in progress,
  // else the first in scope — and named whenever the scope holds more than one book.
  const readCandidates = booksMode === 'custom'
    ? studyBooks.filter(book => selectedBookIds.includes(book.id))
    : studyBooks;
  const readTarget = readCandidates.find(book => book.id === activeBookId)
    ?? readCandidates.find(book => book.lastUnitId)
    ?? readCandidates[0]
    ?? null;

  const [scopeOpen, setScopeOpen] = useState(false);
  const scopeWrapRef = useRef<HTMLDivElement>(null);
  const scopeTriggerRef = useRef<HTMLButtonElement>(null);
  const scopePanelId = useId();

  useEffect(() => {
    if (!scopeOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setScopeOpen(false);
        scopeTriggerRef.current?.focus();
      }
    }
    function onPointerDown(event: MouseEvent) {
      if (scopeWrapRef.current && !scopeWrapRef.current.contains(event.target as Node)) setScopeOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [scopeOpen]);

  const selectedBooks = studyBooks.filter(book => selectedBookIds.includes(book.id));
  const scopeBooksLabel = booksMode === 'all'
    ? `All books (${studyBooks.length})`
    : selectedBooks.length === 1
      ? selectedBooks[0].title
      : selectedBooks.length > 1
        ? `${selectedBooks.length} books`
        : '';
  const scopeLabel = [scopeBooksLabel, includeStarter ? (scopeBooksLabel ? '+ starter' : 'Starter lesson') : '']
    .filter(Boolean)
    .join(' ') || 'Choose books';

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
              <div ref={scopeWrapRef} className="scope-menu">
                <button
                  ref={scopeTriggerRef}
                  type="button"
                  className="btn btn-secondary scope-trigger"
                  aria-expanded={scopeOpen}
                  aria-controls={scopePanelId}
                  onClick={() => setScopeOpen(value => !value)}
                >
                  <span className="visually-hidden">Studying: </span>
                  <span className="scope-trigger-label">{scopeLabel}</span>
                  <CaretDownIcon size={14} aria-hidden="true" />
                </button>
                {scopeOpen && (
                  <div id={scopePanelId} className="aa-popover scope-popover" role="region" aria-label="Study scope">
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

                    <div className="scope-popover-starter">
                      <button
                        type="button"
                        className={`scope-chip scope-chip-subtle${includeStarter ? ' active' : ''}`}
                        aria-pressed={includeStarter}
                        onClick={toggleStarter}
                      >
                        {includeStarter && <CheckIcon size={13} weight="bold" aria-hidden="true" />}
                        <span>Starter: Database indexing</span>
                        {starterDue > 0 && (
                          <span className="scope-chip-count" aria-label={`${starterDue} due`}>
                            {starterDue}
                          </span>
                        )}
                      </button>
                      <p className="field-hint" style={{ margin: 0 }}>A short built-in lesson for trying Practice and Review.</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {readTarget && (
              <button
                type="button"
                className="btn"
                onClick={() => openBookReader(readTarget.id)}
              >
                <BookOpenIcon size={16} aria-hidden="true" />
                <span className="btn-label-truncate">
                  {readTarget.lastUnitId ? 'Continue reading' : 'Read book'}
                  {readCandidates.length > 1 ? `: ${readTarget.title}` : ''}
                </span>
              </button>
            )}
          </div>
        </div>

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
