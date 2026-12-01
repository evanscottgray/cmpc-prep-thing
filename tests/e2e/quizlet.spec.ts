import { test, expect, type Page } from '@playwright/test';
import { go, onboard, shot } from './helpers';
// The axe scan of these screens runs in a11y.spec.ts (Chromium).

type Q = { id: string; term: string; def: string };
const flat = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
const bankCards = (page: Page): Promise<Q[]> => page.evaluate(async () => (await (await fetch('./data/bank.json')).json()).quizlet);
const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) ?? []);
/**
 * Answers the card showing, rightly or wrongly on purpose (the key is read from the bank), whichever way round it's
 * asked: a term and four definitions, or a definition (some words blanked) and four terms. Returns the right letter.
 */
async function answerCard(page: Page, how: 'right' | 'wrong') {
  const cards = await bankCards(page);
  const prompt = await page.locator('#flash-prompt').innerText();
  const opts = page.locator('.flash-opt');
  await expect(opts.first()).toBeVisible();
  const n = await opts.count();
  expect(n).toBeGreaterThanOrEqual(2); // four, or two for a question naming its two choices
  const texts = (await page.locator('.flash-opt .otext').allInnerTexts()).map((t) => flat(t.replace(/^[A-D]\.\s*/, ''))); // less the letter read to screen readers
  let k: number;
  if (!(await page.locator('#flash-prompt.flash-def').count())) { // a term, and four definitions
    const q = cards.find((x) => x.term === prompt)!;
    const full = flat(q.def); // shown less its notes (and any acronym line) until answered: the longest option that's part of it
    k = texts.reduce((b, t, i) => (full.includes(t) && (b < 0 || t.length > texts[b].length) ? i : b), -1);
  } else { // the option whose card's definition shares the most words with what's shown
    const seen = wordsOf(prompt);
    const score = texts.map((t) => { const q = cards.find((x) => [x.term.replace(/\s*\?$/, ''), x.term].some((y) => y.toLowerCase() === t.toLowerCase())); return q ? [...wordsOf(q.def)].filter((w) => seen.has(w)).length : -1; });
    k = score.indexOf(Math.max(...score));
  }
  expect(k, `the answer to "${prompt.slice(0, 60)}" is offered`).toBeGreaterThanOrEqual(0);
  await opts.nth(how === 'right' ? k : (k + 1) % n).click();
  await expect(page.locator('#flash-verdict')).toBeVisible();
  await expect(opts.nth(k)).toHaveClass(/is-correct/);
  return 'ABCD'[k];
}
/** Makes these Quizlet cards due, so a round of that many asks them. */
const makeDue = (page: Page, ids: string[]) => page.evaluate(async (ids) => {
  const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('cmpc-prep', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put({ srs: Object.fromEntries(ids.map((id) => [id, { box: 1, due: '2020-01-01', last: 1 }])), days: [] }, 'flash'); t.oncomplete = res; });
  db.close();
}, ids);
const stored = (page: Page) => page.evaluate(async () => {
  const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('cmpc-prep', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const v = await new Promise<any>((res) => { const q = db.transaction('kv').objectStore('kv').get('flash'); q.onsuccess = () => res(q.result); });
  db.close();
  return Object.keys(v?.srs ?? {});
});

test('Quizlet cards: their own pool and progress, pick the definition, line breaks kept', async ({ page }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Study', exact: true }).click();
  const row = page.getByRole('button', { name: /Quizlet cards/ });
  await expect(row).toContainText('185 terms from a shared set');
  await expect(row).toContainText('New');
  await row.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('185 cards · 0 due · 185 new');
  await expect(dialog).toContainText('kept as written and not checked');
  await expect(dialog.getByLabel('Topic')).toHaveCount(0); // one set, no knowledge groups
  await shot(page, '70-quizlet-setup');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Card 1 of 10' })).toBeVisible();
  await expect(page.locator('.flash-card .eyebrow')).toHaveText(/^Pick the (definition|term|question it answers)$/);
  await expect(page.locator('main')).toContainText('Quizlet set');
  await shot(page, '71-quizlet-question');
  const letter = await answerCard(page, 'right');
  await expect(page.locator('#flash-verdict')).toContainText(`Correct. The answer is ${letter}, marked above.`);
  await expect(page.getByRole('button', { name: 'Read the concept card' })).toHaveCount(0);
  await shot(page, '72-quizlet-verdict');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { name: 'Card 2 of 10' })).toBeVisible();
  await answerCard(page, 'wrong');
  await expect(page.locator('#flash-verdict')).toContainText('Not quite');
  await expect(page.locator('#flash-verdict')).toContainText('comes back at the end of the round');

  // Only Quizlet progress was written; the flash facts are still all new.
  const keys = await stored(page);
  expect(keys).toHaveLength(2);
  expect(keys.every((k) => k.startsWith('qz-'))).toBe(true);
  await go(page, 'study');
  await expect(page.getByRole('button', { name: /Flash drill/ })).toContainText('New');
  await expect(page.getByRole('button', { name: /Quizlet cards/ })).not.toContainText('New');
  await go(page, 'progress'); // shown even with no exam questions or flash facts answered yet
  await expect(page.locator('.stat', { hasText: 'Quizlet cards practised' })).toContainText('2/185');
});

test('asked as written: a typed list keeps its line breaks, and its **note** shows in bold once answered', async ({ page }) => {
  await onboard(page);
  await makeDue(page, ['qz-101']); // What does RE-AIM stand for? Five lines and a **note**; its wrong options spell R-E-A-I-M too
  await page.reload();
  await go(page, 'flash?n=1&pool=quizlet');
  await expect(page.locator('.flash-card .eyebrow')).toHaveText('Pick the definition');
  await expect(page.locator('#flash-prompt')).toHaveText('What does RE-AIM stand for?');
  const opts = page.locator('.flash-opt .otext');
  await expect(opts.first()).toHaveCSS('white-space', 'pre-line');
  for (const t of await opts.allInnerTexts()) expect(t.replace(/^[A-D]\.\s*/, '').split('\n').map((l) => l[0]).join('')).toBe('REAIM');
  await expect(page.locator('.flash-opts')).not.toContainText('5 dimensions'); // the note would mark the answer
  await shot(page, '73-quizlet-typed-list');
  const right = opts.filter({ hasText: 'Effectiveness' }).filter({ hasText: 'Implementation' });
  await right.click();
  await expect(right.locator('strong')).toHaveText(/^5 dimensions that help program planners/);
  expect(await right.innerText()).toContain('Reach\nEffectiveness\nAdoption\nImplementation\nMaintenance\n\n5 dimensions');
  await expect(right).not.toContainText('**');
});

test('asked the other way round: the definition with its term blanked, four terms, then the blank filled', async ({ page }) => {
  await onboard(page);
  await makeDue(page, ['qz-009']); // reversal theory: "…these SHIFTS are called reversals."
  await page.reload();
  await go(page, 'flash?n=1&pool=quizlet');
  await expect(page.locator('.flash-card .eyebrow')).toHaveText('Pick the term');
  const prompt = page.locator('#flash-prompt');
  await expect(prompt).toContainText('these SHIFTS are called');
  await expect(prompt).not.toContainText('reversals');
  expect(await prompt.locator('.blank').count()).toBeGreaterThanOrEqual(1); // its term's word, and any other option's
  await expect(prompt).toHaveCSS('white-space', 'pre-line');
  await expect(page.locator('.flash-opt')).toHaveCount(4);
  await expect(page.locator('.flash-opt', { hasText: 'reversal theory' })).toHaveCount(1);
  await shot(page, '74-quizlet-pick-term');
  await page.locator('.flash-opt', { hasText: 'reversal theory' }).click();
  await expect(page.locator('#flash-verdict')).toContainText('Correct');
  await expect(prompt.locator('mark.filled', { hasText: /^reversals$/ })).toHaveCount(1);
  await expect(prompt.locator('.blank')).toHaveCount(0);
  await shot(page, '75-quizlet-pick-term-verdict');
});
