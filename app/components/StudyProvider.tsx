'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LibraryBook } from '../../lib/book-types';
import { assignCloths } from './book-api';
import type { StudyAction, StudySnapshot } from '../../lib/study-types';

export const viewLabels = { library: 'Library', workspace: 'AI Workspace', study: 'Study' } as const;
export type AppView = keyof typeof viewLabels;
export type StudyTab = 'read' | 'practice' | 'review';
export type StudyBooksMode = 'all' | 'custom';

export interface ReaderTarget {
  bookId: string;
  unitId?: string | null;
  quote?: string | null;
  nonce: number;
}

interface ParsedUrlState {
  view: AppView;
  studyTab: StudyTab;
  activeBookId: string | null;
  readerBookId: string | null;
  readerUnitId: string | null;
  booksMode: StudyBooksMode;
  selectedBookIds: string[];
  starterOverride: boolean | null;
}

function parseUrlState(): ParsedUrlState {
  if (typeof window === 'undefined') {
    return {
      view: 'study',
      studyTab: 'read',
      activeBookId: null,
      readerBookId: null,
      readerUnitId: null,
      booksMode: 'all',
      selectedBookIds: [],
      starterOverride: null,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');
  const view: AppView = rawView === 'library' || rawView === 'workspace' || rawView === 'study' ? rawView : 'study';
  const rawTab = params.get('tab');
  const studyTab: StudyTab = rawTab === 'practice' || rawTab === 'review' || rawTab === 'read' ? rawTab : 'read';
  const read = params.get('read');
  const unit = params.get('unit');
  const book = params.get('book');
  const rawBooks = params.get('books');
  const selectedBookIds = rawBooks ? rawBooks.split(',').map(id => id.trim()).filter(Boolean) : [];
  const rawStarter = params.get('starter');
  const starterOverride = rawStarter === '1' ? true : rawStarter === '0' ? false : null;

  return {
    view: read ? 'study' : view,
    studyTab,
    activeBookId: read || book || null,
    readerBookId: read || null,
    readerUnitId: read && unit ? unit : null,
    booksMode: selectedBookIds.length > 0 ? 'custom' : 'all',
    selectedBookIds,
    starterOverride,
  };
}

function buildUrlSearch(state: {
  view: AppView;
  studyTab: StudyTab;
  activeBookId: string | null;
  readerBookId: string | null;
  readerUnitId: string | null;
  booksMode: StudyBooksMode;
  selectedBookIds: string[];
  starterOverride: boolean | null;
}): string {
  const params = new URLSearchParams();
  if (state.readerBookId) {
    params.set('read', state.readerBookId);
    if (state.readerUnitId) params.set('unit', state.readerUnitId);
  } else {
    if (state.view !== 'study') params.set('view', state.view);
    if (state.view === 'study' && state.studyTab !== 'read') params.set('tab', state.studyTab);
    if (state.view !== 'study' && state.activeBookId) params.set('book', state.activeBookId);
    if (state.view === 'study') {
      if (state.booksMode === 'custom' && state.selectedBookIds.length > 0) {
        params.set('books', state.selectedBookIds.join(','));
      }
      if (state.starterOverride === true) params.set('starter', '1');
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : window.location.pathname;
}

interface StudyContextValue {
  data: StudySnapshot;
  view: AppView;
  studyTab: StudyTab;
  activeBookId: string | null;
  navigation: number;
  studyBooks: LibraryBook[];
  clothById: ReadonlyMap<string, string>;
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
  readerTarget: ReaderTarget | null;
  openBookReader: (bookId?: string, target?: { unitId?: string | null; quote?: string | null }) => void;
  closeBookReader: () => void;
  syncReaderUnit: (bookId: string, unitId: string) => void;
  /** The book every Study "Read book" control opens, and the label they all share. */
  readTarget: LibraryBook | null;
  readTargetLabel: string;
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
  const [readerUnitId, setReaderUnitId] = useState<string | null>(null);
  const [readerTarget, setReaderTarget] = useState<ReaderTarget | null>(null);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [studyBooksLoaded, setStudyBooksLoaded] = useState(false);
  const [booksMode, setBooksMode] = useState<StudyBooksMode>('all');
  const [rawSelectedBookIds, setRawSelectedBookIds] = useState<string[]>([]);
  const [starterOverride, setStarterOverride] = useState<boolean | null>(null);
  const [navigation, setNavigation] = useState(0);
  const [now, setNow] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const urlHydrated = useRef(false);
  const applyingPopState = useRef(false);
  const historyMode = useRef<'push' | 'replace'>('replace');

  // Hydrate initial navigation state from URL query params & support browser Back/Forward.
  useEffect(() => {
    function applyFromLocation(isPop: boolean) {
      applyingPopState.current = isPop;
      const parsed = parseUrlState();
      setView(parsed.view);
      setStudyTabState(parsed.studyTab);
      setActiveBookId(parsed.activeBookId);
      setReaderBookId(parsed.readerBookId);
      setReaderUnitId(parsed.readerUnitId);
      setReaderTarget(parsed.readerBookId
        ? { bookId: parsed.readerBookId, unitId: parsed.readerUnitId, nonce: Date.now() }
        : null);
      setBooksMode(parsed.booksMode);
      setRawSelectedBookIds(parsed.selectedBookIds);
      setStarterOverride(parsed.starterOverride);
      if (isPop) setNavigation(value => value + 1);
    }

    applyFromLocation(false);
    urlHydrated.current = true;

    const onPopState = () => applyFromLocation(true);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
  const clothById = useMemo(() => assignCloths(books.map(book => book.id)), [books]);
  const readyIds = useMemo(() => new Set(studyBooks.map(book => book.id)), [studyBooks]);
  const selectedBookIds = useMemo(
    () => (studyBooksLoaded ? rawSelectedBookIds.filter(id => readyIds.has(id)) : rawSelectedBookIds),
    [rawSelectedBookIds, readyIds, studyBooksLoaded],
  );
  const effectiveBooksMode: StudyBooksMode =
    booksMode === 'custom' && selectedBookIds.length === 0 && !(starterOverride ?? studyBooks.length === 0)
      ? 'all'
      : booksMode;
  const includeStarter = starterOverride ?? (studyBooks.length === 0);
  const activeReaderBookId = readerBookId && (!studyBooksLoaded || readyIds.has(readerBookId)) ? readerBookId : null;

  // Keep URL synchronized with navigation state for reloads and browser Back/Forward.
  useEffect(() => {
    if (!urlHydrated.current || typeof window === 'undefined') return;
    if (applyingPopState.current) {
      applyingPopState.current = false;
      return;
    }
    const targetUrl = buildUrlSearch({
      view,
      studyTab,
      activeBookId,
      readerBookId: activeReaderBookId,
      readerUnitId: activeReaderBookId ? readerUnitId : null,
      booksMode: effectiveBooksMode,
      selectedBookIds,
      starterOverride,
    });
    const currentUrl = window.location.search || window.location.pathname;
    if (targetUrl !== currentUrl) {
      if (historyMode.current === 'push') {
        window.history.pushState(null, '', targetUrl);
      } else {
        window.history.replaceState(null, '', targetUrl);
      }
    }
    historyMode.current = 'replace';
  }, [
    view,
    studyTab,
    activeBookId,
    activeReaderBookId,
    readerUnitId,
    effectiveBooksMode,
    selectedBookIds,
    starterOverride,
  ]);

  const selectAllBooks = useCallback(() => {
    historyMode.current = 'replace';
    setBooksMode('all');
    setRawSelectedBookIds([]);
    setNow(Date.now());
  }, []);

  const toggleStudyBook = useCallback((bookId: string) => {
    if (!readyIds.has(bookId)) return;
    historyMode.current = 'replace';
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
    historyMode.current = 'replace';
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
    historyMode.current = 'push';
    setReaderBookId(null);
    setReaderUnitId(null);
    setView(nextView);
    if (tab) setStudyTabState(tab);
    setNavigation(value => value + 1);
    setNow(Date.now());
  }, []);

  const setStudyTab = useCallback((tab: StudyTab) => {
    historyMode.current = 'push';
    setReaderBookId(null);
    setReaderUnitId(null);
    setView('study');
    setStudyTabState(tab);
    setNow(Date.now());
  }, []);

  const openBookInWorkspace = useCallback((id: string) => {
    historyMode.current = 'push';
    setReaderBookId(null);
    setReaderUnitId(null);
    setActiveBookId(id);
    setView('workspace');
    setNavigation(value => value + 1);
  }, []);

  const openBookInStudy = useCallback((id: string, tab: StudyTab = 'read') => {
    historyMode.current = 'push';
    setReaderBookId(null);
    setReaderUnitId(null);
    setActiveBookId(id);
    setBooksMode('custom');
    setRawSelectedBookIds([id]);
    setStarterOverride(false);
    setView('study');
    setStudyTabState(tab);
    setNavigation(value => value + 1);
    setNow(Date.now());
  }, []);

  const openBookReader = useCallback((bookId?: string, target?: { unitId?: string | null; quote?: string | null }) => {
    const targetId = bookId && readyIds.has(bookId)
      ? bookId
      : (selectedBookIds[0] ?? studyBooks[0]?.id ?? null);
    if (!targetId) return;
    historyMode.current = 'push';
    // Keep `view` as the destination the reader was opened from, so closing returns there.
    setActiveBookId(targetId);
    setReaderBookId(targetId);
    setReaderUnitId(target?.unitId ?? null);
    setReaderTarget({
      bookId: targetId,
      unitId: target?.unitId ?? null,
      quote: target?.quote ?? null,
      nonce: Date.now(),
    });
  }, [readyIds, selectedBookIds, studyBooks]);

  const closeBookReader = useCallback(() => {
    historyMode.current = 'push';
    setReaderBookId(null);
    setReaderUnitId(null);
    setNavigation(value => value + 1);
    void loadBooks();
  }, [loadBooks]);

  const syncReaderUnit = useCallback((bookId: string, unitId: string) => {
    historyMode.current = 'replace';
    setReaderUnitId(prev => (prev === unitId ? prev : unitId));
    setBooks(prev => {
      const target = prev.find(book => book.id === bookId);
      if (!target || target.lastUnitId === unitId) return prev;
      return prev.map(book => (book.id === bookId ? { ...book, lastUnitId: unitId } : book));
    });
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

  // One choice for every Study "Read book" control: the book last opened, else one already in
  // progress, else one with accepted ideas, else the first in scope. Named when the scope holds several.
  const readCandidates = effectiveBooksMode === 'all'
    ? studyBooks
    : studyBooks.filter(book => selectedBookIds.includes(book.id));
  const readTarget = readCandidates.find(book => book.id === activeBookId)
    ?? readCandidates.find(book => book.lastUnitId)
    ?? readCandidates.find(book => (book.acceptedCount ?? 0) > 0)
    ?? readCandidates[0]
    ?? null;
  const readTargetLabel = readTarget
    ? `${readTarget.lastUnitId ? 'Continue reading' : 'Read book'}${readCandidates.length > 1 ? `: ${readTarget.title}` : ''}`
    : '';

  const dueCards = data.cards.filter(card => card.dueAt === null || card.dueAt <= now);
  const scopedDueCards = dueCards.filter(card => matchesStudyScope(card.source?.bookId ?? null, card.kind));
  const confidentCount = data.cards.filter(card => card.kind === 'curated' && card.confident).length;
  const completedCount = Number(data.read) + Number(data.practice) + confidentCount;

  return (
    <StudyContext.Provider value={{
      data, view, studyTab, activeBookId, navigation,
      studyBooks, studyBooksLoaded, clothById, booksMode: effectiveBooksMode, selectedBookIds, includeStarter,
      selectAllBooks, toggleStudyBook, toggleStarter, matchesStudyScope,
      navigate, setStudyTab, setActiveBookId, openBookInWorkspace, openBookInStudy,
      readerBookId: activeReaderBookId, readerTarget, openBookReader, closeBookReader, syncReaderUnit,
      readTarget, readTargetLabel,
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
