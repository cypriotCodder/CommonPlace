'use client';

import { useEffect, useId, useRef, useState } from 'react';

type ThemeChoice = 'system' | 'light' | 'sepia' | 'dark';
type TextSize = 'sm' | 'md' | 'lg';

const STORAGE_KEY = 'commonplace-appearance';

function applyAppearance(theme: ThemeChoice, textSize: TextSize) {
  const root = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (theme === 'system') {
    delete root.dataset.theme;
    if (meta) meta.content = 'light dark';
  } else {
    root.dataset.theme = theme;
    if (meta) meta.content = theme === 'dark' ? 'dark' : 'light';
  }
  root.dataset.textSize = textSize;
}

function readStored(): { theme: ThemeChoice; textSize: TextSize } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { theme: 'system', textSize: 'md' };
    const parsed = JSON.parse(raw) as { theme?: string; textSize?: string };
    const theme: ThemeChoice = parsed.theme && ['system', 'light', 'sepia', 'dark'].includes(parsed.theme) ? parsed.theme as ThemeChoice : 'system';
    const textSize: TextSize = parsed.textSize && ['sm', 'md', 'lg'].includes(parsed.textSize) ? parsed.textSize as TextSize : 'md';
    return { theme, textSize };
  } catch {
    return { theme: 'system', textSize: 'md' };
  }
}

export function AppearanceControl() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>('system');
  const [textSize, setTextSize] = useState<TextSize>('md');
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const stored = readStored();
    setTheme(stored.theme);
    setTextSize(stored.textSize);
    applyAppearance(stored.theme, stored.textSize);
    function onStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEY) return;
      const next = readStored();
      setTheme(next.theme);
      setTextSize(next.textSize);
      applyAppearance(next.theme, next.textSize);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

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

  function update(nextTheme: ThemeChoice, nextSize: TextSize) {
    setTheme(nextTheme);
    setTextSize(nextSize);
    applyAppearance(nextTheme, nextSize);
    try {
      if (nextTheme === 'system' && nextSize === 'md') localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: nextTheme, textSize: nextSize }));
    } catch { /* Appearance still applies for the open session if storage is blocked. */ }
  }

  return (
    <div ref={wrapRef} className="topbar-actions">
      <button
        ref={triggerRef}
        type="button"
        className="aa-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Reading appearance and text size"
        onClick={() => setOpen(value => !value)}
      >
        <span aria-hidden="true">Aa</span>
      </button>
      {open && (
        <div id={panelId} className="aa-popover" role="dialog" aria-label="Reading appearance">
          <div className="aa-group">
            <p className="aa-label">Text size</p>
            <div className="aa-size-row" role="group" aria-label="Text size">
              {([
                { id: 'sm', label: 'Small', sample: 'A', size: 13 },
                { id: 'md', label: 'Medium', sample: 'A', size: 16 },
                { id: 'lg', label: 'Large', sample: 'A', size: 20 },
              ] as const).map(option => (
                <button
                  key={option.id}
                  type="button"
                  className="aa-size-btn"
                  aria-label={option.label}
                  aria-pressed={textSize === option.id}
                  onClick={() => update(theme, option.id)}
                >
                  <span style={{ fontSize: option.size }} aria-hidden="true">{option.sample}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="aa-group">
            <p className="aa-label">Paper &amp; theme</p>
            <div className="aa-theme-grid" role="group" aria-label="Color theme">
              {([
                { id: 'system', label: 'System', swatch: 'swatch-system' },
                { id: 'light', label: 'Light', swatch: 'swatch-light' },
                { id: 'sepia', label: 'Sepia', swatch: 'swatch-sepia' },
                { id: 'dark', label: 'Dark', swatch: 'swatch-dark' },
              ] as const).map(option => (
                <button
                  key={option.id}
                  type="button"
                  className="aa-theme-btn"
                  aria-pressed={theme === option.id}
                  onClick={() => update(option.id, textSize)}
                >
                  <span className={`swatch ${option.swatch}`} aria-hidden="true" />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
