'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LibraryBook } from '../../lib/book-types';
import type { StudyAction, StudySnapshot } from '../../lib/study-types';

export const viewLabels = { library: 'Library', workspace: 'AI Workspace', study: 'Study' } as const;
export type AppView = keyof typeof viewLabels;
export type StudyTab = 'read' | 'practice' | 'review';
export type StudyBooksMode = 'all' | 'custom';

interface StudyContextValue {
  data: StudySnapshot;
  view: AppView;
  studyTab: StudyTab;
  activeBookId: string | null;
  navigation: number;
  studyBooks: LibraryBook[];
  studyBooksLoaded: boolean;
  booksMode: StudyBooksMode;
  selectedBookIds: string[];
  includeStarter: boolean;
  selectAllBooks: () => void;
  toggleStudyBook: (bookId: string) => void;
  toggleStarter: () => void;
  matchesStudyScope: (bookId: string | null | undefined, kind?: 'book' | 'curated') => boolean;
  navigate: (view: AppView, tab?: StudyTab) => void;
  setStudyTab: (tab: StudyTab) => void;
  setActiveBookId: (id: string | null) => void;
  openBookInWorkspace: (id: string) => void;
  openBookInStudy: (id: string, tab?: StudyTab) => void;
  readerBookId: string | null;
  openBookReader: (bookId?: string) => void;
  closeBookReader: () => void;
  dueCards: StudySnapshot['cards'];
  scopedDueCards: StudySnapshot['cards'];
  confidentCount: number;
  completedCount: number;
  act: (action: StudyAction) => Promise<boolean>;
  saveNotes: (notes: string) => Promise<void>;
  saveBookNotes: (bookId: string, notes: string) => Promise<void>;
}

const StudyContext = createContext<StudyContextValue | null>(null);

async function requestStudy(action?: StudyAction): Promise<StudySnapshot> {
  const response = await fetch('/api/study', action ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
  } : { cache: 'no-store' });
  if (!response.ok) throw new Error('Study data could not be saved or loaded.');
  return response.json();
}

export function StudyProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<StudySnapshot | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<AppView>('study');
  const [studyTab, setStudyTabState] = useState<StudyTab>('read');
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [readerBookId, setReaderBookId] = useState<string | null>(null);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [studyBooksLoaded, setStudyBooksLoaded] = useState(false);
  const [booksMode, setBooksMode] = useState<StudyBooksMode>('all');
  const [rawSelectedBookIds, setRawSelectedBookIds] = useState<string[]>([]);
  const [starterOverride, setStarterOverride] = useState<boolean | null>(null);
  const [navigation, setNavigation] = useState(0);
  const [now, setNow] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // Reads triggered by accepted/deleted book material share the write queue so an
  // older snapshot cannot replace the result of a more recent study action.
  const enqueue = useCallback((action?: StudyAction) => {
    const result = queue.current.then(async () => {
      const snapshot = await requestStudy(action);
      setData(snapshot);
      setNow(Date.now());
    });
    queue.current = result.catch(() => {});
    return result;
  }, []);

  const loadBooks = useCallback(async () => {
    try {
      const response = await fetch('/api/books', { cache: 'no-store' });
      if (!response.ok) return;
      const list = (await response.json()) as LibraryBook[];
      setBooks(Array.isArray(list) ? list : []);
    } catch {
      // Keep study usable even if the library list temporarily fails to load.
    } finally {
      setStudyBooksLoaded(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        let snapshot = await requestStudy();
        const raw = snapshot.prototypeImported ? null : localStorage.getItem('commonplace-study-v1');
        if (cancelled) return;
        if (raw !== null) {
          const old: unknown = JSON.parse(raw);
          if (!old || typeof old !== 'object' || Array.isArray(old)) throw new Error('Invalid previous browser data.');
          snapshot = await requestStudy({ type: 'import', data: old });
        }
        if (!cancelled) { setData(snapshot); setNow(Date.now()); }
      } catch {
        if (!cancelled) setError('Could not load or import your study data. Your browser data has not been deleted. Check the server and reload this page.');
      }
    }
    void load();
    void loadBooks();
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    const refresh = () => { void enqueue().catch(() => setError('Could not refresh the study queue. Reload to try again.')); };
    const refreshBooks = () => { void loadBooks(); };
    window.addEventListener('commonplace:materials-changed', refresh);
    window.addEventListener('commonplace:books-changed', refreshBooks);
    window.addEventListener('commonplace:passages-changed', refreshBooks);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('commonplace:materials-changed', refresh);
      window.removeEventListener('commonplace:books-changed', refreshBooks);
      window.removeEventListener('commonplace:passages-changed', refreshBooks);
    };
  }, [enqueue, loadBooks]);

  const studyBooks = useMemo(() => books.filter(book => book.status === 'ready'), [books]);
  const readyIds = useMemo(() => new Set(studyBooks.map(book => book.id)), [studyBooks]);
  const selectedBookIds = useMemo(
    () => rawSelectedBookIds.filter(id => readyIds.has(id)),
    [rawSelectedBookIds, readyIds],
  );
  const effectiveBooksMode: StudyBooksMode =
    booksMode === 'custom' && selectedBookIds.length === 0 && !(starterOverride ?? studyBooks.length === 0)
      ? 'all'
      : booksMode;
  const includeStarter = starterOverride ?? (studyBooks.length === 0);

  const selectAllBooks = useCallback(() => {
    setBooksMode('all');
    setRawSelectedBookIds([]);
    setNow(Date.now());
  }, []);

  const toggleStudyBook = useCallback((bookId: string) => {
    if (!readyIds.has(bookId)) return;
    if (effectiveBooksMode === 'all') {
      setBooksMode('custom');
      setRawSelectedBookIds([bookId]);
      setNow(Date.now());
      return;
    }
    const exists = selectedBookIds.includes(bookId);
    const next = exists ? selectedBookIds.filter(id => id !== bookId) : [...selectedBookIds, bookId];
    if (next.length === 0 && !includeStarter) {
      setBooksMode('all');
      setRawSelectedBookIds([]);
    } else {
      setBooksMode('custom');
      setRawSelectedBookIds(next);
    }
    setNow(Date.now());
  }, [effectiveBooksMode, includeStarter, readyIds, selectedBookIds]);

  const toggleStarter = useCallback(() => {
    const nextStarter = !includeStarter;
    setStarterOverride(nextStarter);
    if (!nextStarter && effectiveBooksMode === 'custom' && selectedBookIds.length === 0 && studyBooks.length > 0) {
      setBooksMode('all');
      setRawSelectedBookIds([]);
    }
    setNow(Date.now());
  }, [effectiveBooksMode, includeStarter, selectedBookIds.length, studyBooks.length]);

  const matchesStudyScope = useCallback((bookId: string | null | undefined, kind: 'book' | 'curated' = 'book') => {
    if (kind === 'curated') return includeStarter;
    if (effectiveBooksMode === 'all') return true;
    return !!bookId && selectedBookIds.includes(bookId);
  }, [effectiveBooksMode, includeStarter, selectedBookIds]);

  const navigate = useCallback((nextView: AppView, tab?: StudyTab) => {
    setReaderBookId(null);
    setView(nextView);
    if (tab) setStudyTabState(tab);
    setNavigation(value => value + 1);
    setNow(Date.now());
  }, []);

  const setStudyTab = useCallback((tab: StudyTab) => {
    setReaderBookId(null);
    setView('study');
    setStudyTabState(tab);
    setNow(Date.now());
  }, []);

  const openBookInWorkspace = useCallback((id: string) => {
    setReaderBookId(null);
    setActiveBookId(id);
    setView('workspace');
    setNavigation(value => value + 1);
  }, []);

  const openBookInStudy = useCallback((id: string, tab: StudyTab = 'read') => {
    setReaderBookId(null);
    setActiveBookId(id);
    setBooksMode('custom');
    setRawSelectedBookIds([id]);
    setStarterOverride(false);
    setView('study');
    setStudyTabState(tab);
    setNavigation(value => value + 1);
    setNow(Date.now());
  }, []);

  const openBookReader = useCallback((bookId?: string) => {
    const targetId = bookId && readyIds.has(bookId)
      ? bookId
      : (selectedBookIds[0] ?? studyBooks[0]?.id ?? null);
    if (!targetId) return;
    setActiveBookId(targetId);
    setView('study');
    setReaderBookId(targetId);
  }, [readyIds, selectedBookIds, studyBooks]);

  const closeBookReader = useCallback(() => {
    setReaderBookId(null);
    setNavigation(value => value + 1);
  }, []);

  const act = useCallback(async (action: StudyAction) => {
    try { await enqueue(action); setError(''); return true; }
    catch { setError('Could not save your progress. Please try again.'); return false; }
  }, [enqueue]);

  const saveNotes = useCallback((notes: string) => enqueue({ type: 'notes', notes }), [enqueue]);
  const saveBookNotes = useCallback((bookId: string, notes: string) => enqueue({ type: 'book-notes', bookId, notes }), [enqueue]);

  if (!data) {
    return (
      <main id="main-content" className="app-content" tabIndex={-1}>
        {error ? <div className="error-banner" role="alert">{error}</div> : <p role="status">Loading your study space…</p>}
      </main>
    );
  }

  const dueCards = data.cards.filter(card => card.dueAt === null || card.dueAt <= now);
  const scopedDueCards = dueCards.filter(card => matchesStudyScope(card.source?.bookId ?? null, card.kind));
  const confidentCount = data.cards.filter(card => card.kind === 'curated' && card.confident).length;
  const completedCount = Number(data.read) + Number(data.practice) + confidentCount;

  const activeReaderBookId = readerBookId && readyIds.has(readerBookId) ? readerBookId : null;

  return (
    <StudyContext.Provider value={{
      data, view, studyTab, activeBookId, navigation,
      studyBooks, studyBooksLoaded, booksMode: effectiveBooksMode, selectedBookIds, includeStarter,
      selectAllBooks, toggleStudyBook, toggleStarter, matchesStudyScope,
      navigate, setStudyTab, setActiveBookId, openBookInWorkspace, openBookInStudy,
      readerBookId: activeReaderBookId, openBookReader, closeBookReader,
      dueCards, scopedDueCards, confidentCount, completedCount, act, saveNotes, saveBookNotes,
    }}>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {children}
    </StudyContext.Provider>
  );
}

export function useStudy() {
  const value = useContext(StudyContext);
  if (!value) throw new Error('Study components must be inside StudyProvider.');
  return value;
}
