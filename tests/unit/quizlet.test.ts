import { describe, expect, it } from 'vitest';
import { askedCount, formOf, hiddenRuns, itemCount, same, stem, termText, withChoices, withoutNotes, words } from '../../src/lib/quizlet';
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
const SEEDS = 12;
const showings = (id: string) => Array.from({ length: SEEDS }, (_, k) => shown(id, k + 1));
const lines = (t: string) => withoutNotes(t).split('\n').map((l) => l.trim()).filter(Boolean);
const initials = (t: string) => lines(t).map((l) => l.replace(/^[^A-Za-z]+/, '')[0]?.toUpperCase()).join('');
const wordInitials = (t: string) => (t.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).filter((w) => !/^(of|and|the|for|to|in|a|an)$/i.test(w)).map((w) => w[0]).join('').toUpperCase();
const has = (ws: string[], w: string) => ws.some((x) => same(x, w));
/** What the learner reads before answering. */
const before = (f: Flash) => ({
  prompt: f.ask ? hiddenRuns(f.before?.prompt ?? f.prompt, f.hide).filter(([, h]) => !h).map(([t]) => t).join(' ') : f.prompt,
  options: f.options!.map((o, i) => f.before?.options?.[i] ?? o),
});

// Cues a test-wise learner can use without knowing the content. Each keeps the options it points to (or rules out the
// ones it points away from); a cue "tells" when it alone leaves only the answer (option 0).
type Cue = (f: Flash, seen: ReturnType<typeof before>) => number[] | null;
const keep = (opts: string[], ok: (o: string, i: number) => boolean) => { const k = opts.map((_, i) => i).filter((i) => ok(opts[i], i)); return k.length && k.length < opts.length ? k : null; };
const mostWords = (from: string, opts: string[]) => {
  const w = words(from);
  const sc = opts.map((o) => words(o).filter((x) => x.length >= 4 && has(w, x)).length);
  const top = Math.max(...sc);
  return top > 0 && sc.filter((s) => s === top).length === 1 ? [sc.indexOf(top)] : null;
};
const LISTY = /^(what are|components|characteristics|six|aspects|factors)|\b(stages|types|components|levels|quadrants|factors|tenets|subcategories|constructs|behaviors|dimensions|criterion|principles|skills|aspects|similarities|forms)\b|\d ?[CR]'s|stand for/i;
const CUES: Record<string, Cue> = {
  named: (f, s) => (f.ask ? null : keep(s.options, (o) => o.length < 60 && s.prompt.toLowerCase().includes(o.toLowerCase().replace(/[.\s]+$/, '')))),
  count: (f, s) => (f.ask || !askedCount(s.prompt) ? null : keep(s.options, (o) => itemCount(o) === askedCount(s.prompt))),
  acronym: (f, s) => {
    if (f.ask) return null;
    const acr = (s.prompt.match(/\b[A-Z][A-Z-]*[A-Z]\b/g) ?? []).map((x) => x.replace(/-/g, '')).filter((x) => x.length >= 3);
    return acr.length ? keep(s.options, (o) => acr.some((a) => initials(o).includes(a) || wordInitials(o).includes(a))) : null;
  },
  echo: (_, s) => mostWords(s.prompt, s.options),
  shape: (f, s) => (f.ask ? null : keep(s.options, (o) => (itemCount(o) >= 2) === LISTY.test(s.prompt))),
  // asked the other way round, a word left showing in the definition can't be the answer's (its words are blanked)
  shows: (f, s) => {
    if (!f.ask) return null;
    const seen = words(s.prompt);
    return keep(s.options, (o) => !words(o).some((w) => w.length >= 4 && has(seen, w) && !f.options!.every((x) => has(words(x), w))));
  },
};
/** The guesser: narrows by every cue in turn, then guesses among what's left. Its chance of being right. */
function guess(f: Flash): number {
  const s = before(f);
  let cand = s.options.map((_, i) => i);
  for (const cue of Object.values(CUES)) { const k = cue(f, s); if (k) { const both = cand.filter((i) => k.includes(i)); if (both.length) cand = both; } }
  return cand.includes(0) ? 1 / cand.length : 0;
}

describe('Quizlet cards: the answer can\'t be told by its look', () => {
  it('no cue alone gives the answer away, and a guesser using them all does no better than chance', () => {
    const tells: Record<string, string[]> = Object.fromEntries(Object.keys(CUES).map((k) => [k, []]));
    let sum = 0; let n = 0;
    for (const q of set) for (const f of showings(q.id)) {
      const s = before(f);
      for (const [k, cue] of Object.entries(CUES)) { const r = cue(f, s); if (r && r.length === 1 && r[0] === 0) tells[k].push(q.id); }
      sum += guess(f); n++;
    }
    const rate = Object.fromEntries(Object.entries(tells).map(([k, ids]) => [k, ids.length / n]));
    if (process.env.QZ_REPORT) {
      console.log(`guesser ${(100 * sum / n).toFixed(1)}% (chance 25%); tells per cue:`, Object.fromEntries(Object.entries(rate).map(([k, r]) => [k, `${(100 * r).toFixed(1)}%`])));
      for (const [k, ids] of Object.entries(tells)) { const c: Record<string, number> = {}; for (const id of ids) c[id] = (c[id] ?? 0) + 1; console.log(k, Object.entries(c).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([id, m]) => `${id}×${m}`).join(' ')); }
    }
    expect(sum / n).toBeLessThan(0.27); // was 54% when wrong options were the nearest cards in the set
    for (const [k, r] of Object.entries(rate)) expect(r, `${k} tells on ${(100 * r).toFixed(1)}% of showings`).toBeLessThan(0.03);
    // nor on any one card more than a quarter of the time (qz-036 names its two choices in the question: a fair coin flip)
    for (const [k, ids] of Object.entries(tells)) for (const id of new Set(ids)) if (id !== 'qz-036') expect(ids.filter((x) => x === id).length, `${k} tells on ${id}`).toBeLessThanOrEqual(SEEDS / 4);
  });

  it('a term asking for a count gets only options with that many items', () => {
    const counted = set.filter((q) => askedCount(q.term) && askedCount(q.term) === itemCount(withoutNotes(q.def)) && !q.lures);
    expect(counted.length).toBeGreaterThan(10);
    let asked = 0;
    for (const q of counted) for (const f of showings(q.id)) {
      if (f.ask) continue; // the other way round: the options are terms, all asking for the same count
      asked++;
      expect(before(f).options.map(itemCount), `${q.id}: ${q.term}`).toEqual(f.options!.map(() => askedCount(q.term)));
    }
    expect(asked).toBeGreaterThan(counted.length * SEEDS * 0.4);
    // "What are the 4 stages of motivational interviewing?", the case reported: now four-item lists that look alike
    for (const f of showings('qz-057')) expect(f.options!.map((o) => lines(o).length)).toEqual([4, 4, 4, 4]);
  });

  it('an acronym or lettered list gets wrong options spelling the same letters, none more like the rest than the answer', () => {
    for (const [id, word] of [['qz-055', 'OARS'], ['qz-056', 'PACE'], ['qz-101', 'REAIM'], ['qz-147', 'PETTLEP'], ['qz-076', 'CCCC'], ['qz-178', 'RRRRR']] as const) {
      expect(shown(id, 1).options!.map(initials), id).toEqual([word, word, word, word]);
    }
    expect(shown('qz-148', 1).options!.map((o) => o.split(/[ ,]+/).slice(0, 3).map((w) => w[0]).join(''))).toEqual(['ACE', 'ACE', 'ACE', 'ACE']);
    expect(shown('qz-048', 1).options!.map((o) => (o.match(/\(([A-E])\)/g) ?? []).join(''))).toEqual(Array(4).fill('(A)(B)(C)(D)(E)'));
    expect(shown('qz-140', 1).options!.map((o) => o.match(/related to (\w)\w*, (\w)\w*, (\w)\w*, and (\w)/)!.slice(1).join(''))).toEqual(Array(4).fill('disc'));
    // Where the wrong options are built from the answer's own items, each option shares as many with the other three as
    // the answer does, so picking the option most like the others finds nothing.
    for (const q of set.filter((x): x is QuizletCard & { lures: string[] } => !!x.lures && x.lures.length === 3 && lines(x.def).length > 1)) {
      const common = (l: string) => [q.def, ...q.lures].every((o) => lines(o).includes(l));
      const opts = [q.def, ...q.lures].map((o) => new Set(lines(o).filter((l) => !common(l)).flatMap((l) => l.split(/,\s*|\s*->\s*|\s*&\s*|;\s*/))));
      const shared = opts.map((a) => opts.reduce((n, b) => n + (a === b ? 0 : [...a].filter((x) => b.has(x)).length), 0));
      expect(new Set(shared).size, `${q.id} ${shared}`).toBe(1);
    }
    // Lines every option shares (a lead-in, a shared definition) wait until it's answered: they say nothing about which is right.
    expect(shown('qz-138', 1).before!.options!.every((o) => !o.includes('test of performance strategies'))).toBe(true);
    expect(shown('qz-152', 1).before!.options!.every((o) => o.startsWith('main distinctions'))).toBe(true);
    expect(shown('qz-175', 1).before!.options!.every((o) => o.startsWith('Leader development:'))).toBe(true); // a short heading stays
    // leader vs leadership development: knowing where any one line belongs still leaves two options
    const heading = (o: string, line: string) => o.indexOf(line) < o.indexOf('Leadership development:');
    const opts175 = shown('qz-175', 1).options!;
    for (const line of lines(card('qz-175').def).filter((l) => !l.endsWith(':'))) expect(opts175.filter((o) => heading(o, line) === heading(opts175[0], line)).length, line).toBeGreaterThanOrEqual(2);
  });

  it('a question that names its choices offers those choices', () => {
    expect(shown('qz-036', 1).options!.sort()).toEqual(['cognitive appraisal model', 'stage models']); // "…: cognitive appraisal model or stage models?"
    expect(shown('qz-077', 1).options!.sort()).toEqual(['character', 'competence', 'confidence', 'connection']); // which of the 4C's…
  });

  it('never offers an answer seen as a hand-written card\'s answer, a list as a wrong definition of its own item, or two cards that answer alike', () => {
    const lureAnswers = new Set(set.filter((q) => q.lures).map((q) => q.def));
    for (const q of set) for (const f of showings(q.id)) {
      if (!f.ask) expect(f.options!.slice(1).filter((o) => lureAnswers.has(o)), q.id).toEqual([]);
      const cards = f.options!.slice(1).map((o) => set.find((x) => (f.ask ? termText(x.term) : x.def) === o)).filter(Boolean) as QuizletCard[];
      const groups = cards.map((c) => c.same).filter(Boolean);
      expect(new Set(groups).size, `${q.id}: two from one group`).toBe(groups.length);
    }
    for (const [item, list] of [['qz-016', 'qz-015'], ['qz-069', 'qz-066'], ['qz-130', 'qz-128'], ['qz-107', 'qz-106'], ['qz-156', 'qz-155']]) {
      for (const f of showings(item)) expect(f.options!.includes(card(list).def) || f.options!.includes(termText(card(list).term)), `${item} offered ${list}`).toBe(false);
    }
  });
});

describe('Quizlet cards: asked either way', () => {
  it('every card shows different options with its answer first, never a card that could also answer it', () => {
    let terms = 0;
    for (const q of set) for (const f of showings(q.id)) {
      const o = f.options!;
      expect(o.length).toBe(q.lures ? q.lures.length + 1 : 4);
      expect(new Set(o).size).toBe(o.length);
      const seen = before(f).options; // and different as shown before answering, none empty
      expect(new Set(seen).size, `${q.id} shows the same option twice`).toBe(o.length);
      expect(seen.every((x) => x.trim().length > 0)).toBe(true);
      for (const x of o.slice(1)) { const c = set.find((y) => (f.ask ? termText(y.term) : y.def) === x); if (c) expect(q.apart?.includes(c.id) ?? false, `${q.id} offered ${c.id}`).toBe(false); }
      if (f.ask) {
        terms++;
        expect(f.prompt).toBe(q.def);
        expect(o[0]).toBe(termText(q.term));
        const form = (x: QuizletCard) => formOf(x.term, itemCount(withoutNotes(x.def)));
        expect(f.ask).toBe(form(q) === 'name' || form(q) === 'pair' ? 'term' : 'question');
        for (const t of o.slice(1)) { const c = set.find((x) => termText(x.term) === t)!; expect(!!q.same && c.same === q.same, `${q.id} offered ${c.id}`).toBe(false); expect(form(c)).toBe(form(q)); }
      } else {
        expect(f.prompt).toBe(q.term);
        expect(o[0]).toBe(q.def);
        if (!q.lures) for (const d of o.slice(1)) { const c = set.find((x) => x.def === d)!; expect(!!q.same && c.same === q.same, `${q.id} offered ${c.id}`).toBe(false); }
      }
    }
    expect(terms).toBeGreaterThan(set.length * SEEDS * 0.2); // a good share is asked definition first
  });

  it('a term the definition repeats is asked the other way, with the options\' words blanked until answered', () => {
    for (const f of showings('qz-009')) { // reversal theory: "…these SHIFTS are called reversals."
      expect(f.ask).toBe('term');
      expect(f.options![0]).toBe('Reversal theory'); // options start with a capital
      expect(before(f).prompt).not.toMatch(/reversal/i);
    }
    const f = shown('qz-092', 1); // "what is cronbach's alpha?": "…is called Cronbach's alpha."
    expect(f.ask).toBe('question');
    expect(before(f).prompt).not.toMatch(/cronbach|alpha/i);
    for (const g of showings('qz-122').filter((x) => x.ask)) expect(g.options!.map((o) => card(set.find((x) => termText(x.term) === o)!.id).topic)).toEqual(Array(4).fill('memory and learning')); // options from its own section
    // A word from a wrong option's term is blanked too, so a word left showing rules nothing out.
    for (const g of showings('qz-158').filter((x) => x.ask)) expect(CUES.shows(g, before(g))).toBeNull();
  });

  it('holds back notes and a line that just spells out the acronym until answered', () => {
    for (const f of showings('qz-003')) { // IZOF model: "(Individual zones of optimal functioning)" would be the only option spelling I-Z-O-F
      const text = f.ask ? f.before!.prompt! : f.before!.options![0];
      expect(text).not.toContain('Individual zones');
      expect(f.ask ? f.prompt : f.options![0]).toContain('(Individual zones of optimal functioning)');
    }
    const r = showings('qz-101')[0]; // RE-AIM: its **note** stays out until answered
    expect(r.before!.options![0]).toBe('Reach\nEffectiveness\nAdoption\nImplementation\nMaintenance');
    expect(r.options![0]).toContain('**5 dimensions');
    expect(withoutNotes('a\n\n**n**\n\nb')).toBe('a\n\nb');
    expect(withoutNotes(card('qz-135').def)).toBe(card('qz-135').def); // a lone ** is text, not a note
  });

  it('blanks whole words, a run of them as one blank, and keeps the rest as written', () => {
    expect(hiddenRuns('Leader development:\nGrows leaders', words('leader development'))).toEqual([['Leader development', true], [':\nGrows ', false], ['leaders', true]]);
    expect(hiddenRuns('a catastrophic drop, not this', words('catastrophe model'))).toEqual([['a ', false], ['catastrophic', true], [' drop, not this', false]]);
    expect(hiddenRuns('as typed', [])).toEqual([['as typed', false]]);
  });

  it('reads counts, items and words as a learner would', () => {
    expect([askedCount("Cote and Gilbert's 4C's on sport coaching"), askedCount('six tenets of ACT'), askedCount('what are the 7 subcategories of the ACSI-28 (athletic coping skills inventory)'),
      askedCount('CSAI-2 (Competitive state anxiety inventory -2)'), askedCount('what are 2 aspects of mindfulness training according to Bishop (2004)'),
      askedCount("explain the cognitive stage of Fitts and Posner's 3-stage model")]).toEqual([4, 6, 7, 0, 2, 0]);
    expect(['qz-011', 'qz-149', 'qz-139', 'qz-050', 'qz-107', 'qz-177', 'qz-003'].map((id) => itemCount(withoutNotes(card(id).def)))).toEqual([6, 5, 3, 6, 1, 3, 3]);
    expect([same('catastrophe', 'catastrophic'), same('evaluating', 'evaluation'), same('competitive', 'competence'), same('posit', 'positive'), same('transference', 'countertransference'), same('ability', 'reliability'), stem("athlete's"), stem('stress'), stem('injuries')]).toEqual([true, true, false, false, true, false, 'athlete', 'stress', 'injury']);
    expect([formOf('reliability vs validity?'), formOf('according to Brewer and Redmond (2017) when are athletes able to return to sport?'), formOf('which interventions have solid roots?'), formOf('what are the 4 stages of X?', 4), formOf('what are the 4 stages of X?', 2)]).toEqual(['pair', 'when', 'many', 'asks 4', 'many']);
  });
});
