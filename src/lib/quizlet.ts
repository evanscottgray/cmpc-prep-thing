import type { Bank, Flash, QuizletCard } from '../types';

// How a Quizlet card is asked. The cards stay as their author wrote them. What changes is which wrong options sit
// beside the answer and which way round the card is asked, so the answer can't be picked out by its look alone:
// how many items it lists, the letters of an acronym, or the term's own words repeated in it.

const NOTE = /^\*\*[\s\S]*\*\*$/; // a whole line in bold: the author's note

/** A definition split into plain and bold runs: only paired `**…**` is bold; a lone `**` stays as typed. */
export const boldRuns = (text: string): [string, boolean][] =>
  text.split(/(\*\*[\s\S]+?\*\*)/).filter(Boolean).map((t) => (/^\*\*[\s\S]+\*\*$/.test(t) ? [t.slice(2, -2), true] : [t, false]));

/** The text without its whole-line **notes**, as shown before the card is answered (a note would mark the answer). */
export const withoutNotes = (text: string) => text.split('\n').filter((l) => !NOTE.test(l.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();

const WORD_N: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
/** The count a term asks for ("the 4 stages", "six tenets", "5R's"), or 0. Years, versions and test names (ACSI-28) aren't counts. */
export function askedCount(term: string): number {
  const t = term.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b[a-z]+-\d+\b/g, ' ');
  const m = t.match(/\b(\d{1,2})(?=\s|c's|r's|-stage|$)/) ?? t.match(/\b(two|three|four|five|six|seven|eight|nine)\b/);
  const n = m ? WORD_N[m[1]] ?? Number(m[1]) : 0;
  return n >= 2 && n <= 12 ? n : 0;
}

/** How many items a learner would count in a definition: its numbered lines, else its lines less any lead-in ("…:") and notes; one comma list counts its parts. */
export function itemCount(def: string): number {
  const lines = def.split('\n').map((l) => l.trim()).filter((l) => l && !NOTE.test(l));
  const numbered = lines.filter((l) => /^\d+\.\s/.test(l)).length;
  if (numbered >= 2) return numbered;
  const body = lines.filter((l) => !/:$/.test(l));
  if (body.length === 1 && /^[^.;]*,[^.;]*,[^.;]*$/.test(body[0]) && body[0].length < 100) return body[0].split(/,\s*(?:and\s+)?/).length;
  return body.length;
}

const STOP = new Set(('the and for with from that this what which are some does their they there have been explain describe according provide example following '
  + 'when about into than more most also used will them were other only such each both being make made can could would should these those then over under '
  + 'just like well very model theory approach').split(' '));
export const stem = (w: string) => w.toLowerCase().replace(/'s$/, '').replace(/ies$/, 'y').replace(/s$/, '');
/** The words that carry meaning, stemmed. */
export const words = (s: string) => new Set((s.match(/[A-Za-z][A-Za-z'-]+/g) ?? []).map(stem).filter((w) => w.length >= 3 && !STOP.has(w)));

/**
 * How a term is phrased: a name, a question about one thing ("what is", "describe", "why"…) or about several
 * ("what are"), or a question asking for a count ("what are the 4…", "what 3 things…"), named with the count. Asked the other way round, all four options are phrased alike, so the
 * phrasing gives nothing away (a list doesn't point to the one "what are", four items to the one "4 stages").
 */
const QWORD = /^(what|which|how|why|where|when|who|describe|explain|provide|according|define|list|name)\b/i;
export function formOf(term: string): string {
  const t = term.trim().toLowerCase();
  const n = askedCount(term);
  if (!QWORD.test(t)) return n ? `name ${n}` : 'name';
  return n ? `asks ${n}` : /^((what|which)\s+(are|were|do)|list)\b/.test(t) ? 'many' : 'one';
}
/** A term whose acronym its definition spells out (by line or word initials): offered as an option, it would point to that definition. */
function spells(term: string, def: string): boolean {
  const acr = (term.match(/\b[A-Z][A-Z-]*[A-Z]\b/g) ?? []).map((x) => x.replace(/-/g, '')).filter((x) => x.length >= 3);
  if (!acr.length) return false;
  const text = withoutNotes(def);
  const byLine = text.split('\n').map((l) => l.replace(/^[^A-Za-z]+/, '')[0] ?? '').join('').toUpperCase();
  const byWord = (text.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).filter((w) => !/^(of|and|the|for|to|in|a|an)$/i.test(w)).map((w) => w[0]).join('').toUpperCase();
  return acr.some((x) => byLine.includes(x) || byWord.includes(x));
}
/** A term shown as an option: a name loses a trailing "?" (some are typed with one), so that mark gives nothing away. */
export const termText = (term: string) => (formOf(term) === 'name' ? term.replace(/\s*\?$/, '') : term);

interface Feat { q: QuizletCard; i: number; n: number; len: number; tw: Set<string>; dw: Set<string>; aw: Set<string>; form: string; offer: boolean; echo: boolean }
interface Index { feats: Map<string, Feat>; idf: (w: string) => number }
const index = new WeakMap<Bank, Index>();
function indexOf(bank: Bank): Index {
  let x = index.get(bank);
  if (!x) {
    const set = bank.quizlet ?? [];
    const feats = new Map(set.map((q, i): [string, Feat] => {
      const def = withoutNotes(q.def);
      const tw = words(q.term); const dw = words(def);
      return [q.id, { q, i, n: itemCount(def), len: def.length, tw, dw, aw: new Set([...tw, ...dw]), form: formOf(q.term), offer: !spells(q.term, q.def), echo: [...tw].some((w) => dw.has(w)) }];
    }));
    const df = new Map<string, number>();
    for (const f of feats.values()) for (const w of f.aw) df.set(w, (df.get(w) ?? 0) + 1);
    x = { feats, idf: (w) => Math.log(set.length / (df.get(w) ?? 1)) };
    index.set(bank, x);
  }
  return x;
}

/**
 * Three wrong options drawn from the eight best fits, each by its weight: a clear best fit comes up nearly every time and
 * close ones take turns, so a card seen again can get different options without a poor fit standing in for a good one.
 */
function draw(cands: Feat[], fit: (c: Feat) => number, rand: () => number, k = 3): Feat[] {
  const top = cands.map((c) => ({ c, s: fit(c) })).sort((a, b) => b.s - a.s).slice(0, 8);
  const pool = top.map((x) => ({ c: x.c, w: Math.exp(x.s - top[0].s) }));
  const out: Feat[] = [];
  while (out.length < k && pool.length) {
    let r = rand() * pool.reduce((t, x) => t + x.w, 0);
    const i = pool.findIndex((x) => (r -= x.w) < 0);
    out.push(pool.splice(i < 0 ? pool.length - 1 : i, 1)[0].c);
  }
  return out;
}
/** The k best fits, best first. */
const best = (cands: Feat[], fit: (c: Feat) => number, k: number) => cands.map((c) => ({ c, s: fit(c) })).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.c);

/**
 * A Quizlet card ready to show. Asked as written, it offers four definitions: its own and three that look like it
 * (as many items when the term asks for a count, about as long) from cards on its topic (near it in the set, or sharing
 * its words) that can't also answer it.
 * A card with hand-written wrong options (`lures`: for acronyms and "which of these" questions) uses those.
 * Otherwise it can be asked the other way round (`ask`): its definition, and four terms phrased alike, with the words
 * of its own term blanked out of the definition (`hide`) until it's answered. A definition that repeats its term's
 * words is always asked that way; the rest half the time. Other facts come back unchanged.
 */
export function withChoices(bank: Bank, f: Flash, rand = Math.random): Flash {
  const { feats, idf } = indexOf(bank);
  const a = feats.get(f.id);
  if (!a) return f;
  const me = a.q;
  const sim = (x: Set<string>, y: Set<string>) => { let s = 0; for (const w of x) if (y.has(w)) s += idf(w); return s; };
  const near = (c: Feat) => 3 / (1 + Math.abs(c.i - a.i) / 6) + 0.35 * sim(a.aw, c.aw);
  const others = [...feats.values()].filter((c) => c.q.id !== me.id && !(me.same && c.q.same === me.same));
  if (me.lures) return { ...f, options: [me.def, ...me.lures] };

  const alike = a.offer ? others.filter((c) => c.offer && c.form === a.form && c.q.term !== me.term) : [];
  if (alike.length >= 3 && (a.echo || rand() < 0.5)) {
    const pick = draw(alike, (c) => near(c) - Math.abs(Math.log(c.q.term.length / me.term.length)), rand);
    const hide = [...a.tw].filter((w) => !pick.every((c) => c.tw.has(w))); // a word every option's term shares points to none of them
    return { ...f, ask: a.form === 'name' ? 'term' : 'question', prompt: me.def, options: [me, ...pick.map((c) => c.q)].map((q) => termText(q.term)), hide };
  }

  const cands = others.filter((c) => c.q.def !== me.def);
  const fit = (c: Feat) => near(c) + 0.6 * sim(a.tw, c.dw) - 1.2 * Math.abs(c.n - a.n) - 1.5 * Math.abs(Math.log(c.len / a.len));
  const want = askedCount(me.term) === a.n ? a.n : 0; // a term asking for 4 gets four-item options, so the count gives nothing away
  const same = cands.filter((c) => c.n === want);
  const pick = !want ? draw(cands, fit, rand) : same.length >= 3 ? draw(same, fit, rand) : [...same, ...best(cands.filter((c) => c.n !== want), fit, 3 - same.length)];
  return { ...f, options: [me.def, ...pick.map((c) => c.q.def)] };
}

/** Text split into shown and hidden runs: words whose stem is in `hide`, with the spaces between them, make one hidden run. */
export function hiddenRuns(text: string, hide: readonly string[] = []): [string, boolean][] {
  if (!hide.length) return [[text, false]];
  const h = new Set(hide);
  const out: [string, boolean][] = [];
  const parts = text.split(/([A-Za-z][A-Za-z'-]+)/);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    const between = /^[ \t]+$/.test(p) && out.at(-1)?.[1] && h.has(stem(parts[i + 1] ?? '')); // a space between two hidden words
    const hid = (i % 2 === 1 && h.has(stem(p))) || !!between;
    const last = out.at(-1);
    if (last && last[1] === hid) last[0] += p; else out.push([p, hid]);
  }
  return out;
}
