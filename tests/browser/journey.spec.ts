import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.app-shell')).toBeVisible();
}

async function navigate(page: Page, name: 'Library' | 'AI Workspace' | 'Study') {
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: name === 'Study' ? /^Study/ : name, exact: name !== 'Study' }).click();
  await expect(page.locator(`[data-view="${name === 'Library' ? 'library' : name === 'AI Workspace' ? 'workspace' : 'study'}"] h1`)).toBeFocused();
}

async function openStudyTab(page: Page, name: 'Reading & Notes' | 'Practice' | 'Review Queue') {
  const tabs = page.getByRole('tablist', { name: 'Study mode' });
  await tabs.getByRole('tab', { name: name === 'Review Queue' ? /^Review Queue/ : name, exact: name !== 'Review Queue' }).click();
}

async function accessibility(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.map(node => ({ html: node.html, summary: node.failureSummary })) }))).toEqual([]);
}

test('keyboard study journey, save failure recovery, and review scheduling', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const note = `A ${test.info().project.name} note that must survive an error.`;

  await open(page);
  const existingBooks = await page.request.get('/api/books');
  for (const book of await existingBooks.json()) {
    await page.request.delete(`/api/books/${book.id}`, { headers: { Origin: new URL(page.url()).origin }, data: { keepPassages: false } });
  }
  for (const cardId of ['index-purpose', 'index-vs-scan', 'index-cost']) {
    await page.request.post('/api/study', { headers: { Origin: new URL(page.url()).origin }, data: { type: 'review', cardId, outcome: 'again' } });
  }
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();

  const notes = page.getByRole('textbox', { name: 'Your notes on indexing' });
  // Retry is offered only after a failed save.
  await expect(page.getByRole('button', { name: 'Retry save' })).toHaveCount(0);
  await page.route('**/api/study', route => {
    const body = route.request().postDataJSON();
    if (body?.type === 'notes') return route.fulfill({ status: 500, json: { error: 'Test save failure' } });
    return route.continue();
  });
  await notes.fill(note);
  await expect(page.locator('#save-status')).toContainText('Could not save.');
  await expect(notes).toHaveValue(note);
  await page.unroute('**/api/study');
  await page.getByRole('button', { name: 'Retry save' }).click();
  await expect(page.locator('#save-status')).toHaveText('Saved on this device');
  await expect(page.getByRole('button', { name: 'Retry save' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(notes).toHaveValue(note);

  await page.getByRole('button', { name: 'Mark read & try the challenge' }).click();
  await expect(page.getByRole('heading', { name: 'Which query is the strongest candidate?' })).toBeVisible();

  const first = page.getByRole('radio').nth(0);
  const second = page.getByRole('radio').nth(1);
  await first.focus();
  await first.press('ArrowRight');
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-checked', 'true');
  await second.press(test.info().project.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Check my thinking' })).toBeFocused();

  let releaseSave!: () => void;
  const held = new Promise<void>(resolve => { releaseSave = resolve; });
  await page.route('**/api/study', async route => {
    if (route.request().postDataJSON()?.type === 'practice') await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Check my thinking' }).press('Space');
  await expect(first).toBeDisabled();
  await expect(second).toBeDisabled();
  releaseSave();
  await expect(page.getByText('That’s a strong candidate.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused();
  await page.unroute('**/api/study');

  await page.getByRole('button', { name: 'Continue to review' }).click();
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(page.getByRole('button', { name: 'Review again' })).toBeFocused();
  await page.getByRole('button', { name: 'Review again' }).press('Space');
  await expect(page.getByRole('button', { name: 'Reveal answer' })).toBeFocused();
  await page.getByRole('button', { name: 'Reveal answer' }).press('Space');
  await page.getByRole('button', { name: 'I feel confident' }).click();
  await expect(page.getByRole('button', { name: 'Reveal answer' })).toBeFocused();

  for (let index = 0; index < 3; index++) {
    if (!await page.getByRole('button', { name: 'Reveal answer' }).count()) break;
    await page.getByRole('button', { name: 'Reveal answer' }).click();
    await page.getByRole('button', { name: 'I feel confident' }).click();
    await expect(page.getByRole('button', { name: 'I feel confident' })).toHaveCount(0);
  }

  await expect(page.getByRole('heading', { name: 'Your review queue is clear.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to reading' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Review Queue (0)' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await openStudyTab(page, 'Review Queue');
  await expect(page.getByRole('heading', { name: 'Your review queue is clear.' })).toBeVisible();
  await accessibility(page);
  expect(errors).toEqual([]);
});

test('library visual shelf import, keyboard selection, exact saved passage, and narrow reflow', async ({ page }) => {
  await open(page);
  await navigate(page, 'Library');
  const title = `Browser fixture ${test.info().project.name}`;

  const existing = await page.request.get('/api/books');
  for (const book of await existing.json()) {
    await page.request.delete(`/api/books/${book.id}`, { headers: { Origin: new URL(page.url()).origin }, data: { keepPassages: false } });
  }
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await navigate(page, 'Library');
  // First run explains the Library → AI Workspace → Study loop.
  await expect(page.locator('.empty-state .how-steps li')).toHaveCount(3);

  await page.getByRole('button', { name: 'Add book', exact: true }).click();
  await page.getByLabel('File', { exact: true }).setInputFiles(path.join(__dirname, '../fixtures/indexes.epub'));
  await page.getByLabel('Title (optional)', { exact: true }).fill(title);
  await page.getByRole('button', { name: 'Import book', exact: true }).click();

  const tile = page.locator('.shelf-grid').getByRole('button', { name: new RegExp(title) });
  await expect(tile).toContainText('2 sections');
  await tile.click();
  const sheet = page.getByRole('dialog', { name: title });
  await expect(sheet.getByRole('searchbox', { name: 'Search inside this book' })).toBeVisible();
  // Live search: results appear as you type, and a hit opens the Reader with the match selected.
  await sheet.getByRole('searchbox', { name: 'Search inside this book' }).fill('index help');
  await sheet.getByRole('button', { name: /Section 1/ }).click();
  const selectionToolbar = page.getByRole('toolbar', { name: 'Selection actions' });
  await expect(selectionToolbar).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString().toLowerCase())).toBe('index help');
  await selectionToolbar.getByRole('button', { name: 'Save passage' }).click();
  await expect(page.getByRole('status').filter({ hasText: `Passage saved to your ${title} passages` })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await expect(page.locator('[data-view="library"]')).toBeVisible();
  // Returning from the Reader restores the open book sheet; Escape closes it and returns focus to the tile.
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(tile).toBeFocused();

  await navigate(page, 'Study');
  await openStudyTab(page, 'Reading & Notes');
  const saved = page.locator('figure').filter({ hasText: title });
  await expect(saved.locator('blockquote')).toHaveText('index help');
  await expect(saved).toContainText('Section 1 · Finding rows');
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('figure').filter({ hasText: title }).locator('blockquote')).toHaveText('index help');

  await accessibility(page);
  await navigate(page, 'Library');
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await accessibility(page);
});

test('all views and Apple Books themes (Light, Sepia, Dark) pass WCAG AA and stay strictly local', async ({ page }) => {
  const external: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) external.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await expect(page.getByRole('link', { name: 'Skip to study content' })).toBeAttached();

  const aaButton = page.getByRole('button', { name: 'Reading appearance and text size' });
  for (const theme of ['Light', 'Sepia', 'Dark'] as const) {
    await aaButton.click();
    await page.getByRole('button', { name: theme, exact: true }).click();
    if (theme === 'Sepia') await page.getByRole('button', { name: 'Large', exact: true }).click();
    await page.keyboard.press('Escape');
    await accessibility(page);
  }

  for (const view of ['Library', 'AI Workspace', 'Study'] as const) {
    await navigate(page, view);
    await accessibility(page);
    for (const width of [900, 650, 320]) {
      await page.setViewportSize({ width, height: 850 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    }
    await page.setViewportSize({ width: 1280, height: 850 });
  }

  await openStudyTab(page, 'Practice');
  await accessibility(page);
  await openStudyTab(page, 'Review Queue');
  await accessibility(page);

  // Help explains the loop and the interface's terms, passes axe, and closes with Esc back to its trigger.
  const helpButton = page.getByRole('button', { name: 'How Commonplace works' });
  await helpButton.click();
  const help = page.getByRole('region', { name: 'How Commonplace works' });
  await expect(help).toContainText('Key section');
  await expect(help).toContainText('Parts read');
  await accessibility(page);
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(helpButton).toBeFocused();

  // On a phone the panel stays fully on screen (page overflow checks cannot see a clipped popover).
  await page.setViewportSize({ width: 390, height: 844 });
  await helpButton.click();
  const box = await help.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await help.getByRole('button', { name: 'Close help' }).click();
  await expect(help).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 850 });
  expect(external).toEqual([]);
});

test('AI Workspace drafts require review and accepted material enters Study Practice and Review', async ({ page }) => {
  await open(page);
  await navigate(page, 'Library');
  const tile = page.locator('.shelf-tile').first();
  await expect(tile).toBeVisible();
  await tile.click();
  await page.getByRole('button', { name: 'Find key ideas' }).click();

  const workspace = page.locator('[data-view="workspace"]');
  await expect(workspace.getByRole('button', { name: 'Start new book analysis' })).toBeDisabled();
  await workspace.getByRole('checkbox', { name: /^Send the whole book/ }).check();
  await workspace.getByRole('button', { name: 'Start new book analysis' }).click();
  // A finished run with drafts waiting leads with review, not a paid re-run.
  await expect(workspace.getByRole('heading', { name: '1 draft ready to review' })).toBeVisible();
  // Re-analysis (paid) is one deliberate step away and its consent appears only then, naming the service, not a URL.
  await expect(workspace.getByRole('checkbox', { name: /^Send the whole book/ })).toHaveCount(0);
  const reanalyse = workspace.getByRole('button', { name: 'Analyse again…' });
  await expect(reanalyse).toHaveAttribute('aria-expanded', 'false');
  // Keyboard path: the toggle stays mounted, so focus stays on it after opening (Safari does not focus on click).
  await reanalyse.focus();
  await page.keyboard.press('Enter');
  const cancelReanalyse = workspace.getByRole('button', { name: 'Cancel analysing again' });
  await expect(cancelReanalyse).toHaveAttribute('aria-expanded', 'true');
  await expect(cancelReanalyse).toBeFocused();
  const rerunConsent = workspace.getByRole('checkbox', { name: /^Send the whole book/ });
  await expect(rerunConsent).not.toHaveAccessibleName(/https?:\/\//);
  await expect(workspace.getByRole('button', { name: 'Start new book analysis' })).toBeDisabled();
  await expect(workspace.getByRole('button', { name: 'Start new book analysis' })).toHaveAccessibleDescription('Tick the box above to confirm what is sent.');
  await cancelReanalyse.click();
  await expect(rerunConsent).toHaveCount(0);
  await workspace.getByRole('button', { name: 'Review next draft' }).click();
  const reviewDrawer = page.getByRole('dialog', { name: /^Review draft:/ });
  await expect(reviewDrawer.getByText('An index helps locate matching rows.', { exact: true })).toBeVisible();
  await reviewDrawer.getByRole('button', { name: 'Edit wording' }).click();
  await reviewDrawer.getByLabel('Lesson title', { exact: true }).fill('A reviewed book lesson');
  await reviewDrawer.getByRole('checkbox', { name: 'I reviewed this material against the source passage.' }).check();
  await reviewDrawer.getByRole('button', { name: 'Accept practice and review material' }).click();
  await expect(reviewDrawer.getByText('Available in Practice and the Review queue.')).toBeVisible();

  await reviewDrawer.getByRole('button', { name: 'Practice it now' }).click();
  const practice = page.getByRole('region', { name: 'Practice from your books' });
  await expect(practice.getByRole('heading', { name: 'A reviewed book lesson' })).toBeVisible();
  await practice.getByRole('radio').first().check();
  await practice.getByRole('button', { name: 'Check this answer' }).click();
  await expect(practice.getByText('That matches the reviewed explanation.')).toBeVisible();
  await accessibility(page);

  await openStudyTab(page, 'Review Queue');
  await expect(page.getByRole('heading', { name: 'What can an index help a query do?' })).toBeVisible();
  await page.getByRole('button', { name: 'Reveal answer' }).click();
  await expect(page.locator('.flash-answer blockquote')).toHaveText('An index helps locate matching rows.');
  await accessibility(page);

  await navigate(page, 'AI Workspace');
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await accessibility(page);
});
