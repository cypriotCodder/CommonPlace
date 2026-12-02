import { test, expect, type Page } from '@playwright/test';
import { cards } from '../../lib/content';
import type { StudyAction, StudySnapshot } from '../../lib/study-types';

function snapshot(): StudySnapshot {
  return {
    prototypeImported: true,
    notes: '',
    read: false,
    practice: false,
    cards: cards.map(card => ({ ...card, kind: 'curated', source: null, due: true, dueAt: null, confident: false })),
  };
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.app-shell')).toBeVisible();
}

async function navigate(page: Page, name: 'Library' | 'AI Workspace' | 'Study') {
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: name === 'Study' ? /^Study/ : name, exact: name !== 'Study' }).click();
}

async function openStudyTab(page: Page, name: 'Reading & Notes' | 'Practice' | 'Review Queue') {
  const tabs = page.getByRole('tablist', { name: 'Study mode' });
  await tabs.getByRole('tab', { name: name === 'Review Queue' ? /^Review Queue/ : name, exact: name !== 'Review Queue' }).click();
}

test('prototype data imports once and its browser copy stays available', async ({ page }) => {
  let state = { ...snapshot(), prototypeImported: false };
  const imported: StudyAction[] = [];
  const legacy = { notes: 'A prototype note', read: true, confident: [0] };
  await page.addInitScript(value => localStorage.setItem('commonplace-study-v1', JSON.stringify(value)), legacy);
  await page.route('**/api/study', async route => {
    if (route.request().method() === 'POST') {
      const action = route.request().postDataJSON() as StudyAction;
      imported.push(action);
      expect(action).toEqual({ type: 'import', data: legacy });
      state = { ...state, prototypeImported: true, notes: legacy.notes, read: true };
    }
    await route.fulfill({ json: state });
  });
  await open(page);
  await expect(page.getByLabel('Your notes on indexing')).toHaveValue(legacy.notes);
  expect(await page.evaluate(() => localStorage.getItem('commonplace-study-v1'))).toBe(JSON.stringify(legacy));
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  expect(imported).toHaveLength(1);
});

test('load failure preserves browser data and blocks study actions', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('commonplace-study-v1', 'browser copy to recover'));
  await page.route('**/api/study', route => route.fulfill({ status: 500, json: { error: 'Unavailable' } }));
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toContainText('Could not load or import your study data.');
  await expect(page.locator('.app-shell')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('commonplace-study-v1'))).toBe('browser copy to recover');
});

test('late note saves preserve newer edits, navigation state, and unload protection', async ({ page }) => {
  const state = snapshot();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = [];
  await page.route('**/api/study', async route => {
    const action = route.request().postDataJSON() as StudyAction | null;
    if (action?.type === 'notes') {
      writes.push(action.notes);
      if (writes.length === 1) await held;
      state.notes = action.notes;
    }
    if (action?.type === 'read') state.read = true;
    await route.fulfill({ json: state });
  });
  await open(page);
  const notes = page.getByLabel('Your notes on indexing');
  await notes.fill('First edit');
  await expect.poll(() => writes.length).toBe(1);
  await notes.fill('Newer edit');
  await navigate(page, 'Library');
  await navigate(page, 'Study');
  await expect(notes).toHaveValue('Newer edit');
  await expect(page.locator('#save-status')).toHaveText('Saving…');
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  release();
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  expect(writes).toEqual(['First edit', 'Newer edit']);
  await expect(notes).toHaveValue('Newer edit');
  expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false);
  await page.getByRole('button', { name: 'Mark read & try the challenge' }).click();
  await expect(page.getByRole('heading', { name: 'Which query is the strongest candidate?' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Indexing activities completed' })).toHaveAttribute('aria-valuenow', '1');
});

test('failed practice and review saves can retry without advancing', async ({ page }) => {
  const state = snapshot();
  let failPractice = true;
  let failReview = true;
  await page.route('**/api/study', async route => {
    const action = route.request().postDataJSON() as StudyAction | null;
    if (action?.type === 'practice') {
      if (failPractice) { await route.fulfill({ status: 500, json: {} }); return; }
      state.practice = true;
    }
    if (action?.type === 'review') {
      if (failReview) { await route.fulfill({ status: 500, json: {} }); return; }
      state.cards = state.cards.map(card => card.id === action.cardId ? { ...card, dueAt: Date.now() + 86_400_000, confident: true } : card);
    }
    await route.fulfill({ json: state });
  });
  await open(page);
  await openStudyTab(page, 'Practice');
  const options = page.getByRole('radiogroup', { name: 'Choose a query' }).getByRole('radio');
  await options.nth(1).click();
  await page.getByRole('button', { name: 'Check my thinking' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toHaveText('Could not save your progress. Please try again.');
  await expect(options.nth(1)).toBeEnabled();
  await expect(options.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#feedback')).toBeEmpty();
  failPractice = false;
  await page.getByRole('button', { name: 'Check my thinking' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(options.first()).toBeFocused();
  await expect(page.getByRole('button', { name: 'Check my thinking' })).toBeDisabled();

  await openStudyTab(page, 'Review Queue');
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await page.getByRole('button', { name: 'I feel confident' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toBeVisible();
  await expect(page.locator('.flash-answer')).toContainText(cards[0].a);
  await expect(page.getByRole('button', { name: 'I feel confident' })).toBeEnabled();
  failReview = false;
  await page.getByRole('button', { name: 'I feel confident' }).click();
  await expect(page.getByRole('button', { name: 'Reveal answer' })).toBeFocused();
  await expect(page.locator('.flash-question')).toHaveText(cards[1].q);
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: 'Indexing activities completed' })).toHaveAttribute('aria-valuenow', '2');
});

test('AI Workspace provider picker, preset selector, and recommender reset consent and send chosen target', async ({ page }) => {
  const bookId = '11111111-1111-4111-8111-111111111111';
  const started: unknown[] = [];
  const recommendCalls: unknown[] = [];
  await page.route('**/api/study', route => route.fulfill({ json: snapshot() }));
  await page.route('**/api/books', route => route.fulfill({
    json: [{ id: bookId, title: 'Sample Book', author: 'Author', format: 'epub', status: 'ready', progress: 1, total: 1, error: null, _count: { units: 1, passages: 0 } }],
  }));
  await page.route('**/api/ai/config', route => route.fulfill({
    json: {
      configured: true,
      destination: 'https://generativelanguage.googleapis.com',
      provider: 'Google Gemini (gemini-4-hydrogen)',
      defaultProvider: 'gemini',
      providers: [
        {
          id: 'gemini', label: 'Google Gemini', destination: 'https://generativelanguage.googleapis.com', model: 'gemini-4-hydrogen', defaultPreset: 'balanced', classifierModel: 'gemini-3.5-flash-lite',
          presets: [
            { id: 'fast', label: 'Fast & economical', model: 'gemini-3.5-flash-lite', summary: 'Lowest cost for lighter guides and quick scans.' },
            { id: 'balanced', label: 'Balanced', model: 'gemini-4-hydrogen', summary: 'Everyday balance of speed, cost, and study quality.' },
            { id: 'deep', label: 'Deep academic', model: 'gemini-4-carbon', summary: 'Strongest reasoning for dense textbooks, proofs, and nuanced tradeoffs.' },
          ],
        },
        {
          id: 'claude', label: 'Anthropic Claude', destination: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', defaultPreset: 'balanced', classifierModel: 'claude-haiku-5-5',
          presets: [
            { id: 'fast', label: 'Fast & economical', model: 'claude-haiku-5-5', summary: 'Lowest cost for lighter guides and quick scans.' },
            { id: 'balanced', label: 'Balanced', model: 'claude-sonnet-5-5', summary: 'Strong pedagogical clarity and applied scenarios.' },
            { id: 'deep', label: 'Deep academic', model: 'claude-opus-5-5', summary: 'Strongest Claude reasoning for dense academic and CS texts.' },
          ],
        },
      ],
      message: null,
    },
  }));
  await page.route('**/api/ai/recommend', async route => {
    recommendCalls.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        provider: 'claude',
        classifierModel: 'claude-haiku-5-5',
        preset: 'deep',
        recommendedModel: 'claude-opus-5-5',
        complexity: 'dense_academic',
        reason: 'Sample excerpts include formal invariants and multi-step tradeoffs.',
        sampledChars: 1200,
        excerptCount: 3,
      },
    });
  });
  await page.route('**/api/ai/preview**', route => route.fulfill({ json: { totalChunks: 1, totalCalls: 1, callsPerStep: 1, charactersPerStep: 500 } }));
  await page.route('**/api/ai/runs?**', route => route.fulfill({ json: [] }));
  await page.route('**/api/ai/runs', async route => {
    if (route.request().method() === 'POST') {
      started.push(route.request().postDataJSON());
      await route.fulfill({ status: 202, json: { id: 'crun0000000000001' } });
      return;
    }
    await route.fulfill({ json: [] });
  });
  await page.route('**/api/ai/runs/crun0000000000001', route => route.fulfill({
    json: { run: { id: 'crun0000000000001', status: 'completed', totalChunks: 1, nextChunk: 1, completed: 1, batches: 1, skipped: 0, error: null, createdAt: new Date().toISOString() }, items: [], nextCursor: null },
  }));

  await open(page);
  await navigate(page, 'AI Workspace');
  const workspace = page.locator('[data-view="workspace"]');
  const picker = workspace.getByLabel('AI provider');
  const presetPicker = workspace.getByLabel('Model preset');
  await expect(picker).toHaveValue('gemini');
  await expect(presetPicker).toHaveValue('balanced');
  const consent = workspace.getByRole('checkbox', { name: /Send this step/ });
  await expect(consent).toHaveAccessibleName(/Google Gemini \(gemini-4-hydrogen\)/);
  await consent.check();

  await picker.selectOption('claude');
  await expect(consent).not.toBeChecked();
  await expect(consent).toHaveAccessibleName(/Anthropic Claude \(claude-sonnet-5-5\)/);
  await consent.check();

  await workspace.getByRole('button', { name: 'Recommend preset for this book…' }).click();
  await workspace.getByRole('button', { name: 'Get recommendation' }).click();
  await expect.poll(() => recommendCalls.length).toBe(1);
  expect(recommendCalls[0]).toEqual({ bookId, provider: 'claude', consent: true });
  await expect(workspace.getByText(/Recommended: Deep academic \(claude-opus-5-5\)/)).toBeVisible();
  await expect(presetPicker).toHaveValue('deep');
  await expect(consent).not.toBeChecked();
  await expect(consent).toHaveAccessibleName(/Anthropic Claude \(claude-opus-5-5\)/);
  await expect(workspace.getByRole('button', { name: 'Start new book analysis' })).toBeDisabled();

  await consent.check();
  await workspace.getByRole('button', { name: 'Start new book analysis' }).click();
  await expect.poll(() => started.length).toBe(1);
  expect(started[0]).toEqual({ bookId, consent: true, provider: 'claude', preset: 'deep' });
});
