'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { QuestionIcon, XIcon } from '@phosphor-icons/react';
import { PriorityGlossary } from './PriorityGlossary';

/** The Library → AI Workspace → Study loop, in the product's own words. Shared by the empty Library and Help. */
export function HowItWorksSteps() {
  return (
    <ol className="how-steps">
      <li>
        <strong>Library</strong>
        <span>Import a PDF or EPUB. Read it in the Book Reader and save exact quotations as you go.</span>
      </li>
      <li>
        <strong>AI Workspace</strong>
        <span>An AI reads the whole book, flags its key ideas, and drafts practice from them. You check every draft against its source quote before accepting it.</span>
      </li>
      <li>
        <strong>Study</strong>
        <span>Practice applied challenges, then review recall cards when they come due. In the Reader, key sections show the ideas the AI flagged and the ones you accepted, labelled apart.</span>
      </li>
    </ol>
  );
}

/** Top-bar Help: the loop plus the terms the interface uses. Non-modal, like the Aa control. */
export function HelpControl() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onPointerDown(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="topbar-actions help-control">
      <button
        ref={triggerRef}
        type="button"
        className="aa-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="How Commonplace works"
        title="How Commonplace works"
        onClick={() => setOpen(value => !value)}
      >
        <QuestionIcon size={17} aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="aa-popover help-popover" role="region" aria-label="How Commonplace works">
          <div className="help-head">
            <h2 className="help-title">How Commonplace works</h2>
            <button
              type="button"
              className="reader-bar-btn"
              aria-label="Close help"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <XIcon size={16} aria-hidden="true" />
            </button>
          </div>
          <HowItWorksSteps />
          <dl className="help-terms">
            <dt>Key section</dt>
            <dd>A section (a chapter, or a page of a PDF) where the AI flagged an idea worth learning or you accepted one.</dd>
            <dt>Parts read</dt>
            <dd>The AI reads a book a few pages at a time (in parts). “3 of 8 parts read” means it has read that much of the book so far.</dd>
            <dt>Starter lesson</dt>
            <dd>A short built-in lesson on database indexing for trying Practice and Review. Turn it on or off from the book menu at the top of Study (it reads “All books” or “Studying: …”).</dd>
            <dt>Confident</dt>
            <dd>Your own rating after recalling a card. It schedules the next review; it is not a test score.</dd>
          </dl>
          <PriorityGlossary />
          <p className="field-hint" style={{ margin: 0 }}>
            Books, notes and progress are saved only on this computer. Book text leaves it only when you confirm an AI step.
          </p>
        </div>
      )}
    </div>
  );
}
