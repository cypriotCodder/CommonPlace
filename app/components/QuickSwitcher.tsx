'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenIcon,
  BooksIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
  SparkleIcon,
  XIcon,
} from '@phosphor-icons/react';
import type { BookUnitSummary } from '../../lib/book-types';
import { bookApi } from './book-api';
import { useStudy } from './StudyProvider';
import { describeOtherDue } from './due-copy';

interface SwitcherItem {
  id: string;
  group: 'Sections' | 'Books' | 'Destinations';
  label: string;
  meta?: string;
  keywords: string;
  icon: 'book' | 'library' | 'workspace' | 'chapter' | 'chapter-read';
  run: () => void;
}

export function QuickSwitcher() {
  const {
    studyBooks,
    activeBookId,
    readerBookId,
    dueCards,
    scopedDueCards,
    includeStarter,
    navigate,
    openBookReader,
    openBookInStudy,
    openBookInWorkspace,
  } = useStudy();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [chapterUnits, setChapterUnits] = useState<{ bookId: string; title: string; units: BookUnitSummary[] } | null>(null);

  const chapterBook = useMemo(() => {
    const id = readerBookId ?? activeBookId ?? (studyBooks.length === 1 ? studyBooks[0].id : null);
    return id ? (studyBooks.find(book => book.id === id) ?? null) : null;
  }, [activeBookId, readerBookId, studyBooks]);

  const openSwitcher = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialog.open) {
      dialog.close();
      return;
    }
    setQuery('');
    setActiveIndex(0);
    setOpen(true);
    dialog.showModal();
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const closeSwitcher = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
  }, []);

  // Global Cmd/Ctrl+K shortcut & top-bar button trigger
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openSwitcher();
      }
    }
    function onOpenEvent() {
      openSwitcher();
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('commonplace:open-quick-switcher', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('commonplace:open-quick-switcher', onOpenEvent);
    };
  }, [openSwitcher]);

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g. Safari/WebKit)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = '';
      setOpen(false);
    };
    dialog.addEventListener('close', onClose);

    if ('closedBy' in HTMLDialogElement.prototype) {
      return () => dialog.removeEventListener('close', onClose);
    }

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Load active book chapters lazily while the switcher is open
  useEffect(() => {
    if (!open || !chapterBook) return;
    let cancelled = false;
    bookApi<BookUnitSummary[]>(`/api/books/${chapterBook.id}/units`)
      .then(units => {
        if (!cancelled) setChapterUnits({ bookId: chapterBook.id, title: chapterBook.title, units });
      })
      .catch(() => {
        if (!cancelled) setChapterUnits(null);
      });
    return () => { cancelled = true; };
  }, [open, chapterBook]);

  const allItems = useMemo<SwitcherItem[]>(() => {
    const items: SwitcherItem[] = [];

    if (chapterBook && chapterUnits && chapterUnits.bookId === chapterBook.id) {
      for (const unit of chapterUnits.units) {
        items.push({
          id: `chapter:${chapterBook.id}:${unit.id}`,
          group: 'Sections',
          label: unit.location,
          meta: `${chapterBook.title} · Section ${unit.ordinal + 1}${unit.readAt ? ' · Read' : ''}`,
          keywords: `${unit.location} ${chapterBook.title} chapter section ${unit.ordinal + 1} ${unit.readAt ? 'read' : 'unread'}`,
          icon: unit.readAt ? 'chapter-read' : 'chapter',
          run: () => openBookReader(chapterBook.id, { unitId: unit.id }),
        });
      }
    }

    for (const book of studyBooks) {
      items.push({
        id: `read:${book.id}`,
        group: 'Books',
        label: book.lastUnitId ? `Continue reading: ${book.title}` : `Read: ${book.title}`,
        meta: book.lastLocation ? `Resume at ${book.lastLocation}` : (book.author || `${book._count.units} sections`),
        keywords: `read continue book reader ${book.title} ${book.author} ${book.lastLocation ?? ''}`,
        icon: 'book',
        run: () => openBookReader(book.id),
      });
      items.push({
        id: `study:${book.id}`,
        group: 'Books',
        label: `Study: ${book.title}`,
        meta: 'Filter Study to this book',
        keywords: `study notes digest practice review ${book.title} ${book.author}`,
        icon: 'book',
        run: () => openBookInStudy(book.id, 'read'),
      });
      items.push({
        id: `workspace:${book.id}`,
        group: 'Books',
        label: `AI Workspace: ${book.title}`,
        meta: 'Discover ideas & review drafts',
        keywords: `ai workspace analyze ideas drafts ${book.title} ${book.author}`,
        icon: 'workspace',
        run: () => openBookInWorkspace(book.id),
      });
    }

    items.push(
      {
        id: 'dest:study-read',
        group: 'Destinations',
        label: 'Study · Reading & Notes',
        meta: 'Study digest and per-book notes',
        keywords: 'study reading notes digest',
        icon: 'book',
        run: () => navigate('study', 'read'),
      },
      {
        id: 'dest:study-practice',
        group: 'Destinations',
        label: 'Study · Practice',
        meta: 'Applied practice challenges',
        keywords: 'study practice challenges quiz',
        icon: 'book',
        run: () => navigate('study', 'practice'),
      },
      {
        id: 'dest:study-review',
        group: 'Destinations',
        label: 'Study · Review Queue',
        meta: [
          `${scopedDueCards.length} due`,
          describeOtherDue(
            dueCards.length - scopedDueCards.length,
            includeStarter ? 0 : dueCards.filter(card => card.kind === 'curated').length,
          ),
        ].filter(Boolean).join(' · '),
        keywords: 'study review queue flashcards spaced repetition',
        icon: 'book',
        run: () => navigate('study', 'review'),
      },
      {
        id: 'dest:library',
        group: 'Destinations',
        label: 'Library',
        meta: `${studyBooks.length} ready ${studyBooks.length === 1 ? 'book' : 'books'}`,
        keywords: 'library shelf import books search passages',
        icon: 'library',
        run: () => navigate('library'),
      },
      {
        id: 'dest:workspace',
        group: 'Destinations',
        label: 'AI Workspace',
        meta: 'Whole-book discovery and draft review',
        keywords: 'ai workspace discovery drafts gemini claude',
        icon: 'workspace',
        run: () => navigate('workspace'),
      },
    );

    return items;
  }, [
    chapterBook,
    chapterUnits,
    dueCards,
    navigate,
    openBookInStudy,
    openBookInWorkspace,
    openBookReader,
    scopedDueCards.length,
    includeStarter,
    studyBooks,
  ]);

  const filteredItems = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      // When empty, show destinations + books + up to 8 chapters from active book
      const sections = allItems.filter(item => item.group === 'Sections').slice(0, 8);
      const rest = allItems.filter(item => item.group !== 'Sections');
      return [...rest.filter(item => item.group === 'Destinations'), ...rest.filter(item => item.group === 'Books'), ...sections];
    }
    // Same group order as the empty list: destinations, then books, then sections.
    const groupOrder: Record<SwitcherItem['group'], number> = { Destinations: 0, Books: 1, Sections: 2 };
    return allItems
      .filter(item => {
        const hay = `${item.label} ${item.meta ?? ''} ${item.keywords}`.toLowerCase();
        return terms.every(term => hay.includes(term));
      })
      .sort((a, b) => groupOrder[a.group] - groupOrder[b.group])
      .slice(0, 30);
  }, [allItems, query]);

  // Results stay in one flat keyboard order; consecutive items of the same kind share a section heading.
  const groupedItems = useMemo(() => {
    const sections: { group: SwitcherItem['group']; items: { item: SwitcherItem; idx: number }[] }[] = [];
    filteredItems.forEach((item, idx) => {
      const last = sections[sections.length - 1];
      if (last && last.group === item.group) last.items.push({ item, idx });
      else sections.push({ group: item.group, items: [{ item, idx }] });
    });
    return sections;
  }, [filteredItems]);

  const safeActiveIndex = filteredItems.length === 0 ? 0 : Math.min(activeIndex, filteredItems.length - 1);

  useEffect(() => {
    if (!open || filteredItems.length === 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-switcher-idx="${safeActiveIndex}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [open, safeActiveIndex, filteredItems.length]);

  function executeItem(item: SwitcherItem) {
    closeSwitcher();
    item.run();
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (filteredItems.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(prev => (prev + 1) % filteredItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(prev => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filteredItems[safeActiveIndex];
      if (target) executeItem(target);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="quick-switcher-dialog"
      aria-labelledby="quick-switcher-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="quick-switcher-panel">
        <div className="quick-switcher-head">
          <div className="quick-switcher-title-row">
            <h1 id="quick-switcher-title" className="quick-switcher-title">Quick switcher</h1>
            <button
              type="button"
              className="btn-ghost quick-switcher-close"
              aria-label="Close quick switcher"
              onClick={closeSwitcher}
            >
              <XIcon size={17} aria-hidden="true" />
            </button>
          </div>
          <div className="quick-switcher-search-wrap">
            <MagnifyingGlassIcon size={16} aria-hidden="true" className="quick-switcher-search-icon" />
            <label htmlFor="quick-switcher-input" className="visually-hidden">
              Jump to book, section, or destination
            </label>
            <input
              ref={inputRef}
              id="quick-switcher-input"
              type="search"
              className="quick-switcher-input"
              placeholder="Find a book, section, or view…"
              value={query}
              autoFocus
              onChange={event => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
            />
          </div>
        </div>

        <div className="quick-switcher-body">
          {filteredItems.length === 0 ? (
            <p className="field-hint quick-switcher-empty" role="status">
              No matches for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <div ref={listRef} className="quick-switcher-groups">
              {groupedItems.map(section => (
                <div key={section.group} className="quick-switcher-group">
                  <p className="quick-switcher-heading" id={`switcher-group-${section.group}`}>{section.group}</p>
                  <ul className="quick-switcher-list" aria-labelledby={`switcher-group-${section.group}`}>
                    {section.items.map(({ item, idx }) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          data-switcher-idx={idx}
                          className={`quick-switcher-item${idx === safeActiveIndex ? ' active' : ''}`}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => executeItem(item)}
                        >
                          <span className="quick-switcher-item-icon" aria-hidden="true">
                            {item.icon === 'library' && <BooksIcon size={16} />}
                            {item.icon === 'workspace' && <SparkleIcon size={16} />}
                            {item.icon === 'book' && <BookOpenIcon size={16} />}
                            {item.icon === 'chapter' && <BookOpenIcon size={15} />}
                            {item.icon === 'chapter-read' && <CheckCircleIcon size={16} weight="fill" />}
                          </span>
                          <span className="quick-switcher-item-main">
                            <span className="quick-switcher-item-label">{item.label}</span>
                            {item.meta && <span className="quick-switcher-item-meta">{item.meta}</span>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="quick-switcher-foot">
          <span><kbd className="kbd-hint">↑</kbd> <kbd className="kbd-hint">↓</kbd> navigate</span>
          <span><kbd className="kbd-hint">Enter</kbd> open</span>
          <span><kbd className="kbd-hint">Esc</kbd> close</span>
        </div>
      </div>
    </dialog>
  );
}
