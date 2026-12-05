'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStudy } from './StudyProvider';

export type NotesTarget = { kind: 'starter' } | { kind: 'book'; bookId: string };

type DraftEntry = {
  notes: string;
  version: number;
  savedVersion: number;
  status: string;
  failed: boolean;
};

function targetKey(target: NotesTarget): string {
  return target.kind === 'starter' ? 'starter' : `book:${target.bookId}`;
}

export function useNotes(target: NotesTarget = { kind: 'starter' }) {
  const { data, saveNotes, saveBookNotes } = useStudy();
  const key = targetKey(target);
  const serverValue = target.kind === 'starter' ? data.notes : (data.bookNotes?.[target.bookId] ?? '');

  const drafts = useRef<Map<string, DraftEntry>>(new Map());
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const activeKeyRef = useRef(key);
  activeKeyRef.current = key;

  const [, setTick] = useState(0);
  const bump = useCallback(() => setTick(value => value + 1), []);

  const getEntry = (entryKey: string, fallback: string): DraftEntry => {
    const existing = drafts.current.get(entryKey);
    if (existing) {
      // Keep synced with server updates when there are no local unsaved changes.
      if (existing.version === existing.savedVersion && existing.notes !== fallback) {
        existing.notes = fallback;
      }
      return existing;
    }
    const created: DraftEntry = { notes: fallback, version: 0, savedVersion: 0, status: 'Saved on this device', failed: false };
    drafts.current.set(entryKey, created);
    return created;
  };

  const entry = getEntry(key, serverValue);

  const persist = useCallback(async (saveTarget: NotesTarget) => {
    const saveKey = targetKey(saveTarget);
    const current = drafts.current.get(saveKey);
    if (!current || current.version === current.savedVersion) return;
    const { notes, version } = current;
    current.status = 'Saving…';
    if (activeKeyRef.current === saveKey) bump();
    try {
      if (saveTarget.kind === 'starter') await saveNotes(notes);
      else await saveBookNotes(saveTarget.bookId, notes);
      current.savedVersion = version;
      if (version === current.version) {
        current.status = 'Saved on this device';
        current.failed = false;
      }
    } catch {
      if (version === current.version) {
        current.failed = true;
        current.status = 'Could not save. Your text is still here; edit it or select Retry save.';
      }
    }
    if (activeKeyRef.current === saveKey) bump();
  }, [bump, saveBookNotes, saveNotes]);

  useEffect(() => {
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      for (const item of drafts.current.values()) {
        if (item.version !== item.savedVersion) {
          event.preventDefault();
          event.returnValue = '';
          return;
        }
      }
    }
    window.addEventListener('beforeunload', warnBeforeUnload);
    const activeTimers = timers.current;
    return () => {
      for (const timer of activeTimers.values()) clearTimeout(timer);
      activeTimers.clear();
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, []);

  function changeNotes(value: string) {
    const current = getEntry(key, serverValue);
    current.notes = value;
    current.version++;
    current.status = 'Saving…';
    current.failed = false;
    bump();
    const existingTimer = timers.current.get(key);
    if (existingTimer) clearTimeout(existingTimer);
    const snapshotTarget: NotesTarget = target.kind === 'starter' ? { kind: 'starter' } : { kind: 'book', bookId: target.bookId };
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key);
      void persist(snapshotTarget);
    }, 350));
  }

  function retrySave() {
    const existingTimer = timers.current.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timers.current.delete(key);
    }
    const snapshotTarget: NotesTarget = target.kind === 'starter' ? { kind: 'starter' } : { kind: 'book', bookId: target.bookId };
    void persist(snapshotTarget);
  }

  return { notes: entry.notes, status: entry.status, saveFailed: entry.failed, changeNotes, retrySave };
}
