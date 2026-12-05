'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  HighlighterCircleIcon,
  HighlighterIcon,
  ListBulletsIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  SparkleIcon,
  XIcon,
} from '@phosphor-icons/react';
import type {
  BookGuideItem,
  BookGuidePriority,
  BookReadingGuide,
  BookUnitSummary,
  SourceUnit,
} from '../../lib/book-types';
import {
  appendQuoteToNotes,
  buildHighlightedParagraphs,
  formatUnitImportanceLabel,
  rangeFromOffsets,
  resolveDomRangeOffsets,
  summarizeGuideByUnit,
} from '../../lib/reading-highlights';
import { AppearanceControl } from './AppearanceControl';
import { PriorityGlossary } from './PriorityGlossary';
import { bookApi, booksChanged, clothClass, errorMessage, jsonOptions, passagesChanged } from './book-api';
import { useNotes } from './useNotes';
import { useStudy, viewLabels } from './StudyProvider';

const priorityLabels: Record<BookGuidePriority, string> = {
  essential: 'Essential',
  useful: 'Useful',
  optional: 'Optional',
  accepted: 'Accepted',
  saved: 'Saved',
};

export function BookReaderView() {
  const {
    view,
    studyBooks,
    booksMode,
    selectedBookIds,
    readerBookId,
    readerTarget,
    openBookReader,
    closeBookReader,
    syncReaderUnit,
    openBookInWorkspace,
    navigate,
    clothById,
  } = useStudy();

  const readerBook = useMemo(
    () => studyBooks.find(book => book.id === readerBookId) ?? studyBooks[0] ?? null,
    [readerBookId, studyBooks],
  );
  const scopedBooks = useMemo(
    () => (booksMode === 'all' ? studyBooks : studyBooks.filter(book => selectedBookIds.includes(book.id))),
    [booksMode, selectedBookIds, studyBooks],
  );
  const switcherBooks = useMemo(() => {
    if (!readerBook) return scopedBooks;
    return scopedBooks.some(book => book.id === readerBook.id) ? scopedBooks : [readerBook, ...scopedBooks];
  }, [readerBook, scopedBooks]);

  const [openDrawer, setOpenDrawer] = useState<'chapters' | 'notes' | null>(null);
  const [unitsByBook, setUnitsByBook] = useState<Record<string, BookUnitSummary[]>>({});
  const [activeUnitByBook, setActiveUnitByBook] = useState<Record<string, string>>({});
  const [guideByBook, setGuideByBook] = useState<Record<string, BookReadingGuide>>({});
  const [keyChaptersOnly, setKeyChaptersOnly] = useState(false);
  const [showHighlights, setShowHighlights] = useState(true);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [unitLoading, setUnitLoading] = useState(false);
  const [readerUnit, setReaderUnit] = useState<SourceUnit | null>(null);
  const [readerError, setReaderError] = useState('');
  const [textMatchNonce, setTextMatchNonce] = useState(0);
  const [readToggleBusy, setReadToggleBusy] = useState(false);
  const [readNotice, setReadNotice] = useState<{ unitId: string; text: string; canUndo: boolean } | null>(null);
  const [readError, setReadError] = useState('');
  const [chromeReceded, setChromeReceded] = useState(false);

  // Optional inline passage clipper
  const [clipOpen, setClipOpen] = useState(false);
  const [clipSelection, setClipSelection] = useState<{ start: number; end: number; quote: string } | null>(null);
  const [clipBusy, setClipBusy] = useState(false);
  const [clipNotice, setClipNotice] = useState('');
  const [clipError, setClipError] = useState('');

  // Direct on-page text selection toolbar
  const [inlineSelection, setInlineSelection] = useState<{
    start: number;
    end: number;
    quote: string;
    x: number;
    y: number;
    placement: 'above' | 'below';
  } | null>(null);
  const [inlineBusy, setInlineBusy] = useState(false);
  const [inlineStatus, setInlineStatus] = useState('');
  const [inlineError, setInlineError] = useState('');

  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const chaptersBtnRef = useRef<HTMLButtonElement>(null);
  const notesBtnRef = useRef<HTMLButtonElement>(null);
  const readerSourceRef = useRef<HTMLTextAreaElement>(null);
  const readerProseRef = useRef<HTMLDivElement>(null);
  const selectionToolbarRef = useRef<HTMLDivElement>(null);
  const notesFieldRef = useRef<HTMLTextAreaElement>(null);
  const pendingScrollHighlight = useRef<string | null>(null);
  const pendingQuoteTarget = useRef<{ bookId: string; unitId: string | null; quote: string } | null>(null);
  const pendingTextMatch = useRef<{ start: number; end: number } | null>(null);
  // A search match selected for the learner. Until they interact, a selection cleared by a re-render is restored.
  const heldTextMatch = useRef<{ start: number; end: number } | null>(null);
  const lastSavedPosition = useRef<string>('');
  const lastDrawerRef = useRef<'chapters' | 'notes' | null>(null);

  const notesTarget = useMemo(
    () => (readerBook ? { kind: 'book' as const, bookId: readerBook.id } : { kind: 'starter' as const }),
    [readerBook],
  );
  const { notes, status: noteStatus, saveFailed: noteSaveFailed, changeNotes, retrySave } = useNotes(notesTarget);

  const closeDrawer = useCallback((restoreFocus = true) => {
    const previous = lastDrawerRef.current;
    setOpenDrawer(null);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (previous === 'chapters') chaptersBtnRef.current?.focus();
        else if (previous === 'notes') notesBtnRef.current?.focus();
      });
    }
  }, []);

  useEffect(() => {
    if (openDrawer) lastDrawerRef.current = openDrawer;
  }, [openDrawer]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (openDrawer) {
          event.preventDefault();
          closeDrawer(true);
        } else if (inlineSelection) {
          event.preventDefault();
          setInlineSelection(null);
          window.getSelection()?.removeAllRanges();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openDrawer, closeDrawer, inlineSelection]);

  const activeBookId = readerBook?.id ?? null;
  const activeBookTitle = readerBook?.title ?? '';
  const initialLastUnitId = useRef<Record<string, string | null>>({});
  if (activeBookId && !(activeBookId in initialLastUnitId.current)) {
    initialLastUnitId.current[activeBookId] = readerBook?.lastUnitId ?? null;
  }

  useEffect(() => {
    if (activeBookId) {
      document.title = `Commonplace | ${activeBookTitle}`;
      pageHeadingRef.current?.focus();
      window.scrollTo(0, 0);
    }
  }, [activeBookId, activeBookTitle]);

  const refreshBookGuide = useCallback(async (bookId: string) => {
    try {
      const guide = await bookApi<BookReadingGuide>(`/api/books/${bookId}/guide`);
      setGuideByBook(prev => ({ ...prev, [bookId]: guide }));
    } catch {
      // Non-blocking: reading still works cleanly without guide annotations.
    }
  }, []);

  useEffect(() => {
    if (!activeBookId) return;
    void refreshBookGuide(activeBookId);
    const onRefresh = () => { void refreshBookGuide(activeBookId); };
    window.addEventListener('commonplace:passages-changed', onRefresh);
    window.addEventListener('commonplace:materials-changed', onRefresh);
    return () => {
      window.removeEventListener('commonplace:passages-changed', onRefresh);
      window.removeEventListener('commonplace:materials-changed', onRefresh);
    };
  }, [activeBookId, refreshBookGuide]);

  // Apply incoming deep-link target (unitId and/or quote highlight) when opening reader
  useEffect(() => {
    if (!readerTarget || !activeBookId || readerTarget.bookId !== activeBookId) return;
    if (readerTarget.unitId) {
      setActiveUnitByBook(prev => ({ ...prev, [activeBookId]: readerTarget.unitId! }));
    }
    if (readerTarget.quote) {
      pendingQuoteTarget.current = {
        bookId: readerTarget.bookId,
        unitId: readerTarget.unitId ?? null,
        quote: readerTarget.quote,
      };
      setShowHighlights(true);
    }
  }, [readerTarget, activeBookId]);

  useEffect(() => {
    if (!activeBookId) return;
    if (unitsByBook[activeBookId]) return;
    let cancelled = false;
    setUnitsLoading(true);
    setReaderError('');
    bookApi<BookUnitSummary[]>(`/api/books/${activeBookId}/units`)
      .then(list => {
        if (cancelled) return;
        setUnitsByBook(prev => ({ ...prev, [activeBookId]: list }));
        if (list.length > 0) {
          setActiveUnitByBook(prev => {
            if (prev[activeBookId] && list.some(u => u.id === prev[activeBookId])) return prev;
            const savedId = initialLastUnitId.current[activeBookId];
            const preferred = savedId && list.some(u => u.id === savedId) ? savedId : list[0].id;
            return { ...prev, [activeBookId]: preferred };
          });
        }
      })
      .catch(err => {
        if (!cancelled) setReaderError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setUnitsLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeBookId, unitsByBook]);

  const readerUnits = activeBookId ? (unitsByBook[activeBookId] ?? []) : [];
  const activeUnitId = activeBookId ? (activeUnitByBook[activeBookId] ?? readerUnits[0]?.id ?? '') : '';
  const activeGuide = activeBookId ? (guideByBook[activeBookId] ?? null) : null;
  const hasGuideItems = (activeGuide?.items.length ?? 0) > 0;

  // Persist reading position in SQLite and sync URL when active chapter changes
  useEffect(() => {
    if (!activeBookId || !activeUnitId || readerUnits.length === 0) return;
    if (!readerUnits.some(unit => unit.id === activeUnitId)) return;
    syncReaderUnit(activeBookId, activeUnitId);
    const key = `${activeBookId}:${activeUnitId}`;
    if (lastSavedPosition.current === key) return;
    lastSavedPosition.current = key;
    fetch(`/api/books/${activeBookId}/position`, jsonOptions('PATCH', { unitId: activeUnitId })).catch(() => {
      // Non-blocking: reading still works if position save fails temporarily.
    });
  }, [activeBookId, activeUnitId, readerUnits, syncReaderUnit]);

  // Resolve pending deep-link quote highlight once guide and chapter are ready
  useEffect(() => {
    const pending = pendingQuoteTarget.current;
    if (!pending || !activeBookId || pending.bookId !== activeBookId || !activeGuide || !readerUnit) return;
    if (pending.unitId && readerUnit.id !== pending.unitId) return;
    const targetItems = activeGuide.items.filter(item => item.unitId === readerUnit.id);
    const match = targetItems.find(item => item.quote === pending.quote)
      ?? targetItems.find(item => item.quote.includes(pending.quote) || pending.quote.includes(item.quote));
    pendingQuoteTarget.current = null;
    if (match) {
      pendingScrollHighlight.current = match.id;
      setShowHighlights(true);
      setActiveHighlightId(match.id);
      return;
    }
    const index = readerUnit.text.toLowerCase().indexOf(pending.quote.trim().toLowerCase());
    if (index >= 0) {
      pendingTextMatch.current = { start: index, end: index + pending.quote.trim().length };
      setTextMatchNonce(value => value + 1);
    }
  }, [activeGuide, activeBookId, readerUnit]);

  // Select a plain-text match (from Library search) on the page, so it can be saved directly.
  useEffect(() => {
    const target = pendingTextMatch.current;
    const proseRoot = readerProseRef.current;
    if (!target || !proseRoot) return;
    pendingTextMatch.current = null;
    const range = rangeFromOffsets(proseRoot, target.start, target.end);
    if (!range) return;
    const node = range.startContainer.parentElement;
    node?.scrollIntoView({ block: 'center' });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    heldTextMatch.current = target;
    // Re-run once the prose is on the page: the match can arrive a render before the section text mounts.
  }, [textMatchNonce, unitLoading, readerUnit]);

  // Any pointer or key input hands the selection back to the learner.
  useEffect(() => {
    const release = () => { heldTextMatch.current = null; };
    window.addEventListener('pointerdown', release, true);
    window.addEventListener('keydown', release, true);
    return () => {
      window.removeEventListener('pointerdown', release, true);
      window.removeEventListener('keydown', release, true);
    };
  }, []);

  useEffect(() => {
    if (!activeBookId || !activeUnitId) return;
    if (readerUnit && readerUnit.id === activeUnitId && readerUnit.bookId === activeBookId) return;
    let cancelled = false;
    setUnitLoading(true);
    setReaderError('');
    setActiveHighlightId(null);
    setClipOpen(false);
    setClipSelection(null);
    setClipNotice('');
    setClipError('');
    setInlineSelection(null);
    setInlineStatus('');
    setInlineError('');
    setReadError('');
    heldTextMatch.current = null;
    bookApi<SourceUnit>(`/api/books/${activeBookId}/units/${activeUnitId}`)
      .then(unit => {
        if (!cancelled) setReaderUnit(unit);
      })
      .catch(err => {
        if (!cancelled) setReaderError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setUnitLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeBookId, activeUnitId, readerUnit]);

  useEffect(() => {
    const targetId = pendingScrollHighlight.current;
    if (!targetId || !showHighlights) return;
    pendingScrollHighlight.current = null;
    const node = readerProseRef.current?.querySelector<HTMLElement>(`[data-guide-id="${CSS.escape(targetId)}"]`);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      node.focus({ preventScroll: true });
    }
  }, [activeHighlightId, showHighlights, readerUnit]);

  const updateInlineSelection = useCallback(() => {
    const proseRoot = readerProseRef.current;
    if (!proseRoot || !readerUnit || openDrawer) {
      setInlineSelection(null);
      return;
    }
    const sel = window.getSelection();
    if ((!sel || sel.rangeCount === 0 || sel.isCollapsed) && heldTextMatch.current) {
      const restored = rangeFromOffsets(proseRoot, heldTextMatch.current.start, heldTextMatch.current.end);
      if (restored && sel) {
        sel.removeAllRanges();
        sel.addRange(restored);
        return; // the resulting selectionchange shows the toolbar
      }
      heldTextMatch.current = null;
    }
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (!selectionToolbarRef.current?.contains(document.activeElement)) {
        setInlineSelection(null);
      }
      return;
    }
    const range = sel.getRangeAt(0);
    const resolved = resolveDomRangeOffsets(proseRoot, range, readerUnit.text);
    if (!resolved) {
      if (!selectionToolbarRef.current?.contains(document.activeElement)) {
        setInlineSelection(null);
      }
      return;
    }
    const rect = range.getBoundingClientRect();
    if ((rect.width === 0 && rect.height === 0) || rect.bottom < 56 || rect.top > window.innerHeight) {
      setInlineSelection(null);
      return;
    }
    const placement: 'above' | 'below' = rect.top > 118 ? 'above' : 'below';
    const centerX = rect.left + rect.width / 2;
    const clampedX = Math.max(140, Math.min(window.innerWidth - 140, centerX));
    const y = placement === 'above' ? rect.top - 10 : Math.min(window.innerHeight - 56, rect.bottom + 10);
    setInlineSelection({ ...resolved, x: clampedX, y, placement });
    setInlineError('');
  }, [openDrawer, readerUnit]);

  useEffect(() => {
    if (!readerUnit || openDrawer) {
      setInlineSelection(null);
      return;
    }
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateInlineSelection);
    };
    document.addEventListener('selectionchange', schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', schedule);
    };
  }, [openDrawer, readerUnit, updateInlineSelection]);

  const hasInlineSelection = inlineSelection !== null;
  useEffect(() => {
    if (!hasInlineSelection || !readerUnit || openDrawer) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateInlineSelection);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [hasInlineSelection, openDrawer, readerUnit, updateInlineSelection]);

  // Roving tabindex fallback for role="toolbar" when native focusgroup is unsupported.
  useEffect(() => {
    const bar = selectionToolbarRef.current;
    if (!bar || !inlineSelection || 'focusGroup' in HTMLElement.prototype) return;
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
    if (items.length === 0) return;
    items.forEach((btn, idx) => { btn.tabIndex = idx === 0 ? 0 : -1; });
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLButtonElement | null;
      if (target && items.includes(target)) {
        items.forEach(btn => { btn.tabIndex = btn === target ? 0 : -1; });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (idx === -1) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let next = -1;
      if (event.key === 'ArrowRight') next = (idx + (rtl ? -1 : 1) + items.length) % items.length;
      else if (event.key === 'ArrowLeft') next = (idx + (rtl ? 1 : -1) + items.length) % items.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = items.length - 1;
      if (next >= 0) {
        event.preventDefault();
        items.forEach((btn, i) => { btn.tabIndex = i === next ? 0 : -1; });
        items[next].focus();
      }
    };
    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [inlineSelection]);

  const activeUnitIndex = readerUnits.findIndex(unit => unit.id === activeUnitId);
  const activeUnitSummaryRow = activeUnitIndex >= 0 ? readerUnits[activeUnitIndex] : null;
  const isActiveUnitRead = Boolean(activeUnitSummaryRow?.readAt ?? readerUnit?.readAt);
  const readUnitsCount = useMemo(
    () => readerUnits.filter(unit => Boolean(unit.readAt)).length,
    [readerUnits],
  );
  const prevUnit = activeUnitIndex > 0 ? readerUnits[activeUnitIndex - 1] : null;
  const nextUnit = activeUnitIndex >= 0 && activeUnitIndex < readerUnits.length - 1 ? readerUnits[activeUnitIndex + 1] : null;
  const progressPercent = readerUnits.length > 0 && activeUnitIndex >= 0
    ? Math.round(((activeUnitIndex + 1) / readerUnits.length) * 100)
    : 0;

  const guideByUnit = useMemo(() => summarizeGuideByUnit(activeGuide?.items ?? []), [activeGuide]);
  const keyUnits = useMemo(
    () => readerUnits.filter(unit => (guideByUnit.get(unit.id)?.total ?? 0) > 0),
    [guideByUnit, readerUnits],
  );
  const visibleTocUnits = useMemo(
    () => (keyChaptersOnly && keyUnits.length > 0 ? keyUnits : readerUnits),
    [keyChaptersOnly, keyUnits, readerUnits],
  );
  const chapterGuideItems = useMemo(
    () => (activeGuide && activeUnitId ? activeGuide.items.filter(item => item.unitId === activeUnitId) : []),
    [activeGuide, activeUnitId],
  );
  const activeUnitSummary = activeUnitId ? guideByUnit.get(activeUnitId) : undefined;
  const nextKeyUnit = useMemo(() => {
    if (keyUnits.length === 0) return null;
    const after = readerUnits.slice(activeUnitIndex + 1).find(unit => (guideByUnit.get(unit.id)?.total ?? 0) > 0);
    return after ?? keyUnits[0];
  }, [activeUnitIndex, guideByUnit, keyUnits, readerUnits]);

  const highlightedParagraphs = useMemo(
    () => (readerUnit ? buildHighlightedParagraphs(readerUnit.text, showHighlights ? chapterGuideItems : []) : []),
    [chapterGuideItems, readerUnit, showHighlights],
  );

  // ←/→ turn chapters when focus is on the page (not in a field, toolbar, or drawer).
  const prevUnitId = prevUnit?.id ?? null;
  const nextUnitId = nextUnit?.id ?? null;
  useEffect(() => {
    if (!activeBookId) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      if (openDrawer || unitLoading || document.querySelector('dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="toolbar"], [role="tablist"], details')) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const destination = event.key === 'ArrowLeft' ? prevUnitId : nextUnitId;
      if (!destination || !activeBookId) return;
      event.preventDefault();
      setActiveUnitByBook(prev => ({ ...prev, [activeBookId]: destination }));
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBookId, nextUnitId, openDrawer, prevUnitId, unitLoading]);

  // Edge-to-edge reading: recede the top bar while reading forward; bring it back on
  // scroll-up, near the top of the page, when the pointer nears the top edge, or while
  // a drawer is open. Keyboard focus inside the bar always reveals it (CSS :focus-within).
  useEffect(() => {
    if (openDrawer) {
      setChromeReceded(false);
      return;
    }
    let lastY = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        const delta = y - lastY;
        if (y < 96) setChromeReceded(false);
        else if (delta > 8) setChromeReceded(true);
        else if (delta < -8) setChromeReceded(false);
        if (Math.abs(delta) > 8 || y < 96) lastY = y;
      });
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.clientY < 72) setChromeReceded(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [openDrawer]);

  if (!readerBook) return null;

  function goToUnit(unitId: string, scrollTop = true) {
    if (!readerBook) return;
    setActiveUnitByBook(prev => ({ ...prev, [readerBook.id]: unitId }));
    if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function toggleUnitRead(unitId: string, nextRead: boolean) {
    if (!readerBook || readToggleBusy) return;
    setReadToggleBusy(true);
    setReadError('');
    try {
      const updated = await bookApi<{ id: string; readAt: string | null }>(
        `/api/books/${readerBook.id}/units/${unitId}`,
        jsonOptions('PATCH', { read: nextRead }),
      );
      setUnitsByBook(prev => {
        const list = prev[readerBook.id];
        if (!list) return prev;
        return {
          ...prev,
          [readerBook.id]: list.map(u => (u.id === unitId ? { ...u, readAt: updated.readAt } : u)),
        };
      });
      setReaderUnit(prev => (prev && prev.id === unitId ? { ...prev, readAt: updated.readAt } : prev));
      const label = readerUnits.find(u => u.id === unitId)?.location ?? readerUnit?.location ?? 'section';
      setReadNotice({ unitId, text: nextRead ? `Marked "${label}" as read.` : `Marked "${label}" as unread.`, canUndo: nextRead });
      booksChanged();
    } catch (err) {
      setReadError(errorMessage(err));
    } finally {
      setReadToggleBusy(false);
    }
  }

  async function undoMarkRead() {
    if (!readNotice?.canUndo) return;
    await toggleUnitRead(readNotice.unitId, false);
  }

  function jumpToHighlight(item: BookGuideItem) {
    pendingScrollHighlight.current = item.id;
    setShowHighlights(true);
    setActiveHighlightId(item.id);
  }

  async function saveInlinePassage() {
    if (!readerBook || !readerUnit || !inlineSelection || inlineBusy) return;
    setInlineBusy(true);
    setInlineError('');
    try {
      await bookApi('/api/passages', jsonOptions('POST', {
        unitId: readerUnit.id,
        start: inlineSelection.start,
        end: inlineSelection.end,
        quote: inlineSelection.quote,
        title: readerBook.title,
        author: readerBook.author,
        location: readerUnit.location,
      }));
      setInlineSelection(null);
      window.getSelection()?.removeAllRanges();
      setShowHighlights(true);
      setInlineStatus(`Passage saved to your ${readerBook.title} passages and highlighted here.`);
      passagesChanged();
      await refreshBookGuide(readerBook.id);
    } catch (err) {
      setInlineError(errorMessage(err));
    } finally {
      setInlineBusy(false);
    }
  }

  function addSelectionToNotes() {
    if (!readerUnit || !inlineSelection || inlineBusy) return;
    const nextNotes = appendQuoteToNotes(notes, inlineSelection.quote, readerUnit.location);
    changeNotes(nextNotes);
    setInlineSelection(null);
    window.getSelection()?.removeAllRanges();
    setInlineStatus('Added selected passage to your book notes.');
    setOpenDrawer('notes');
    requestAnimationFrame(() => {
      const field = notesFieldRef.current;
      if (field) {
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
    });
  }

  function dismissInlineSelection() {
    setInlineSelection(null);
    window.getSelection()?.removeAllRanges();
  }

  function captureReaderSelection() {
    const field = readerSourceRef.current;
    if (!field || !readerUnit) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (end <= start) {
      setClipError('Highlight a passage in the text box first.');
      return;
    }
    const quote = readerUnit.text.slice(start, end);
    if (!quote.trim() || quote.length > 20_000) {
      setClipError('Select a non-empty passage of at most 20,000 characters.');
      return;
    }
    setClipSelection({ start, end, quote });
    setClipError('');
    setClipNotice('');
  }

  async function saveReaderClip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!readerBook || !readerUnit || !clipSelection) return;
    const fields = new FormData(event.currentTarget);
    setClipBusy(true);
    setClipError('');
    try {
      await bookApi('/api/passages', jsonOptions('POST', {
        unitId: readerUnit.id,
        start: clipSelection.start,
        end: clipSelection.end,
        quote: clipSelection.quote,
        title: fields.get('title'),
        author: fields.get('author'),
        location: fields.get('location'),
      }));
      setClipSelection(null);
      setClipNotice(`Passage saved to your ${readerBook.title} passages.`);
      passagesChanged();
      await refreshBookGuide(readerBook.id);
    } catch (err) {
      setClipError(errorMessage(err));
    } finally {
      setClipBusy(false);
    }
  }

  return (
    <div className="reader-shell" data-view="reader">
      <header className={`reader-topbar${chromeReceded ? ' is-receded' : ''}`}>
        <div className="reader-topbar-group">
          <button type="button" className="reader-bar-btn" aria-label={`Back to ${viewLabels[view]}`} onClick={closeBookReader}>
            <ArrowLeftIcon size={16} aria-hidden="true" />
            <span>{viewLabels[view]}</span>
          </button>
          <button
            ref={chaptersBtnRef}
            type="button"
            className={`reader-bar-btn${openDrawer === 'chapters' ? ' active' : ''}`}
            aria-expanded={openDrawer === 'chapters'}
            aria-controls="reader-chapters-drawer"
            onClick={() => setOpenDrawer(prev => (prev === 'chapters' ? null : 'chapters'))}
          >
            <ListBulletsIcon size={16} aria-hidden="true" />
            <span className="reader-bar-label">Contents</span>
          </button>
        </div>

        <div className="reader-topbar-center">
          <span className="reader-topbar-book">{readerBook.title}</span>
          {readerUnits.length > 0 && activeUnitIndex >= 0 && (
            <span className="reader-topbar-pos">
              {activeUnitIndex + 1} / {readerUnits.length}
            </span>
          )}
        </div>

        <div className="reader-topbar-group reader-topbar-right">
          <button
            type="button"
            className="reader-bar-btn"
            aria-label="Jump to a book or section"
            title="Quick switcher (Cmd/Ctrl+K)"
            onClick={() => window.dispatchEvent(new Event('commonplace:open-quick-switcher'))}
          >
            <MagnifyingGlassIcon size={15} aria-hidden="true" />
            <span className="reader-bar-label">Jump</span>
          </button>
          {/* Always rendered so the bar doesn't shift when the guide arrives; disabled until there is something to show. */}
          <button
            type="button"
            className={`reader-bar-btn${showHighlights && hasGuideItems ? ' active' : ''}`}
            aria-pressed={hasGuideItems ? showHighlights : undefined}
            disabled={!hasGuideItems}
            title={hasGuideItems ? 'Show or hide highlights' : 'No highlights in this book yet'}
            onClick={() => setShowHighlights(value => !value)}
          >
            <HighlighterIcon size={16} aria-hidden="true" />
            <span className="reader-bar-label">Highlights</span>
          </button>
          <button
            ref={notesBtnRef}
            type="button"
            className={`reader-bar-btn${openDrawer === 'notes' ? ' active' : ''}`}
            aria-expanded={openDrawer === 'notes'}
            aria-controls="reader-notes-drawer"
            title="Your notes on this book"
            onClick={() => setOpenDrawer(prev => (prev === 'notes' ? null : 'notes'))}
          >
            <NotePencilIcon size={16} aria-hidden="true" />
            <span className="reader-bar-label">Notes</span>
          </button>
          <AppearanceControl />
        </div>

        <div
          className="reader-progress-track"
          role="progressbar"
          aria-label="Book reading position"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          aria-valuetext={readerUnits.length > 0 && activeUnitIndex >= 0 ? `Section ${activeUnitIndex + 1} of ${readerUnits.length}` : 'Loading sections'}
        >
          <div className="reader-progress-fill" style={{ width: `${progressPercent}%` }} />
        </div>
      </header>

      <main id="main-content" className="book-page-canvas" tabIndex={-1}>
        <article className="book-page" aria-labelledby="book-page-chapter-title">
          <div className="book-page-head">
            <p className="book-page-running">
              {readerBook.title}{readerBook.author ? ` · ${readerBook.author}` : ''}
            </p>

            <h1 id="book-page-chapter-title" ref={pageHeadingRef} tabIndex={-1} className="book-page-title">
              {readerUnit?.location ?? readerUnits[activeUnitIndex]?.location ?? readerBook.title}
            </h1>

            {!unitsLoading && !unitLoading && !readerError && activeGuide && (
              chapterGuideItems.length > 0 ? (
                <details className="reader-guide-pill">
                  <summary className="reader-guide-pill-trigger">
                    <SparkleIcon size={14} weight="fill" aria-hidden="true" />
                    <span>Section guide</span>
                    <span className="reader-guide-pill-meta">
                      {formatUnitImportanceLabel(activeUnitSummary)}
                    </span>
                  </summary>
                  <div className="reader-guide-pill-panel">
                    {activeGuide.runId && activeGuide.totalChunks > 0 && activeGuide.scannedChunks < activeGuide.totalChunks && (
                      <p className="field-hint" style={{ margin: 0 }}>
                        Based on {activeGuide.scannedChunks} of {activeGuide.totalChunks} parts of the book read so far.{' '}
                        <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => openBookInWorkspace(readerBook.id)}>
                          Keep finding ideas in AI Workspace
                        </button>
                      </p>
                    )}
                    <ul className="chapter-guide-list">
                      {chapterGuideItems.map(item => (
                        <li className="chapter-guide-item" key={item.id}>
                          <div className="chapter-guide-item-head">
                            <span className={`guide-badge badge-${item.priority}`}>{priorityLabels[item.priority]}</span>
                            {item.accepted && item.priority !== 'accepted' && <span className="pill-tag">Accepted in Study</span>}
                          </div>
                          <strong className="chapter-guide-item-title">{item.title}</strong>
                          <p className="chapter-guide-item-reason">{item.reason}</p>
                          <div className="actions">
                            <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => jumpToHighlight(item)}>
                              Jump to passage <ArrowRightIcon size={13} aria-hidden="true" />
                            </button>
                            {item.accepted && (
                              <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => navigate('study', 'practice')}>
                                Practice
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <PriorityGlossary />
                  </div>
                </details>
              ) : activeGuide.runId ? (
                <div className="reader-quiet-note" role="status">
                  <span>
                    No key ideas flagged in this section{activeGuide.scannedChunks < activeGuide.totalChunks ? ' (scan in progress)' : ''}.
                  </span>
                  {nextKeyUnit && nextKeyUnit.id !== activeUnitId && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: 0 }}
                      onClick={() => goToUnit(nextKeyUnit.id)}
                    >
                      Next key section <ArrowRightIcon size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="reader-quiet-note">
                  <span>Find key ideas in AI Workspace to mark the important sections and passages here.</span>
                  <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => openBookInWorkspace(readerBook.id)}>
                    Open AI Workspace <ArrowRightIcon size={14} aria-hidden="true" />
                  </button>
                </div>
              )
            )}
          </div>

          {readerError && (
            <div className="error-banner" role="alert">
              <span>{readerError}</span>
            </div>
          )}

          {inlineError && (
            <div className="error-banner" role="alert" style={{ marginBottom: 16 }}>
              <span>{inlineError}</span>
              <button type="button" className="btn-ghost" aria-label="Dismiss message" onClick={() => setInlineError('')}>
                <XIcon size={15} aria-hidden="true" />
              </button>
            </div>
          )}

          <div role="status" className={inlineStatus ? 'reader-inline-status' : 'visually-hidden'}>
            {inlineStatus && (
              <>
                <span>{inlineStatus}</span>
                <button type="button" className="btn-ghost" aria-label="Dismiss notice" onClick={() => setInlineStatus('')}>
                  <XIcon size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          {(unitsLoading || unitLoading) && !readerError && (
            <p role="status" className="field-hint">Loading section…</p>
          )}

          {!unitsLoading && !unitLoading && !readerError && highlightedParagraphs.length > 0 && (
            <div className="book-page-prose" ref={readerProseRef}>
              {highlightedParagraphs.map((paragraph, pIndex) => {
                const inspectorItem = paragraph.segments.find(
                  seg => seg.item && seg.isFirstForItem && seg.item.id === activeHighlightId,
                )?.item ?? null;
                return (
                  <div key={`${readerUnit?.id ?? 'u'}-${pIndex}`}>
                    <p className="prose">
                      {paragraph.segments.map((seg, sIndex) => (
                        seg.item ? (
                          // Highlights are text, not controls: the Chapter guide list is the keyboard path to each one.
                          <mark
                            key={`${seg.start}-${sIndex}`}
                            className={`reader-mark mark-${seg.item.priority}${activeHighlightId === seg.item.id ? ' selected' : ''}`}
                            data-guide-id={seg.isFirstForItem ? seg.item.id : undefined}
                            data-seg-start={seg.start}
                            data-seg-end={seg.end}
                            tabIndex={seg.isFirstForItem ? -1 : undefined}
                            title={`${priorityLabels[seg.item.priority]}: ${seg.item.title}`}
                            onClick={() => {
                              const sel = window.getSelection();
                              if (sel && !sel.isCollapsed) return;
                              setActiveHighlightId(prev => (prev === seg.item!.id ? null : seg.item!.id));
                            }}
                          >
                            {seg.text}
                          </mark>
                        ) : (
                          <span key={`${seg.start}-${sIndex}`} data-seg-start={seg.start} data-seg-end={seg.end}>
                            {seg.text}
                          </span>
                        )
                      ))}
                    </p>
                    {inspectorItem && (
                      <div className="highlight-inspector" role="region" aria-label={`Reading note for ${inspectorItem.title}`}>
                        <div className="highlight-inspector-head">
                          <div className="actions" style={{ gap: 8 }}>
                            <span className={`guide-badge badge-${inspectorItem.priority}`}>
                              {priorityLabels[inspectorItem.priority]}
                            </span>
                            <strong>{inspectorItem.title}</strong>
                          </div>
                          <button
                            type="button"
                            className="btn-ghost"
                            aria-label="Close highlight details"
                            onClick={() => setActiveHighlightId(null)}
                          >
                            <XIcon size={15} aria-hidden="true" />
                          </button>
                        </div>
                        <p className="highlight-inspector-reason">{inspectorItem.reason}</p>
                        <div className="actions">
                          {inspectorItem.accepted && (
                            <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => navigate('study', 'practice')}>
                              Practice in Study <ArrowRightIcon size={13} aria-hidden="true" />
                            </button>
                          )}
                          {inspectorItem.source === 'discovery' && (
                            <button type="button" className="btn-ghost" style={{ padding: 0 }} onClick={() => openBookInWorkspace(readerBook.id)}>
                              Inspect in AI Workspace <ArrowRightIcon size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {readerUnit && !unitLoading && (
            <details
              className="disclosure"
              style={{ marginTop: 36 }}
              open={clipOpen}
              onToggle={event => setClipOpen((event.currentTarget as HTMLDetailsElement).open)}
            >
              <summary>Save a passage using the keyboard</summary>
              {clipOpen && (
                <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
                  <p className="field-hint" style={{ margin: 0 }}>
                    Select text on the page with a mouse or trackpad to save it in one step. Here you can select the exact words with Shift and the arrow keys, and adjust the source details before saving.
                  </p>
                  <label className="field-label">
                    Section text
                    <textarea
                      ref={readerSourceRef}
                      className="field-textarea"
                      rows={7}
                      readOnly
                      value={readerUnit.text}
                    />
                  </label>
                  <div className="actions">
                    <button type="button" className="btn btn-secondary" onClick={captureReaderSelection}>
                      Use selected text
                    </button>
                  </div>
                  {clipError && <div className="error-banner" role="alert"><span>{clipError}</span></div>}
                  {clipNotice && <div role="status" className="field-hint">{clipNotice}</div>}
                  {clipSelection && (
                    <form onSubmit={saveReaderClip} style={{ display: 'grid', gap: 12 }}>
                      <blockquote className="quote-block">{clipSelection.quote}</blockquote>
                      <div className="field-grid">
                        <label className="field-label">
                          Book title
                          <input className="field-input" name="title" defaultValue={readerBook.title} required maxLength={500} disabled={clipBusy} />
                        </label>
                        <label className="field-label">
                          Author
                          <input className="field-input" name="author" defaultValue={readerBook.author} maxLength={500} disabled={clipBusy} />
                        </label>
                        <label className="field-label">
                          Source location
                          <input className="field-input" name="location" defaultValue={readerUnit.location} required maxLength={250} disabled={clipBusy} />
                        </label>
                      </div>
                      <div className="actions">
                        <button type="submit" className="btn" disabled={clipBusy}>
                          {clipBusy ? 'Saving…' : 'Save passage'}
                        </button>
                        <button type="button" className="btn-ghost" onClick={() => setClipSelection(null)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </details>
          )}

          {readerUnits.length > 0 && (
            <nav className="book-page-footer" aria-label="Section navigation" aria-keyshortcuts="ArrowLeft ArrowRight">
              {prevUnit ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={unitsLoading || unitLoading}
                  onClick={() => goToUnit(prevUnit.id)}
                >
                  <ArrowLeftIcon size={15} aria-hidden="true" />
                  <span>{prevUnit.location}</span>
                </button>
              ) : <span />}
              <div className="actions">
                {activeUnitId && (
                  <button
                    type="button"
                    className={`btn${nextUnit || isActiveUnitRead ? ' btn-secondary' : ''} reader-read-toggle${isActiveUnitRead ? ' is-read' : ''}`}
                    aria-pressed={isActiveUnitRead}
                    disabled={readToggleBusy || unitsLoading || unitLoading}
                    onClick={() => void toggleUnitRead(activeUnitId, !isActiveUnitRead)}
                  >
                    <CheckCircleIcon size={16} weight={isActiveUnitRead ? 'fill' : 'regular'} aria-hidden="true" />
                    <span>{isActiveUnitRead ? 'Read' : 'Mark read'}</span>
                  </button>
                )}
                {readerUnits.length > 1 && nextUnit && (
                  <button
                    type="button"
                    className="btn"
                    disabled={unitsLoading || unitLoading}
                    onClick={() => goToUnit(nextUnit.id)}
                  >
                    <span>{nextUnit.location}</span>
                    <ArrowRightIcon size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            </nav>
          )}

          {readError && (
            <div className="error-banner reader-read-notice" role="alert">
              <span>{readError}</span>
              <button type="button" className="btn-ghost" aria-label="Dismiss message" onClick={() => setReadError('')}>
                <XIcon size={15} aria-hidden="true" />
              </button>
            </div>
          )}

          <div role="status" className={readNotice && readNotice.unitId === activeUnitId ? 'reader-inline-status reader-read-notice' : 'visually-hidden'}>
            {readNotice && readNotice.unitId === activeUnitId && (
              <>
                <span>
                  {readNotice.text}
                  {readNotice.canUndo && (
                    <>
                      {' '}
                      <button type="button" className="btn-ghost undo-btn" disabled={readToggleBusy} onClick={() => void undoMarkRead()}>
                        Undo
                      </button>
                    </>
                  )}
                </span>
                <button type="button" className="btn-ghost" aria-label="Dismiss notice" onClick={() => setReadNotice(null)}>
                  <XIcon size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </article>
      </main>

      {inlineSelection && !openDrawer && (
        <div
          ref={selectionToolbarRef}
          className={`reader-selection-bar placement-${inlineSelection.placement}`}
          role="toolbar"
          aria-label="Selection actions"
          style={{ left: `${inlineSelection.x}px`, top: `${inlineSelection.y}px` }}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        >
          <button
            type="button"
            className="reader-selection-btn primary"
            aria-disabled={inlineBusy || undefined}
            onMouseDown={event => event.preventDefault()}
            onClick={() => void saveInlinePassage()}
          >
            <HighlighterCircleIcon size={15} aria-hidden="true" />
            <span>{inlineBusy ? 'Saving…' : 'Save passage'}</span>
          </button>
          <span role="separator" aria-orientation="vertical" className="reader-selection-sep" />
          <button
            type="button"
            className="reader-selection-btn"
            aria-disabled={inlineBusy || undefined}
            onMouseDown={event => event.preventDefault()}
            onClick={addSelectionToNotes}
          >
            <NotePencilIcon size={15} aria-hidden="true" />
            <span>Add to notes</span>
          </button>
          <button
            type="button"
            className="reader-selection-btn icon-only"
            aria-label="Dismiss selection actions"
            title="Dismiss"
            onMouseDown={event => event.preventDefault()}
            onClick={dismissInlineSelection}
          >
            <XIcon size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {openDrawer && (
        <div
          className="reader-backdrop"
          aria-hidden="true"
          onClick={() => closeDrawer(true)}
        />
      )}

      {openDrawer === 'chapters' && (
        <aside
          id="reader-chapters-drawer"
          className="reader-drawer drawer-left"
          role="dialog"
          aria-modal="true"
          aria-label="Contents"
        >
          <div className="reader-drawer-head">
            <div>
              <h2>Contents</h2>
              <p className="field-hint" style={{ margin: 0 }}>
                {unitsLoading && readerUnits.length === 0 ? 'Loading sections…' : (
                  <>
                    {readerUnits.length} {readerUnits.length === 1 ? 'section' : 'sections'}
                    {readUnitsCount > 0 ? ` · ${readUnitsCount} read` : ''}
                    {keyUnits.length > 0 ? ` · ${keyUnits.length} key` : ''}
                  </>
                )}
              </p>
            </div>
            <button type="button" className="reader-bar-btn" aria-label="Close contents" onClick={() => closeDrawer(true)}>
              <XIcon size={17} aria-hidden="true" />
            </button>
          </div>

          {switcherBooks.length > 1 && (
            <div className="reader-drawer-section">
              <p className="field-hint" style={{ margin: '0 0 8px' }}>Switch book</p>
              <div className="study-scope-chips" role="group" aria-label="Choose book to read">
                {switcherBooks.map(book => (
                  <button
                    key={book.id}
                    type="button"
                    className={`scope-chip${book.id === readerBook.id ? ' active' : ''}`}
                    aria-pressed={book.id === readerBook.id}
                    onClick={() => openBookReader(book.id)}
                  >
                    <span className={`scope-dot ${clothClass(book.id, clothById)}`} aria-hidden="true" />
                    <span className="scope-chip-title">{book.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {keyUnits.length > 0 && (
            <div className="reader-drawer-filter">
              <div className="toc-filter" role="group" aria-label="Filter sections">
                <button
                  type="button"
                  className={`toc-filter-btn${!keyChaptersOnly ? ' active' : ''}`}
                  aria-pressed={!keyChaptersOnly}
                  onClick={() => setKeyChaptersOnly(false)}
                >
                  All ({readerUnits.length})
                </button>
                <button
                  type="button"
                  className={`toc-filter-btn${keyChaptersOnly ? ' active' : ''}`}
                  aria-pressed={keyChaptersOnly}
                  onClick={() => setKeyChaptersOnly(true)}
                >
                  Key ({keyUnits.length})
                </button>
              </div>
            </div>
          )}

          <ul className="toc-list reader-drawer-list">
            {visibleTocUnits.map(unit => {
              const summary = guideByUnit.get(unit.id);
              const originalIndex = readerUnits.findIndex(item => item.id === unit.id);
              return (
                <li key={unit.id}>
                  <button
                    type="button"
                    className={`toc-btn${unit.id === activeUnitId ? ' active' : ''}${summary?.hasKey ? ' has-key' : ''}`}
                    aria-current={unit.id === activeUnitId ? 'location' : undefined}
                    onClick={() => {
                      goToUnit(unit.id);
                      closeDrawer(false);
                    }}
                  >
                    <span className="toc-index">{originalIndex + 1}.</span>
                    <span className="toc-main">
                      <span className="toc-title-row">
                        <span className="toc-title">{unit.location}</span>
                        {unit.readAt && (
                          <span className="toc-read-mark" aria-label="Read">
                            <CheckCircleIcon size={14} weight="fill" aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      {summary && summary.total > 0 && (
                        <span className="toc-badges">
                          {summary.essential > 0 && (
                            <span className="toc-badge badge-essential">{summary.essential} essential</span>
                          )}
                          {summary.useful > 0 && (
                            <span className="toc-badge badge-useful">{summary.useful} useful</span>
                          )}
                          {summary.essential === 0 && summary.useful === 0 && summary.optional > 0 && (
                            <span className="toc-badge badge-optional">{summary.optional} optional</span>
                          )}
                          {summary.accepted > 0 && (
                            <span className="toc-badge badge-accepted">{summary.accepted} accepted</span>
                          )}
                          {summary.saved > 0 && (
                            <span className="toc-badge badge-saved">{summary.saved} saved</span>
                          )}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      )}

      {openDrawer === 'notes' && (
        <aside
          id="reader-notes-drawer"
          className="reader-drawer drawer-right"
          role="dialog"
          aria-modal="true"
          aria-label={`Notes for ${readerBook.title}`}
        >
          <div className="reader-drawer-head">
            <div>
              <h2>Your notes</h2>
              <p className="field-hint" style={{ margin: 0 }}>{readerBook.title}</p>
            </div>
            <button type="button" className="reader-bar-btn" aria-label="Close notes" onClick={() => closeDrawer(true)}>
              <XIcon size={17} aria-hidden="true" />
            </button>
          </div>

          <div className="reader-notes-body">
            <label className="sr-only" htmlFor="reader-notes">Your notes on {readerBook.title}</label>
            <textarea
              ref={notesFieldRef}
              id="reader-notes"
              className="notes-textarea reader-notes-textarea"
              placeholder={`Write notes for ${readerBook.title}…`}
              value={notes}
              onChange={event => changeNotes(event.target.value)}
            />
            <div className="actions" style={{ justifyContent: 'space-between' }}>
              <span className="field-hint" role="status" style={{ margin: 0 }}>{noteStatus}</span>
              {noteSaveFailed && <button type="button" className="btn-ghost" onClick={retrySave}>Retry save</button>}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
