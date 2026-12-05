'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { BookOpenIcon, BooksIcon, MagnifyingGlassIcon, SparkleIcon, ArrowRightIcon } from '@phosphor-icons/react';
import { AppearanceControl } from './AppearanceControl';
import { HelpControl } from './HowItWorks';
import { BookReaderView } from './BookReaderView';
import { QuickSwitcher } from './QuickSwitcher';
import { clothClass } from './book-api';
import { useStudy, viewLabels, type AppView } from './StudyProvider';

const destinations: { id: AppView; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'workspace', label: 'AI Workspace' },
  { id: 'study', label: 'Study' },
];

function NavIcon({ id }: { id: AppView }) {
  if (id === 'library') return <BooksIcon size={18} weight="regular" aria-hidden="true" />;
  if (id === 'workspace') return <SparkleIcon size={18} weight="regular" aria-hidden="true" />;
  return <BookOpenIcon size={18} weight="regular" aria-hidden="true" />;
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    view,
    studyTab,
    navigation,
    navigate,
    studyBooks,
    booksMode,
    selectedBookIds,
    includeStarter,
    openBookInStudy,
    readerBookId,
    dueCards,
    completedCount,
    clothById,
  } = useStudy();
  const contentRef = useRef<HTMLDivElement>(null);
  // The badge counts what Study can show: starter-lesson cards only while the starter is included.
  const visibleDueCount = dueCards.filter(card => card.kind !== 'curated' || includeStarter).length;

  useEffect(() => {
    if (readerBookId) return;
    document.title = `Commonplace | ${viewLabels[view]}`;
    if (navigation > 0) {
      contentRef.current?.querySelector<HTMLElement>(`[data-view="${view}"] h1`)?.focus();
      window.scrollTo(0, 0);
    }
  }, [view, navigation, readerBookId]);

  if (readerBookId) {
    return (
      <>
        <BookReaderView />
        <QuickSwitcher />
      </>
    );
  }

  const tabLabel = studyTab === 'read' ? 'Reading & Notes' : studyTab === 'practice' ? 'Practice' : 'Review Queue';

  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label="Workspace">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.png" alt="" width={30} height={30} className="app-brand-icon" />
          </span>
          <span>Commonplace</span>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {destinations.map(item => (
            <button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => navigate(item.id)}
            >
              <NavIcon id={item.id} />
              <span>{item.label}</span>
              {item.id === 'study' && visibleDueCount > 0 && (
                <span className="nav-badge" title={`${visibleDueCount} review ${visibleDueCount === 1 ? 'card' : 'cards'} due`}>
                  <span className="sr-only">, </span>{visibleDueCount}<span className="sr-only"> due for review</span>
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-section">
          <p className="sidebar-label">On your desk</p>
          {studyBooks.length > 0 && (
            <div className="desk-card">
              <div className="desk-card-head">
                <strong>Study a book</strong>
                <span>{studyBooks.length} {studyBooks.length === 1 ? 'book' : 'books'}</span>
              </div>
              <div className="desk-book-list">
                {studyBooks.slice(0, 4).map(book => {
                  const focused = view === 'study' && booksMode === 'custom' && selectedBookIds.includes(book.id);
                  return (
                    <button
                      key={book.id}
                      type="button"
                      className={`desk-book-btn${focused ? ' active' : ''}`}
                      onClick={() => openBookInStudy(book.id, 'read')}
                    >
                      <span className={`scope-dot ${clothClass(book.id, clothById)}`} aria-hidden="true" />
                      <span className="desk-book-title">{book.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {includeStarter && (
            <div className="desk-card">
              <div className="desk-card-head">
                <strong>Starter lesson</strong>
                <span>{completedCount} / 5</span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Starter lesson activities completed"
                aria-valuemin={0}
                aria-valuemax={5}
                aria-valuenow={completedCount}
              >
                <div className="progress-fill" style={{ width: `${(completedCount / 5) * 100}%` }} />
              </div>
              <button type="button" className="desk-quick-link" onClick={() => navigate('study', 'read')}>
                Continue the lesson <ArrowRightIcon size={14} aria-hidden="true" />
              </button>
            </div>
          )}

        </div>

        <div className="sidebar-foot">
          Private · saved only on this computer
        </div>
      </aside>

      <main className="app-main" id="main-content" tabIndex={-1}>
        <header className="app-topbar">
          <div className="topbar-title">
            <span>{viewLabels[view]}</span>
            {view === 'study' && <span className="topbar-subtitle">· {tabLabel}</span>}
          </div>
          <div className="topbar-controls">
            <button
              type="button"
              className="topbar-jump-btn"
              aria-label="Jump to a book or section"
              title="Quick switcher (Cmd/Ctrl+K)"
              onClick={() => window.dispatchEvent(new Event('commonplace:open-quick-switcher'))}
            >
              <MagnifyingGlassIcon size={15} aria-hidden="true" />
              <span className="topbar-jump-label">Jump</span>
              <kbd className="kbd-hint topbar-jump-kbd" aria-hidden="true">⌘K</kbd>
            </button>
            <HelpControl />
            <AppearanceControl />
          </div>
        </header>
        <div className="app-content" ref={contentRef}>
          {children}
        </div>
      </main>
      <QuickSwitcher />
    </div>
  );
}
