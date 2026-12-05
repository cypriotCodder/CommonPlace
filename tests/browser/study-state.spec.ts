import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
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
  await page.route('**/api/books', route => route.fulfill({ json: [] }));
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
  await page.route('**/api/books', route => route.fulfill({ json: [] }));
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
  await expect(page.getByRole('progressbar', { name: 'Starter lesson activities completed' })).toHaveAttribute('aria-valuenow', '1');
});

test('failed practice and review saves can retry without advancing', async ({ page }) => {
  const state = snapshot();
  let failPractice = true;
  let failReview = true;
  await page.route('**/api/books', route => route.fulfill({ json: [] }));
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
  await expect(page.getByRole('progressbar', { name: 'Starter lesson activities completed' })).toHaveAttribute('aria-valuenow', '2');
});

test('AI Workspace 2-stage tiered workflow curates discoveries, recommends Stage 2 preset, resets consent, and generates drafts', async ({ page }) => {
  const bookId = '11111111-1111-4111-8111-111111111111';
  const started: unknown[] = [];
  const generatedCalls: unknown[] = [];
  const selectionPatches: unknown[] = [];
  const recommendCalls: unknown[] = [];
  let runCreated = false;
  let stage2Done = false;
  let discoveries = [
    {
      id: 'cdisc000000000001',
      unitId: 'u1',
      start: 0,
      end: 36,
      quote: 'An index helps locate matching rows.',
      title: 'Index lookup efficiency',
      reason: 'Core mechanism explaining how indexes avoid full table scans.',
      priority: 'essential',
      rank: 1,
      selected: true,
      status: 'discovered',
      unit: { bookId, location: 'Section 1' },
      suggestion: null as { id: string; status: string } | null,
    },
    {
      id: 'cdisc000000000002',
      unitId: 'u1',
      start: 37,
      end: 78,
      quote: 'Extra indexes add write maintenance cost.',
      title: 'Write amplification tradeoff',
      reason: 'Important secondary cost when adding indexes.',
      priority: 'useful',
      rank: 2,
      selected: true,
      status: 'discovered',
      unit: { bookId, location: 'Section 1' },
      suggestion: null as { id: string; status: string } | null,
    },
  ];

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
  await page.route('**/api/ai/preview**', route => route.fulfill({
    json: {
      totalChunks: 8,
      totalCalls: 4,
      callsPerStep: 4,
      charactersPerStep: 20000,
      tiered: {
        discoveryCallsTotal: 2,
        discoveryCallsPerStep: 2,
        discoveryChunksPerStep: 8,
        discoveryCharsPerStep: 20000,
        ideasPerCall: 2,
        ideasPerStep: 12,
      },
    },
  }));
  await page.route('**/api/ai/runs?**', route => route.fulfill({
    json: runCreated
      ? [{
          id: 'crun0000000000001',
          mode: 'tiered',
          stage: stage2Done ? 'completed' : 'curating',
          status: stage2Done ? 'completed' : 'paused',
          totalChunks: 8,
          nextChunk: 8,
          completed: 2,
          batches: 2,
          skipped: 0,
          generated: stage2Done ? 1 : 0,
          targetCount: stage2Done ? 1 : 0,
          error: null,
          createdAt: new Date().toISOString(),
        }]
      : [],
  }));
  await page.route('**/api/ai/runs', async route => {
    if (route.request().method() === 'POST') {
      started.push(route.request().postDataJSON());
      runCreated = true;
      await route.fulfill({ status: 202, json: { id: 'crun0000000000001' } });
      return;
    }
    await route.fulfill({ json: [] });
  });
  await page.route('**/api/ai/runs/crun0000000000001/discoveries', async route => {
    const body = route.request().postDataJSON() as { action: string; discoveryId?: string; selected?: boolean; preset?: string };
    selectionPatches.push(body);
    if (body.action === 'toggle') {
      discoveries = discoveries.map(item => item.id === body.discoveryId ? { ...item, selected: Boolean(body.selected) } : item);
    } else if (body.action === 'preset' && body.preset === 'essential') {
      discoveries = discoveries.map(item => ({ ...item, selected: item.priority === 'essential' }));
    }
    const selectedCount = discoveries.filter(item => item.selected).length;
    await route.fulfill({ json: { ok: true, selectedCount, pendingSelectedCount: selectedCount } });
  });
  let draftStatus = 'draft';
  const draftActions: unknown[] = [];
  await page.route('**/api/ai/suggestions/csug0000000000001', async route => {
    const body = route.request().postDataJSON() as { action?: string };
    draftActions.push({ method: route.request().method(), ...body });
    if (body.action === 'reject') draftStatus = 'rejected';
    if (body.action === 'restore') draftStatus = 'draft';
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/ai/runs/crun0000000000001', async route => {
    if (route.request().method() === 'POST') {
      generatedCalls.push(route.request().postDataJSON());
      stage2Done = true;
      discoveries = discoveries.map(item => item.selected ? { ...item, status: 'generated', suggestion: { id: 'csug0000000000001', status: 'draft' } } : item);
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fulfill({
      json: {
        run: {
          id: 'crun0000000000001',
          mode: 'tiered',
          stage: stage2Done ? 'completed' : 'curating',
          status: stage2Done ? 'completed' : 'paused',
          totalChunks: 8,
          nextChunk: 8,
          completed: 2,
          batches: 2,
          skipped: 0,
          generated: stage2Done ? 1 : 0,
          targetCount: stage2Done ? 1 : 0,
          error: null,
          createdAt: new Date().toISOString(),
        },
        discoveries,
        items: stage2Done
          ? [{
              id: 'csug0000000000001',
              discoveryId: 'cdisc000000000001',
              unitId: 'u1',
              quote: 'An index helps locate matching rows.',
              reason: 'Core mechanism explaining how indexes avoid full table scans.',
              timeSensitive: false,
              freshnessNote: 'Freshness not checked; based on the book content.',
              status: draftStatus,
              title: 'Index lookup efficiency',
              question: 'What does an index help a query avoid?',
              answer: 'Scanning every row in a table.',
              prompt: 'Which action speeds up selective lookups?',
              choices: [
                { id: 'a', text: 'Add a targeted index.' },
                { id: 'b', text: 'Scan every row.' },
              ],
              correctChoice: 'a',
              explanation: 'A targeted index avoids full-table scans.',
              unit: { bookId, location: 'Section 1' },
            }]
          : [],
        nextCursor: null,
      },
    });
  });

  await open(page);
  await navigate(page, 'AI Workspace');
  const workspace = page.locator('[data-view="workspace"]');
  const picker = workspace.getByLabel('AI provider');
  await expect(picker).toHaveValue('gemini');

  const stage1Consent = workspace.getByRole('checkbox', { name: /Send the next .* of the book’s text/ });
  await expect(stage1Consent).toHaveAccessibleName(/Google Gemini \(gemini-3\.5-flash-lite\)/);
  await stage1Consent.check();

  // Switching provider resets Stage 1 consent and updates fast model name
  await picker.selectOption('claude');
  await expect(stage1Consent).not.toBeChecked();
  await expect(stage1Consent).toHaveAccessibleName(/Anthropic Claude \(claude-haiku-5-5\)/);
  await stage1Consent.check();
  await workspace.getByRole('button', { name: 'Find key ideas' }).click();
  await expect.poll(() => started.length).toBe(1);
  expect(started[0]).toEqual({ bookId, consent: true, mode: 'tiered', provider: 'claude' });

  // Stage 1 complete: discovered ideas appear in a scannable card grid with detail drawer
  await expect(workspace.getByRole('heading', { name: 'Discovered ideas' })).toBeVisible();
  await expect(workspace.getByText(/2 of 2 ideas selected · 0 drafts made/)).toBeVisible();

  // Clicking an idea box opens the right slide-over detail sheet and Esc closes it
  await workspace.getByRole('button', { name: /Index lookup efficiency/ }).click();
  const ideaDrawer = page.getByRole('dialog', { name: 'Idea details: Index lookup efficiency' });
  await expect(ideaDrawer).toContainText('An index helps locate matching rows.');
  await page.keyboard.press('Escape');
  await expect(ideaDrawer).toHaveCount(0);

  // Uncheck the second idea locally via PATCH
  await workspace.getByRole('checkbox', { name: 'Write amplification tradeoff' }).uncheck();
  await expect.poll(() => selectionPatches.length).toBe(1);
  expect(selectionPatches[0]).toEqual({ action: 'toggle', discoveryId: 'cdisc000000000002', selected: false });
  await expect(workspace.getByText(/1 of 2 ideas selected · 0 drafts made/)).toBeVisible();

  // Stage 2 preset selector & recommender sit right at the top Next Action card and reset consent
  const stage2Preset = workspace.getByLabel('Model for writing practice');
  await expect(stage2Preset).toHaveValue('balanced');
  const stage2Consent = workspace.getByRole('checkbox', { name: /Send 1 selected idea and the surrounding book text/ });
  await expect(stage2Consent).toHaveAccessibleName(/Anthropic Claude \(claude-sonnet-5-5\)/);
  await stage2Consent.check();

  await workspace.getByRole('button', { name: 'Suggest a model for this book…' }).click();
  await workspace.getByRole('button', { name: 'Get recommendation' }).click();
  await expect.poll(() => recommendCalls.length).toBe(1);
  expect(recommendCalls[0]).toEqual({ bookId, provider: 'claude', consent: true });
  await expect(workspace.getByText(/Recommended: Deep academic \(claude-opus-5-5\)/)).toBeVisible();
  await expect(stage2Preset).toHaveValue('deep');
  await expect(stage2Consent).not.toBeChecked();
  await expect(stage2Consent).toHaveAccessibleName(/Anthropic Claude \(claude-opus-5-5\)/);
  await expect(workspace.getByRole('button', { name: 'Make practice drafts (1)' })).toBeDisabled();

  // Confirm Stage 2 consent and generate drafts -> auto-opens Drafts grid cleanly
  await stage2Consent.check();
  await workspace.getByRole('button', { name: 'Make practice drafts (1)' }).click();
  await expect.poll(() => generatedCalls.length).toBe(1);
  expect(generatedCalls[0]).toEqual({ action: 'generate', consent: true, provider: 'claude', preset: 'deep' });
  await expect(workspace.getByRole('tab', { name: 'Drafts (1)' })).toHaveAttribute('aria-selected', 'true');
  await expect(workspace.getByRole('heading', { name: 'Drafts', exact: true })).toBeVisible();
  await expect(workspace.locator('.draft-card h3')).toHaveText('Index lookup efficiency');

  // Clicking a draft box opens the focused Draft Review Drawer
  await workspace.locator('.draft-card .ai-grid-card-trigger').click();
  const draftDrawer = page.getByRole('dialog', { name: 'Review draft: Index lookup efficiency' });
  await expect(draftDrawer).toContainText('What does an index help a query avoid?');

  // Discard sends the reject action (not an unsupported DELETE) and can be undone
  await draftDrawer.getByRole('button', { name: 'Discard' }).click();
  await expect.poll(() => draftActions).toEqual([{ method: 'POST', action: 'reject' }]);
  const discardedDrawer = page.getByRole('dialog', { name: 'Review draft: Index lookup efficiency' });
  await expect(discardedDrawer.getByRole('status')).toContainText('Discarded');
  await discardedDrawer.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => draftActions.length).toBe(2);
  expect(draftActions[1]).toEqual({ method: 'POST', action: 'restore' });
  await expect(page.getByRole('dialog', { name: 'Review draft: Index lookup efficiency' }).getByRole('button', { name: /Accept practice and review material/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(draftDrawer).toHaveCount(0);

  // Verify WCAG 2.2 AA accessibility and 320px narrow reflow with discoveries & drafts rendered
  const axeResult = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axeResult.violations).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('Study tab scopes to 1, 2, or all books across digest, chapter reader, per-book notes, practice, and review', async ({ page }) => {
  const bookA = '11111111-1111-4111-8111-111111111111';
  const bookB = '22222222-2222-4222-8222-222222222222';
  const bookC = '33333333-3333-4333-8333-333333333333';
  const bookNoteWrites: { bookId: string; notes: string }[] = [];
  const positionWrites: { bookId: string; unitId: string }[] = [];

  const state: StudySnapshot = {
    prototypeImported: true,
    notes: 'Starter indexing note',
    bookNotes: {
      [bookA]: 'Initial note on Philosophy',
      [bookB]: 'Initial note on Vibe Coding',
    },
    read: false,
    practice: false,
    cards: [
      ...cards.map(card => ({ ...card, kind: 'curated' as const, source: null, due: true, dueAt: null, confident: false })),
      {
        id: 'book-review:matA',
        q: 'What makes a software module deep?',
        a: 'A simple interface hiding rich functionality.',
        kind: 'book',
        due: true,
        dueAt: null,
        confident: false,
        source: {
          bookId: bookA,
          unitId: 'uA2',
          title: 'Philosophy of Software Design',
          author: 'John Ousterhout',
          location: 'Chapter 4',
          quote: 'Deep modules hide complexity behind simple interfaces.',
          topic: 'Deep modules',
          freshnessNote: 'Freshness not checked.',
          verifiedSource: null,
          checkedAt: null,
        },
      },
      {
        id: 'book-review:matB',
        q: 'Why keep tight verification loops when vibe coding?',
        a: 'Fast checks catch drift before complexity compounds.',
        kind: 'book',
        due: true,
        dueAt: null,
        confident: false,
        source: {
          bookId: bookB,
          title: 'Vibe Coding',
          author: 'Gene Kim',
          location: 'Chapter 2',
          quote: 'Tight verification loops keep generated code grounded in real behavior.',
          topic: 'Verification loops',
          freshnessNote: 'Freshness not checked.',
          verifiedSource: null,
          checkedAt: null,
        },
      },
    ],
  };

  const allPassages = [
    {
      id: 'cpass000000000001',
      bookId: bookA,
      unitId: 'uA1',
      title: 'Philosophy of Software Design',
      author: 'John Ousterhout',
      location: 'Chapter 4',
      quote: 'Complexity is anything related to the structure of a software system that makes it hard to understand.',
    },
    {
      id: 'cpass000000000002',
      bookId: bookB,
      unitId: 'uB1',
      title: 'Vibe Coding',
      author: 'Gene Kim',
      location: 'Chapter 2',
      quote: 'Small, reversible steps make AI-assisted changes easy to inspect.',
    },
  ];

  const allMaterials = [
    {
      id: 'matA',
      title: 'Deep modules',
      topic: 'Architecture',
      timeSensitive: false,
      freshnessNote: 'Freshness not checked.',
      verifiedSource: null,
      checkedAt: null,
      question: 'What makes a software module deep?',
      answer: 'A simple interface hiding rich functionality.',
      prompt: 'Which API design creates a deeper module?',
      choices: [
        { id: 'a', text: 'Expose one cohesive method that handles common defaults.' },
        { id: 'b', text: 'Split one operation across five shallow pass-through wrappers.' },
      ],
      passage: {
        id: 'cpassmat000000001',
        bookId: bookA,
        title: 'Philosophy of Software Design',
        author: 'John Ousterhout',
        location: 'Chapter 4',
        quote: 'The best modules are deep: they have a simple interface yet provide powerful functionality.',
      },
    },
    {
      id: 'matB',
      title: 'Verification loops',
      topic: 'Workflow',
      timeSensitive: false,
      freshnessNote: 'Freshness not checked.',
      verifiedSource: null,
      checkedAt: null,
      question: 'Why keep tight verification loops when vibe coding?',
      answer: 'Fast checks catch drift before complexity compounds.',
      prompt: 'When should you run automated checks during AI-assisted coding?',
      choices: [
        { id: 'a', text: 'After each small, focused change.' },
        { id: 'b', text: 'Only at the very end of the week.' },
      ],
      passage: {
        id: 'cpassmat000000002',
        bookId: bookB,
        title: 'Vibe Coding',
        author: 'Gene Kim',
        location: 'Chapter 2',
        quote: 'Tight verification loops keep generated code grounded in real behavior.',
      },
    },
  ];

  await page.route('**/api/study', async route => {
    const action = route.request().postDataJSON() as StudyAction | null;
    if (action?.type === 'book-notes') {
      bookNoteWrites.push({ bookId: action.bookId, notes: action.notes });
      state.bookNotes = { ...(state.bookNotes ?? {}), [action.bookId]: action.notes };
    }
    await route.fulfill({ json: state });
  });
  await page.route('**/api/books', route => route.fulfill({
    json: [
      {
        id: bookA,
        title: 'Philosophy of Software Design',
        author: 'John Ousterhout',
        format: 'epub',
        status: 'ready',
        progress: 2,
        total: 2,
        error: null,
        lastUnitId: positionWrites.at(-1)?.unitId ?? null,
        lastLocation: positionWrites.at(-1)?.unitId === 'uA2' ? 'Chapter 4: Deep Modules' : null,
        lastOrdinal: positionWrites.at(-1)?.unitId === 'uA2' ? 1 : null,
        acceptedCount: 1,
        latestAiRun: { status: 'completed', stage: 'completed', scannedChunks: 2, totalChunks: 2, discoveriesCount: 2, draftsCount: 1 },
        _count: { units: 2, passages: 2 },
      },
      { id: bookB, title: 'Vibe Coding', author: 'Gene Kim', format: 'epub', status: 'ready', progress: 1, total: 1, error: null, _count: { units: 1, passages: 2 } },
      { id: bookC, title: 'Clean Systems', author: 'A. Writer', format: 'pdf', status: 'ready', progress: 1, total: 1, error: null, _count: { units: 1, passages: 0 } },
    ],
  }));
  await page.route(`**/api/books/${bookA}/position`, async route => {
    const body = route.request().postDataJSON() as { unitId: string };
    positionWrites.push({ bookId: bookA, unitId: body.unitId });
    await route.fulfill({ json: { ok: true, lastUnitId: body.unitId } });
  });
  await page.route(`**/api/books/${bookA}/units`, route => route.fulfill({
    json: [
      { id: 'uA1', ordinal: 0, location: 'Chapter 1: Complexity' },
      { id: 'uA2', ordinal: 1, location: 'Chapter 4: Deep Modules' },
    ],
  }));
  await page.route(`**/api/books/${bookA}/units/uA1`, route => route.fulfill({
    json: { id: 'uA1', bookId: bookA, location: 'Chapter 1: Complexity', text: 'Chapter one explores how complexity accumulates in software.\n\nReducing cognitive load is the core goal.' },
  }));
  await page.route(`**/api/books/${bookA}/units/uA2`, route => route.fulfill({
    json: {
      id: 'uA2',
      bookId: bookA,
      location: 'Chapter 4: Deep Modules',
      text: 'Deep modules hide complexity behind simple interfaces.\n\nShallow pass-through methods add indirection without pulling their weight.',
    },
  }));
  await page.route(`**/api/books/${bookA}/guide`, route => route.fulfill({
    json: {
      bookId: bookA,
      runId: 'crun0000000000099',
      runMode: 'tiered',
      runStage: 'completed',
      runStatus: 'completed',
      scannedChunks: 2,
      totalChunks: 2,
      items: [
        {
          id: 'disc:d1',
          source: 'discovery',
          unitId: 'uA2',
          start: 0,
          end: 54,
          quote: 'Deep modules hide complexity behind simple interfaces.',
          title: 'Deep modules',
          reason: 'Central design principle for managing software complexity.',
          priority: 'essential',
          rank: 1,
          selected: true,
          accepted: true,
          materialId: 'matA',
        },
        {
          id: 'disc:d2',
          source: 'discovery',
          unitId: 'uA2',
          start: 56,
          end: 129,
          quote: 'Shallow pass-through methods add indirection without pulling their weight.',
          title: 'Avoid shallow wrappers',
          reason: 'Shows the main anti-pattern to watch for during code review.',
          priority: 'useful',
          rank: 2,
          selected: false,
          accepted: false,
          materialId: null,
        },
      ],
    },
  }));
  await page.route('**/api/materials', route => route.fulfill({ json: allMaterials }));
  await page.route('**/api/passages**', route => {
    const url = new URL(route.request().url());
    const bookIds = url.searchParams.get('bookIds')?.split(',').filter(Boolean) ?? [];
    const items = bookIds.length > 0 ? allPassages.filter(item => bookIds.includes(item.bookId)) : allPassages;
    return route.fulfill({ json: { items, nextCursor: null } });
  });

  await open(page);

  // When books exist, Study defaults to All books and tucks Database indexing starter away
  // Scope lives behind one summary trigger instead of a row of chips.
  const scopeTrigger = page.getByRole('button', { name: /^Studying:/ });
  await expect(scopeTrigger).toHaveText(/All books \(3\)/);
  await scopeTrigger.click();
  await expect(scopeTrigger).toHaveAttribute('aria-expanded', 'true');
  const scopeGroup = page.getByRole('group', { name: 'Choose books to study' });
  await expect(scopeGroup.getByRole('button', { name: 'All books (3)' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Starter: Database indexing/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: 'Understanding indexes' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Review Queue (2)' })).toBeVisible();

  // Select 1 book (Philosophy of Software Design): Digest, Reader, per-book Notes, Practice, and Review scope to it
  const readingPanel = page.getByRole('tabpanel', { name: 'Reading & Notes' });
  await scopeGroup.getByRole('button', { name: /Philosophy of Software Design/ }).click();
  await page.keyboard.press('Escape');
  await expect(scopeGroup).toHaveCount(0);
  await expect(scopeTrigger).toBeFocused();
  await expect(scopeTrigger).toHaveText(/Philosophy of Software Design/);
  await expect(readingPanel.getByRole('heading', { name: 'Philosophy of Software Design', level: 2 })).toBeVisible();
  await expect(readingPanel.getByRole('heading', { name: 'Deep modules' })).toBeVisible();
  await expect(readingPanel.getByText('Verification loops')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Review Queue (1)' })).toBeVisible();

  // Per-book notes save directly to Book A
  const bookANotes = readingPanel.getByLabel('Your notes on Philosophy of Software Design');
  await expect(bookANotes).toHaveValue('Initial note on Philosophy');
  await bookANotes.fill('Updated note on Philosophy');
  await expect.poll(() => bookNoteWrites.length).toBe(1);
  expect(bookNoteWrites[0]).toEqual({ bookId: bookA, notes: 'Updated note on Philosophy' });

  // Open the dedicated full-focus book reader from the Study header
  await page.locator('.study-topbar').getByRole('button', { name: 'Read book', exact: true }).click();
  const reader = page.locator('[data-view="reader"]');
  await expect(reader).toBeVisible();
  await expect(page.locator('.app-sidebar')).toHaveCount(0);
  await expect(reader.getByRole('heading', { name: 'Chapter 1: Complexity', level: 1 })).toBeVisible();
  await expect(reader.locator('.book-page-prose').getByText('Reducing cognitive load is the core goal.')).toBeVisible();
  await expect(reader.getByText(/No key ideas flagged in this section/)).toBeVisible();

  // Left slide-over Chapters drawer marks key chapters and filters to Key (1), Esc closes it
  await reader.getByRole('button', { name: 'Contents' }).click();
  const chaptersDrawer = page.getByRole('dialog', { name: 'Contents' });
  await expect(chaptersDrawer).toBeVisible();
  const tocFilter = chaptersDrawer.getByRole('group', { name: 'Filter sections' });
  await tocFilter.getByRole('button', { name: 'Key (1)' }).click();
  await expect(chaptersDrawer.locator('.toc-btn')).toHaveCount(1);
  await expect(chaptersDrawer.locator('.toc-btn')).toContainText('1 essential');
  await expect(chaptersDrawer.locator('.toc-btn')).toContainText('1 useful');
  await page.keyboard.press('Escape');
  await expect(chaptersDrawer).toHaveCount(0);

  // Jump straight to the next key section via the quiet inline note
  await reader.getByRole('button', { name: /Next key section/ }).click();
  await expect(reader.getByRole('heading', { name: 'Chapter 4: Deep Modules', level: 1 })).toBeVisible();

  // Chapter guide stays quietly collapsed as a pill until opened
  const guidePill = reader.locator('details.reader-guide-pill');
  await expect(guidePill).not.toHaveAttribute('open', '');
  await guidePill.locator('summary.reader-guide-pill-trigger').click();
  await expect(guidePill).toContainText('Central design principle for managing software complexity.');
  await expect(guidePill).toContainText('Avoid shallow wrappers');

  // Inline highlights wrap exact passages and open the why-it-matters callout on click
  const essentialMark = reader.locator('mark.reader-mark.mark-essential');
  await expect(essentialMark).toHaveText('Deep modules hide complexity behind simple interfaces.');
  await essentialMark.click();
  await expect(reader.getByRole('region', { name: 'Reading note for Deep modules' })).toContainText('Central design principle for managing software complexity.');

  // Highlights can be toggled off and back on cleanly
  await reader.getByRole('button', { name: 'Highlights' }).click();
  await expect(reader.locator('mark.reader-mark')).toHaveCount(0);
  await expect(reader.locator('.book-page-prose').getByText('Deep modules hide complexity behind simple interfaces.')).toBeVisible();
  await reader.getByRole('button', { name: 'Highlights' }).click();
  await expect(reader.locator('mark.reader-mark.mark-essential')).toBeVisible();

  // Right slide-over Notes drawer shows the book's persistent notebook and dismisses on Esc
  await reader.getByRole('button', { name: 'Notes' }).click();
  const notesDrawer = page.getByRole('dialog', { name: 'Notes for Philosophy of Software Design' });
  await expect(notesDrawer.getByLabel('Your notes on Philosophy of Software Design')).toHaveValue('Updated note on Philosophy');
  await page.keyboard.press('Escape');
  await expect(notesDrawer).toHaveCount(0);

  // WCAG 2.2 AA & 320px narrow reflow check inside full-focus Book Reader
  const readerAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(readerAxe.violations).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.setViewportSize({ width: 1280, height: 850 });

  // Return cleanly to Study via browser Back button, and verify position was persisted
  await expect.poll(() => positionWrites.some(entry => entry.unitId === 'uA2')).toBe(true);
  await page.goBack();
  await expect(page.locator('.app-shell')).toBeVisible();

  // Practice & Review Queue show only Book A (no starter unless toggled)
  await openStudyTab(page, 'Practice');
  const practicePanel = page.getByRole('tabpanel', { name: 'Practice' });
  await expect(practicePanel.getByRole('heading', { name: 'Which query is the strongest candidate?' })).toHaveCount(0);
  await expect(practicePanel.getByRole('heading', { name: 'Deep modules' })).toBeVisible();

  await openStudyTab(page, 'Review Queue');
  const reviewPanel = page.getByRole('tabpanel', { name: 'Review queue' });
  await expect(reviewPanel.locator('.flash-question')).toHaveText('What makes a software module deep?');

  // Deep-link from Review card ("Read in book") jumps directly to Chapter 4 with the passage highlight open
  await reviewPanel.getByRole('button', { name: 'Read in book' }).click();
  await expect(reader.getByRole('heading', { name: 'Chapter 4: Deep Modules', level: 1 })).toBeVisible();
  await expect(reader.getByRole('region', { name: 'Reading note for Deep modules' })).toBeVisible();
  await reader.getByRole('button', { name: 'Back to Study', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  // Library shows at-a-glance status pills and Continue reading as primary action
  await navigate(page, 'Library');
  // Each book on the shelf gets its own cloth colour (no two covers share one while fewer than six books exist).
  const cloths = await page.locator('.shelf-grid .book-cover').evaluateAll(nodes =>
    nodes.map(node => Array.from(node.classList).find(name => name.startsWith('cloth-'))));
  expect(cloths.length).toBeGreaterThan(1);
  expect(new Set(cloths).size).toBe(cloths.length);
  await page.locator('.shelf-grid').getByRole('button', { name: /Philosophy of Software Design/ }).click();
  await expect(page.getByRole('button', { name: 'Continue reading' })).toBeVisible();
  await expect(page.getByLabel('Book progress summary')).toContainText('2 ideas found');
  await expect(page.getByLabel('Book progress summary')).toContainText('1 accepted idea');
  await page.getByRole('button', { name: 'Close book details' }).click();
  await navigate(page, 'Study');

  // Toggle a second book (Vibe Coding) ON -> now studying 2 of 3 books together
  await scopeTrigger.click();
  await scopeGroup.getByRole('button', { name: /Vibe Coding/ }).click();
  await expect(page.getByRole('tab', { name: 'Review Queue (2)' })).toBeVisible();
  await openStudyTab(page, 'Practice');
  await expect(practicePanel.getByText('Challenge 1 of 2')).toBeVisible();
  await practicePanel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(practicePanel.getByRole('heading', { name: 'Verification loops' })).toBeVisible();

  // Toggle Starter: Database indexing ON -> starter cards & curated scenario appear
  await scopeTrigger.click();
  await page.getByRole('button', { name: /Starter: Database indexing/ }).click();
  await expect(scopeTrigger).toHaveText(/2 books \+ starter/);
  await page.keyboard.press('Escape');
  await expect(practicePanel.getByRole('heading', { name: 'Which query is the strongest candidate?' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Review Queue (5)' })).toBeVisible();

  // Accessibility & 320px narrow reflow check
  await openStudyTab(page, 'Reading & Notes');
  const studyAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(studyAxe.violations).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('direct on-page Book Reader highlighting, mark chapters read, Quick Switcher, and Review shortcuts work cleanly', async ({ page }) => {
  const bookId = '44444444-4444-4444-8444-444444444444';
  const ch1Text = 'Complexity is anything related to the structure of a software system.\n\nDeep modules provide simple interfaces that conceal powerful functionality.';
  const ch2Text = 'Comments should describe things that are not obvious from the code itself.';

  const unitsState: { id: string; ordinal: number; location: string; text: string; readAt: string | null }[] = [
    { id: 'u-read-1', ordinal: 0, location: 'Chapter 1: Nature of Complexity', text: ch1Text, readAt: null },
    { id: 'u-read-2', ordinal: 1, location: 'Chapter 2: Comments', text: ch2Text, readAt: null },
  ];
  const savedPassages: { id: string; unitId: string; start: number; end: number; quote: string; title: string; author: string; location: string; bookId: string }[] = [];
  const bookNotes: Record<string, string> = { [bookId]: 'Initial reading notes' };
  const reviewOutcomes: { cardId: string; outcome: string }[] = [];
  const reviewUndos: { cardId: string; previousDueAt: number | null }[] = [];
  const cardState = [
    { id: 'book-review:m1', q: 'Why do deep modules lower cognitive load?', a: 'They hide complex details behind a simple interface.', kind: 'book',
      due: true, dueAt: null as number | null, confident: false,
      source: { bookId, unitId: 'u-read-1', title: 'Software Design', author: 'J. Ousterhout', location: 'Chapter 1: Nature of Complexity',
        quote: 'Deep modules provide simple interfaces that conceal powerful functionality.', topic: 'Deep modules',
        freshnessNote: 'Based on book content.', verifiedSource: null, checkedAt: null } },
    { id: 'book-review:m2', q: 'What should good comments explain?', a: 'Non-obvious design intent and interface abstractions.', kind: 'book',
      due: true, dueAt: null as number | null, confident: false,
      source: { bookId, unitId: 'u-read-2', title: 'Software Design', author: 'J. Ousterhout', location: 'Chapter 2: Comments',
        quote: ch2Text, topic: 'Comments',
        freshnessNote: 'Based on book content.', verifiedSource: null, checkedAt: null } },
  ];

  await page.route('**/api/study', async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { type: string; bookId?: string; notes?: string; cardId?: string; outcome?: string; previousDueAt?: number | null };
      if (body.type === 'review-undo' && body.cardId) {
        reviewUndos.push({ cardId: body.cardId, previousDueAt: body.previousDueAt ?? null });
        const target = cardState.find(c => c.id === body.cardId);
        if (target) { target.confident = false; target.due = true; target.dueAt = body.previousDueAt ?? null; }
      } else if (body.type === 'book-notes' && body.bookId) {
        bookNotes[body.bookId] = body.notes ?? '';
      } else if (body.type === 'review' && body.cardId && body.outcome) {
        reviewOutcomes.push({ cardId: body.cardId, outcome: body.outcome });
        const target = cardState.find(c => c.id === body.cardId);
        if (target && body.outcome === 'confident') {
          target.confident = true;
          target.due = false;
          target.dueAt = Date.now() + 86_400_000;
        }
      }
    }
    await route.fulfill({
      json: {
        notes: '',
        bookNotes,
        read: false,
        practice: false,
        lastChoice: null,
        prototypeImported: true,
        cards: cardState,
      },
    });
  });

  await page.route('**/api/books', route => route.fulfill({
    json: [{
      id: bookId,
      title: 'Software Design',
      author: 'J. Ousterhout',
      format: 'epub',
      status: 'ready',
      progress: 2,
      total: 2,
      error: null,
      lastUnitId: 'u-read-1',
      lastLocation: 'Chapter 1: Nature of Complexity',
      lastOrdinal: 0,
      readUnitsCount: unitsState.filter(u => Boolean(u.readAt)).length,
      acceptedCount: 2,
      latestAiRun: null,
      _count: { units: 2, passages: savedPassages.length },
    }],
  }));
  await page.route(`**/api/books/${bookId}/position`, route => route.fulfill({ json: { ok: true } }));
  await page.route(`**/api/books/${bookId}/units`, route => route.fulfill({
    json: unitsState.map(({ id, ordinal, location, readAt }) => ({ id, ordinal, location, readAt })),
  }));
  let failNextReadPatch = true;
  await page.route(`**/api/books/${bookId}/units/*`, async route => {
    const unitId = route.request().url().split('/').pop()!;
    const unit = unitsState.find(u => u.id === unitId);
    if (!unit) {
      await route.fulfill({ status: 404, json: { error: 'Not found' } });
      return;
    }
    if (route.request().method() === 'PATCH') {
      if (failNextReadPatch) {
        failNextReadPatch = false;
        await route.fulfill({ status: 500, json: { error: 'internal' } });
        return;
      }
      const body = route.request().postDataJSON() as { read: boolean };
      unit.readAt = body.read ? new Date().toISOString() : null;
      await route.fulfill({ json: { id: unit.id, readAt: unit.readAt } });
      return;
    }
    await route.fulfill({ json: { id: unit.id, bookId, location: unit.location, text: unit.text, readAt: unit.readAt } });
  });
  await page.route(`**/api/books/${bookId}/guide`, route => route.fulfill({
    json: {
      bookId,
      runId: null,
      runMode: null,
      runStage: null,
      runStatus: null,
      scannedChunks: 0,
      totalChunks: 0,
      items: savedPassages.map((p, idx) => ({
        id: `passage:${p.id}`,
        source: 'passage',
        unitId: p.unitId,
        start: p.start,
        end: p.end,
        quote: p.quote,
        title: 'Saved passage',
        reason: `Saved from ${p.location}.`,
        priority: 'saved',
        rank: 1000 + idx,
        selected: true,
        accepted: false,
        materialId: null,
      })),
    },
  }));
  await page.route('**/api/passages**', async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { unitId: string; start: number; end: number; quote: string; title: string; author: string; location: string };
      const unit = unitsState.find(u => u.id === body.unitId)!;
      expect(unit.text.slice(body.start, body.end)).toBe(body.quote);
      const created = { id: `cpass${savedPassages.length + 1}0000000000`, bookId, ...body };
      savedPassages.push(created);
      await route.fulfill({ status: 201, json: created });
      return;
    }
    await route.fulfill({ json: { items: savedPassages, nextCursor: null } });
  });
  await page.route('**/api/materials', route => route.fulfill({ json: [] }));

  await open(page);
  await page.locator('.study-topbar').getByRole('button', { name: 'Continue reading', exact: true }).click();
  const reader = page.locator('[data-view="reader"]');
  await expect(reader.getByRole('heading', { name: 'Chapter 1: Nature of Complexity', level: 1 })).toBeVisible();

  // Reader prose is set in the reading serif and follows the Aa text size (regression: it inherited the UI sans).
  const proseType = () => reader.locator('.book-page-prose p.prose').first().evaluate(node => {
    const style = getComputedStyle(node);
    return { family: style.fontFamily, size: style.fontSize };
  });
  const defaultType = await proseType();
  expect(defaultType.family).toMatch(/New York|Iowan Old Style|Charter|Georgia|serif$/);
  expect(defaultType.family).not.toMatch(/system-ui|-apple-system|sans-serif/);
  await reader.getByRole('button', { name: 'Reading appearance and text size' }).click();
  await page.getByRole('button', { name: 'Large', exact: true }).click();
  await expect.poll(async () => (await proseType()).size).toBe('20px');
  await page.getByRole('button', { name: 'Small', exact: true }).click();
  await expect.poll(async () => (await proseType()).size).toBe('16px');
  await page.getByRole('button', { name: 'Medium', exact: true }).click();
  await expect.poll(async () => (await proseType()).size).toBe(defaultType.size);
  await page.keyboard.press('Escape');

  // One navigation row: chapter turning lives only in the footer.
  await expect(reader.getByRole('navigation', { name: 'Section navigation' })).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Previous chapter' })).toHaveCount(0);

  // 1. Direct on-page text selection shows floating toolbar -> Save passage persists exact offsets & highlights
  await page.evaluate(() => {
    const span = document.querySelector<HTMLElement>('.book-page-prose span[data-seg-start]');
    if (!span || !span.firstChild) throw new Error('Missing prose span');
    const text = span.firstChild.textContent ?? '';
    const start = text.indexOf('Complexity is anything');
    const end = start + 'Complexity is anything'.length;
    const range = document.createRange();
    range.setStart(span.firstChild, start);
    range.setEnd(span.firstChild, end);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });

  const selectionToolbar = page.getByRole('toolbar', { name: 'Selection actions' });
  await expect(selectionToolbar).toBeVisible();
  const toolbarAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(toolbarAxe.violations).toEqual([]);

  await selectionToolbar.getByRole('button', { name: 'Save passage' }).click();
  await expect.poll(() => savedPassages.length).toBe(1);
  expect(savedPassages[0].quote).toBe('Complexity is anything');
  await expect(reader.locator('mark.reader-mark.mark-saved')).toHaveText('Complexity is anything');

  // 2. Direct on-page text selection -> Add to notes opens Notes drawer with formatted quote appended
  await page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll<HTMLElement>('.book-page-prose [data-seg-start]'));
    const target = spans.find(el => (el.textContent ?? '').includes('Deep modules provide simple interfaces'));
    if (!target || !target.firstChild) throw new Error('Missing target paragraph');
    const text = target.firstChild.textContent ?? '';
    const phrase = 'Deep modules provide simple interfaces';
    const start = text.indexOf(phrase);
    const range = document.createRange();
    range.setStart(target.firstChild, start);
    range.setEnd(target.firstChild, start + phrase.length);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect(selectionToolbar).toBeVisible();
  await selectionToolbar.getByRole('button', { name: 'Add to notes' }).click();
  const notesDrawer = page.getByRole('dialog', { name: 'Notes for Software Design' });
  await expect(notesDrawer).toBeVisible();
  await expect(notesDrawer.getByLabel('Your notes on Software Design')).toHaveValue(/Initial reading notes[\s\S]*> Deep modules provide simple interfaces[\s\S]*Chapter 1: Nature of Complexity/);
  await page.keyboard.press('Escape');
  await expect(notesDrawer).toHaveCount(0);

  // 3. Mark chapters read persists and updates Chapters drawer & Library progress strip
  const markReadBtn = reader.getByRole('button', { name: 'Mark read', exact: true });
  // A failed save says what happened and what to do; the control stays usable.
  await markReadBtn.click();
  await expect(reader.getByRole('alert')).toContainText('try again, and restart Commonplace if it keeps happening');
  await expect(markReadBtn).toBeEnabled();
  await markReadBtn.click();
  await expect(reader.getByRole('button', { name: 'Read', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(reader.locator('.reader-read-notice')).toContainText('Marked "Chapter 1: Nature of Complexity" as read.');
  await expect(reader.locator('.reader-read-notice').getByRole('button', { name: 'Undo' })).toBeVisible();
  await reader.getByRole('button', { name: 'Contents' }).click();
  const chaptersDrawer = page.getByRole('dialog', { name: 'Contents' });
  await expect(chaptersDrawer).toContainText('2 sections · 1 read');
  await expect(chaptersDrawer.locator('.toc-read-mark')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // ←/→ turn chapters from the page
  await page.keyboard.press('ArrowRight');
  await expect(reader.getByRole('heading', { name: 'Chapter 2: Comments', level: 1 })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(reader.getByRole('heading', { name: 'Chapter 1: Nature of Complexity', level: 1 })).toBeVisible();

  // 4. Quick Switcher (Ctrl+K) opens native <dialog>, passes axe, filters chapters & destinations, and jumps cleanly
  await page.keyboard.press('Control+k');
  const switcher = page.getByRole('dialog', { name: 'Quick switcher' });
  await expect(switcher).toBeVisible();
  const switcherInput = switcher.getByRole('searchbox', { name: /Jump to book, section, or destination/ });
  await expect(switcherInput).toBeFocused();
  const switcherAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(switcherAxe.violations).toEqual([]);

  await switcherInput.fill('Comments');
  await page.keyboard.press('Enter');
  await expect(switcher).toBeHidden();
  await expect(reader.getByRole('heading', { name: 'Chapter 2: Comments', level: 1 })).toBeVisible();

  // Jump via Quick Switcher straight to Review Queue
  await page.keyboard.press('Control+k');
  await expect(switcher).toBeVisible();
  await switcherInput.fill('Review Queue');
  await page.keyboard.press('Enter');
  await expect(switcher).toBeHidden();

  // Study tabs follow the ARIA tabs keyboard model
  const reviewTab = page.getByRole('tab', { name: /Review Queue/ });
  await reviewTab.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Practice' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Practice' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(reviewTab).toHaveAttribute('aria-selected', 'true');

  // 5. Review Queue keyboard shortcuts: Space reveal -> 1 Review again -> Space reveal -> 2 I feel confident
  const reviewPanel = page.getByRole('tabpanel', { name: 'Review queue' });
  await expect(reviewPanel.locator('.flash-question')).toHaveText('Why do deep modules lower cognitive load?');
  await page.locator('#main-content').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Space');
  await expect(reviewPanel.locator('.flash-answer')).toBeVisible();
  await page.keyboard.press('1');
  await expect.poll(() => reviewOutcomes.length).toBe(1);
  expect(reviewOutcomes[0]).toEqual({ cardId: 'book-review:m1', outcome: 'again' });
  await expect(reviewPanel.locator('.flash-question')).toHaveText('What should good comments explain?');

  // Focus is moved to Reveal button after submitting; Space reveals, 2 marks confident
  await page.keyboard.press('Space');
  await expect(reviewPanel.locator('.flash-answer')).toBeVisible();
  await page.keyboard.press('2');
  await expect.poll(() => reviewOutcomes.length).toBe(2);
  expect(reviewOutcomes[1]).toEqual({ cardId: 'book-review:m2', outcome: 'confident' });
  await expect(reviewPanel.locator('.flash-question')).toHaveText('Why do deep modules lower cognitive load?');

  // Undo the last rating (Ctrl/Cmd+Z or the Undo button) restores the card and its previous schedule
  await expect(reviewPanel.getByRole('status')).toContainText('Marked confident');
  await page.keyboard.press('Control+z');
  await expect.poll(() => reviewUndos.length).toBe(1);
  expect(reviewUndos[0]).toEqual({ cardId: 'book-review:m2', previousDueAt: null });
  await expect(reviewPanel.locator('.flash-question')).toHaveText('What should good comments explain?');
  await expect(reviewPanel.locator('.flash-answer')).toBeVisible();

  // Library reflects read chapter count cleanly
  await navigate(page, 'Library');
  await page.locator('.shelf-grid').getByRole('button', { name: /Software Design/ }).click();
  await expect(page.getByLabel('Book progress summary')).toContainText('1 of 2 marked read');
});
