import { describe, expect, it } from 'vitest';
import { askedCount, formOf, hiddenRuns, itemCount, stem, termText, withChoices, withoutNotes, words } from '../../src/lib/quizlet';
import { flashBank } from '../../src/lib/flash';
import { rng } from '../../src/lib/rng';
import type { Flash, QuizletCard } from '../../src/types';
import { loadBank } from './helpers';

const bank = loadBank();
const set = bank.quizlet!;
const facts = flashBank(bank, 'quizlet');
const card = (id: string) => set.find((q) => q.id === id)!;
const fact = (id: string) => facts.find((f) => f.id === id)!;
const shown = (id: string, seed: number) => withChoices(bank, fact(id), rng(seed));
const lines = (t: string) => withoutNotes(t).split('\n').map((l) => l.trim()).filter(Boolean);
const initials = (t: string) => lines(t).map((l) => l[0].toUpperCase()).join('');
/** What the learner reads before answering: notes left out, hidden words gone. */
const visible = (f: Flash, text: string) => hiddenRuns(withoutNotes(text), f.hide).filter(([, h]) => !h).map(([t]) => t).join(' ');

/**
 * A test-wise guesser that knows none of the content: it picks the answer from what it can see alone. An option named
 * in the question; as many items as the term asks for; an acronym in the term spelled by the option; the term's words
 * repeated in the option; a list when the term asks for several things. It narrows by each cue in turn and then guesses.
 * Returns its chance of being right.
 */
function guess(f: Flash): number {
  const opts = f.options!.map((o) => (f.ask ? o : withoutNotes(o)));
  const ask = f.ask ? visible(f, f.prompt) : f.prompt;
  let cand = opts.map((_, i) => i);
  const narrow = (keep: (i: number) => boolean) => { const k = cand.filter(keep); if (k.length) cand = k; };
  if (f.ask) {
    const seen = new Set((ask.match(/[A-Za-z][A-Za-z'-]+/g) ?? []).map(stem));
    const sc = opts.map((o) => [...words(o)].filter((w) => w.length >= 4 && seen.has(w)).length);
    const top = Math.max(...sc); if (top > 0 && sc.filter((s) => s === top).length === 1) narrow((i) => sc[i] === top);
  } else {
    const named = cand.length;
    narrow((i) => opts[i].length < 60 && ask.toLowerCase().includes(opts[i].toLowerCase().replace(/[.\s]+$/, '')));
    if (cand.length < named) return cand.includes(0) ? 1 / cand.length : 0; // the question names its choices: nothing more to go on
    const n = askedCount(ask); if (n) narrow((i) => itemCount(opts[i]) === n);
    for (const a of (ask.match(/\b[A-Z][A-Z-]*[A-Z]\b/g) ?? []).map((x) => x.replace(/-/g, '')).filter((x) => x.length >= 3)) {
      narrow((i) => initials(opts[i]).includes(a) || (opts[i].match(/\b[A-Za-z]/g) ?? []).join('').toUpperCase().includes(a));
    }
    const tw = words(ask);
    const sc = cand.map((i) => [...words(opts[i])].filter((w) => tw.has(w) && w.length >= 4).length);
    const top = Math.max(...sc); if (top > 0 && sc.filter((s) => s === top).length === 1) { const keep = cand[sc.indexOf(top)]; narrow((i) => i === keep); }
    const list = /^(what are|components|characteristics|six|aspects|factors)|\b(stages|types|components|levels|quadrants|factors|tenets|subcategories|constructs|behaviors|dimensions|criterion|principles|skills|aspects|similarities|forms)\b|\d ?[CR]'s|stand for/i.test(ask);
    narrow((i) => (itemCount(opts[i]) >= 2) === list);
  }
  return cand.includes(0) ? 1 / cand.length : 0;
}
const SEEDS = 12;
const odds = (id: string) => Array.from({ length: SEEDS }, (_, k) => guess(shown(id, k + 1))).reduce((a, b) => a + b) / SEEDS;

describe('Quizlet cards: the answer can\'t be told by its look', () => {
  it('a guesser that knows nothing but the look does little better than chance (25%)', () => {
    const per = set.map((q) => ({ id: q.id, p: odds(q.id) }));
    const mean = per.reduce((a, b) => a + b.p, 0) / per.length;
    expect(mean).toBeLessThan(0.32); // was 54% when wrong options were the nearest cards in the set
    if (process.env.QZ_REPORT) console.log(`mean ${(mean * 100).toFixed(1)}%, cards at 90%+: ${per.filter((x) => x.p >= 0.9).length}`);
    if (process.env.QZ_REPORT) for (const x of per.filter((x) => x.p >= 0.5).sort((a, b) => b.p - a.p)) console.log(x.p.toFixed(2), x.id, card(x.id).term.slice(0, 70));
  });

  it('a term asking for a count gets only options with that many items', () => {
    const counted = set.filter((q) => askedCount(q.term) && askedCount(q.term) === itemCount(withoutNotes(q.def)));
    expect(counted.length).toBeGreaterThan(20);
    let asked = 0;
    for (const q of counted) for (let s = 1; s <= 8; s++) {
      const f = shown(q.id, s);
      if (f.ask) continue; // asked the other way round: the options are terms, all asking for the same count
      asked++;
      expect(f.options!.map((x) => itemCount(withoutNotes(x))), `${q.id}: ${q.term}`).toEqual([0, 1, 2, 3].map(() => askedCount(q.term)));
    }
    expect(asked).toBeGreaterThan(counted.length * 3);
    // "What are the 4 stages of motivational interviewing?": the case reported, where only the answer listed four
    const mi = Array.from({ length: 8 }, (_, s) => shown('qz-057', s + 1)).find((f) => !f.ask)!;
    expect(new Set(mi.options!.map((x) => lines(x).length))).toEqual(new Set([4]));
  });

  it('an acronym or lettered list gets wrong options spelling the same letters, none more like the rest than the answer', () => {
    for (const [id, word] of [['qz-055', 'OARS'], ['qz-056', 'PACE'], ['qz-101', 'REAIM'], ['qz-147', 'PETTLEP'], ['qz-076', 'CCCC'], ['qz-178', 'RRRRR']] as const) {
      const o = shown(id, 1).options!;
      expect(o.map(initials), id).toEqual([word, word, word, word]);
    }
    expect(shown('qz-148', 1).options!.map((o) => o.split(/[ ,]+/).slice(0, 3).map((w) => w[0]).join(''))).toEqual(['ACE', 'ACE', 'ACE', 'ACE']);
    expect(shown('qz-048', 1).options!.map((o) => (o.match(/\(([A-E])\)/g) ?? []).join(''))).toEqual(Array(4).fill('(A)(B)(C)(D)(E)'));
    // In every hand-written list, each option shares as many items with the other three as the answer does,
    // so picking the option most like the others finds nothing.
    for (const q of set.filter((x): x is QuizletCard & { lures: string[] } => !!x.lures && lines(x.def).length > 1)) {
      const opts = [q.def, ...q.lures].map((o) => new Set(lines(o).filter((l) => !lines(q.def).includes(l) || !q.lures.every((x) => lines(x).includes(l))).flatMap((l) => l.split(/,\s*|\s*->\s*/))));
      const shared = opts.map((a) => opts.reduce((n, b) => n + (a === b ? 0 : [...a].filter((x) => b.has(x)).length), 0));
      expect(new Set(shared).size, `${q.id} ${shared}`).toBe(1);
    }
  });

  it('a question that names its choices offers those choices', () => {
    expect(shown('qz-036', 1).options!.sort()).toEqual(['both have equal empirical support', 'cognitive appraisal model', 'neither has been tested empirically', 'stage models']);
    expect(shown('qz-077', 1).options!.sort()).toEqual(['character', 'competence', 'confidence', 'connection']); // which of the 4C's…
  });
});

describe('Quizlet cards: asked either way', () => {
  it('every card shows four different options with its answer first, never a card that could also answer it', () => {
    let terms = 0;
    for (const q of set) for (let s = 1; s <= 6; s++) {
      const f = shown(q.id, s);
      const o = f.options!;
      expect(o).toHaveLength(4);
      expect(new Set(o).size).toBe(4);
      if (f.ask) {
        terms++;
        expect(f.prompt).toBe(q.def);
        expect(o[0]).toBe(termText(q.term));
        expect(f.ask).toBe(formOf(q.term) === 'name' ? 'term' : 'question');
        for (const t of o.slice(1)) { const c = set.find((x) => termText(x.term) === t)!; expect(!!q.same && c.same === q.same, `${q.id} offered ${c.id}`).toBe(false); expect(formOf(c.term)).toBe(formOf(q.term)); }
      } else {
        expect(f.prompt).toBe(q.term);
        expect(o[0]).toBe(q.def);
        if (!q.lures) for (const d of o.slice(1)) { const c = set.find((x) => x.def === d)!; expect(!!q.same && c.same === q.same, `${q.id} offered ${c.id}`).toBe(false); }
      }
    }
    expect(terms).toBeGreaterThan(set.length * 6 * 0.25); // a good share is asked definition first
  });

  it('a term the definition repeats is asked the other way, with those words blanked until answered', () => {
    for (let s = 1; s <= 5; s++) {
      const f = shown('qz-009', s); // reversal theory: "…these SHIFTS are called reversals."
      expect(f.ask).toBe('term');
      expect(f.options![0]).toBe('reversal theory');
      expect(f.hide).toContain('reversal');
      expect(visible(f, f.prompt)).not.toMatch(/reversal/i);
    }
    const f = shown('qz-092', 1); // "what is cronbach's alpha?": "…is called Cronbach's alpha."
    expect(f.ask).toBe('question');
    expect(f.options!.map(formOf)).toEqual(['one', 'one', 'one', 'one']); // four questions phrased alike
    expect(visible(f, f.prompt)).not.toMatch(/cronbach/i);
    for (let s = 1; s <= 20; s++) { const g = shown('qz-057', s); if (g.ask) expect(g.options!.map(formOf)).toEqual(Array(4).fill('asks 4')); } // "the 4 stages": only other questions asking for 4
    for (let s = 1; s <= 20; s++) expect(shown('qz-140', s).ask).toBeUndefined(); // DISC theory: its definition spells D-I-S-C, so it's always asked as written
  });

  it('blanks whole words, a run of them as one blank, and keeps the rest as written', () => {
    expect(hiddenRuns('Leader development:\nDevelops leaders', ['leader', 'development'])).toEqual([['Leader development', true], [':\nDevelops ', false], ['leaders', true]]);
    expect(hiddenRuns('stress and stressful', [...words('stress')])).toEqual([['stress', true], [' and stressful', false]]);
    expect(hiddenRuns('as typed', [])).toEqual([['as typed', false]]);
  });

  it('leaves out whole-line **notes** until answered (they would mark the answer), keeping everything else', () => {
    expect(withoutNotes(card('qz-101').def)).toBe('Reach\nEffectiveness\nAdoption\nImplementation\nMaintenance');
    expect(withoutNotes('a\n\n**n**\n\nb')).toBe('a\n\nb');
    expect(withoutNotes(card('qz-135').def)).toBe(card('qz-135').def); // a lone ** is text, not a note
  });

  it('reads counts and items as a learner would', () => {
    expect([askedCount("Cote and Gilbert's 4C's on sport coaching"), askedCount('six tenets of ACT'), askedCount('what are the 7 subcategories of the ACSI-28 (athletic coping skills inventory)'), askedCount('CSAI-2 (Competitive state anxiety inventory -2)'), askedCount('what are 2 aspects of mindfulness training according to Bishop (2004)')]).toEqual([4, 6, 7, 0, 2]);
    expect([itemCount(card('qz-011').def), itemCount(card('qz-149').def), itemCount(card('qz-139').def), itemCount(card('qz-050').def)]).toEqual([6, 5, 3, 6]);
  });
});
