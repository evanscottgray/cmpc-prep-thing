import { test, expect, type Page } from '@playwright/test';
import { go, onboard, shot } from './helpers';
// The axe scan of these screens runs in a11y.spec.ts (Chromium).

type Q = { id: string; term: string; def: string };
const flat = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
/** Answers the card showing, rightly or wrongly on purpose (the key is read from the bank). Returns the letter of the right option. */
async function answerCard(page: Page, how: 'right' | 'wrong') {
  const term = await page.locator('#flash-prompt').innerText();
  const q: Q = await page.evaluate(async (t) => (await (await fetch('./data/bank.json')).json()).quizlet.find((x: Q) => x.term === t), term);
  const opts = page.locator('.flash-opt');
  await expect(opts).toHaveCount(4);
  const texts = (await opts.allInnerTexts()).map(flat);
  const k = texts.findIndex((t) => t.endsWith(flat(q.def)));
  expect(k, `the definition of "${term}" is offered`).toBeGreaterThanOrEqual(0);
  await opts.nth(how === 'right' ? k : (k + 1) % 4).click();
  await expect(page.locator('#flash-verdict')).toBeVisible();
  await expect(opts.nth(k)).toHaveClass(/is-correct/);
  return 'ABCD'[k];
}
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
  await expect(page.locator('.flash-card .eyebrow')).toHaveText('Pick the definition');
  await expect(page.locator('main')).toContainText('Quizlet set');
  await expect(page.locator('.flash-opt .otext').first()).toHaveCSS('white-space', 'pre-line');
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

test('a typed list keeps its line breaks, and its **note** shows in bold', async ({ page }) => {
  await onboard(page);
  // Make qz-035 (adherence to injury prevention: blank lines and a **bold** note) due, so a one-card round asks it.
  await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('cmpc-prep', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put({ srs: { 'qz-035': { box: 1, due: '2020-01-01', last: 1 } }, days: [] }, 'flash'); t.oncomplete = res; });
    db.close();
  });
  await page.reload();
  await go(page, 'flash?n=1&pool=quizlet');
  await expect(page.locator('#flash-prompt')).toHaveText('Factors that predict adherence to sport injury prevention');
  const opt = page.locator('.flash-opt .otext', { hasText: 'adherence to programs increase' });
  await expect(opt.locator('strong')).toHaveText('adherence to programs increase when the intervention emphasizes enhancement rather than prevention');
  expect(await opt.innerText()).toContain('perceived benefits)\n\ngender, age, experience, previous injury\n\nextrinsic');
  await expect(opt).not.toContainText('**');
  await shot(page, '73-quizlet-typed-list');
});
