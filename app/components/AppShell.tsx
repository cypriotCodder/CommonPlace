'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { BookOpenIcon, BookOpenTextIcon, BooksIcon, SparkleIcon, ArrowRightIcon } from '@phosphor-icons/react';
import { AppearanceControl } from './AppearanceControl';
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
  const { view, studyTab, navigation, navigate, dueCards, completedCount } = useStudy();
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = `Commonplace | ${viewLabels[view]}`;
    if (navigation > 0) {
      contentRef.current?.querySelector<HTMLElement>(`[data-view="${view}"] h1`)?.focus();
      window.scrollTo(0, 0);
    }
  }, [view, navigation]);

  const tabLabel = studyTab === 'read' ? 'Reading & Notes' : studyTab === 'practice' ? 'Practice' : 'Review Queue';

  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label="Workspace">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true">
            <BookOpenTextIcon size={18} weight="bold" />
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
              {item.id === 'study' && <span className="nav-badge" aria-label={`${dueCards.length} due`}>{dueCards.length}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-section">
          <p className="sidebar-label">On your desk</p>
          <div className="desk-card">
            <div className="desk-card-head">
              <strong>Database indexing</strong>
              <span>{completedCount} / 5</span>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Indexing activities completed"
              aria-valuemin={0}
              aria-valuemax={5}
              aria-valuenow={completedCount}
            >
              <div className="progress-fill" style={{ width: `${(completedCount / 5) * 100}%` }} />
            </div>
            <button type="button" className="desk-quick-link" onClick={() => navigate('study', 'read')}>
              Continue reading <ArrowRightIcon size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="desk-card">
            <div className="desk-card-head">
              <strong>Review queue</strong>
              <span>{dueCards.length} {dueCards.length === 1 ? 'card' : 'cards'} due</span>
            </div>
            <button type="button" className="desk-quick-link" onClick={() => navigate('study', 'review')}>
              Open review queue <ArrowRightIcon size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="sidebar-foot">
          Local &amp; private · Stored in SQLite
        </div>
      </aside>

      <main className="app-main" id="main-content" tabIndex={-1}>
        <header className="app-topbar">
          <div className="topbar-title">
            <span>{viewLabels[view]}</span>
            {view === 'study' && <span className="topbar-subtitle">· {tabLabel}</span>}
          </div>
          <AppearanceControl />
        </header>
        <div className="app-content" ref={contentRef}>
          {children}
        </div>
      </main>
    </div>
  );
}
