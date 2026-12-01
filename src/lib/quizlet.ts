import type { Bank, Flash, QuizletCard } from '../types';

// How a Quizlet card is asked. The cards stay as their author wrote them. What changes is which wrong options sit
// beside the answer and which way round the card is asked, so the answer can't be picked out by its look alone:
// how many items it lists, the letters of an acronym, the term's own words repeated in it, or an option seen before.

const NOTE = /^\*\*[\s\S]*\*\*$/; // a whole line in bold: the author's note

/** A definition split into plain and bold runs: only paired `**…**` is bold; a lone `**` stays as typed. */
export const boldRuns = (text: string): [string, boolean][] =>
  text.split(/(\*\*[\s\S]+?\*\*)/).filter(Boolean).map((t) => (/^\*\*[\s\S]+\*\*$/.test(t) ? [t.slice(2, -2), true] : [t, false]));

/** The text without its whole-line **notes** (a note would mark the answer). */
export const withoutNotes = (text: string) => text.split('\n').filter((l) => !NOTE.test(l.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
/** As shown before answering: no notes, and no stray unpaired "**" (only the author's own card has one). */
const plain = (text: string) => { const t = withoutNotes(text); return (t.match(/\*\*/g) ?? []).length % 2 ? t.replace(/\s*\*\*\s*$/, '').trim() : t; };

const WORD_N: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
/** The count a term names ("the 4 stages", "six tenets", "5R's"), or 0. Years, versions and test names (ACSI-28) aren't counts. */
export function askedCount(term: string): number {
  const t = term.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b[a-z]+-\d+\b/g, ' ');
  const m = t.match(/\b(\d{1,2})(?=\s|c's|r's|$)/) ?? t.match(/\b(two|three|four|five|six|seven|eight|nine)\b/);
  const n = m ? WORD_N[m[1]] ?? Number(m[1]) : 0;
  return n >= 2 && n <= 12 ? n : 0;
}

/**
 * How many items a learner would count in a definition: its numbered or bulleted lines when it has two or more, else
 * its lines less any lead-in ("…:") and notes. One line of short comma-separated items ("forming, storming, …") counts its parts.
 */
export function itemCount(def: string): number {
  const lines = def.split('\n').map((l) => l.trim()).filter((l) => l && !NOTE.test(l));
  const marked = Math.max(lines.filter((l) => /^\d+\.\s/.test(l)).length, lines.filter((l) => /^-/.test(l)).length);
  if (marked >= 2) return marked;
  const body = lines.filter((l) => !/:$/.test(l));
  const parts = body.length === 1 ? body[0].split(/,\s*(?:and\s+)?/) : [];
  return parts.length >= 3 && parts.every((p) => p.trim().split(/\s+/).length <= 3) ? parts.length : body.length;
}

const STOP = new Set(('the and for with from that this what which are some does did their they there have has had been explain describe according '
  + 'provide example following when where why how who about into than more most also used will them were other only such each both being make '
  + 'made can could would should these those then over under just like well very not but all any its our your though model theory approach').split(' '));
/** A word as matched: lower case, without a possessive or plural ("injuries" → "injury"; "stress" stays). */
export const stem = (w: string) => {
  const s = w.toLowerCase().replace(/'s?$/, '');
  return s.length > 4 && s.endsWith('ies') ? `${s.slice(0, -3)}y` : s.length > 3 && /[^s]s$/.test(s) ? s.slice(0, -1) : s;
};
/**
 * Two words match when equal, when one is the other with a prefix ("countertransference", "amotivation", "reinjury"),
 * or when they share a start of 5 letters or more covering most of both ("catastrophe" and "catastrophic"; not "posit"
 * and "positive", nor "ability" and "reliability").
 */
const PREFIX = /^(a|bio|counter|dis|dys|in|inter|intra|ir|non|para|pre|psycho|re|sub|trans|un)$/;
export function same(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length >= 5 && l.endsWith(s) && PREFIX.test(l.slice(0, l.length - s.length))) return true;
  let p = 0; while (p < s.length && a[p] === b[p]) p++;
  return p >= 5 && p >= 0.75 * s.length && p >= 0.65 * l.length;
}
const has = (ws: readonly string[], w: string) => ws.some((x) => same(x, w));
const tokens = (s: string) => s.match(/[A-Za-z][A-Za-z']*/g) ?? []; // hyphenated words count as two
/** The words that carry meaning, as matched. */
const meant = (w: string) => w.length >= 3 && !STOP.has(w.toLowerCase()) && !STOP.has(stem(w));
export const words = (s: string) => [...new Set(tokens(s).filter(meant).map(stem))];

const acronyms = (term: string) => (term.match(/\b[A-Z][A-Z-]*[A-Z]\b/g) ?? []).map((x) => x.replace(/-/g, '')).filter((x) => x.length >= 3);
const initials = (text: string) => (text.match(/[A-Za-z][A-Za-z'-]*/g) ?? []).filter((w) => !/^(of|and|the|for|to|in|a|an)$/i.test(w)).map((w) => w[0]).join('').toUpperCase();
/** Whether a text spells out an acronym in the term, by the first letters of its lines or words. */
function spells(term: string, text: string): boolean {
  const acr = acronyms(term);
  if (!acr.length) return false;
  const byLine = text.split('\n').map((l) => l.replace(/^[^A-Za-z]+/, '')[0] ?? '').join('').toUpperCase();
  return acr.some((x) => byLine.includes(x) || initials(text).includes(x));
}

const tidy = (lines: string[]) => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
/** What a card's definition shows before it's answered: no notes, and no line that just spells out the term's acronym ("(Individual zones of optimal functioning)"). */
function shownDef(q: QuizletCard): string {
  const text = plain(q.def);
  if (q.lures) return text; // hand-written options spell the same letters
  return tidy(text.split('\n').filter((l) => !(l.length < 60 && spells(q.term, l))));
}
/**
 * Options less the lines they all share at the start or the end (a lead-in, a shared definition, a closing line), which
 * say nothing about which is right. Lines shared in the middle, or moved between sections, stay; so does a short heading
 * ("Leader development:").
 */
function unshared(opts: string[]): string[] {
  const rows = opts.map((o) => o.split('\n').map((l) => l.trim()));
  const heading = (l: string) => l.length < 30 && /:$/.test(l);
  const run = (at: (r: string[], i: number) => string | undefined) => {
    let n = 0;
    while (rows.every((r) => n < r.length - 1 && at(r, n) === at(rows[0], n))) n++;
    return n;
  };
  const head = run((r, i) => r[i]);
  const tail = run((r, i) => r[r.length - 1 - i]);
  return rows.map((r) => tidy(r.filter((l, i) => !(l && !heading(l) && (i < head || i >= r.length - tail)))));
}

/**
 * How a term is phrased. Asked the other way round, all four options are phrased alike, so the phrasing gives nothing
 * away: names with names, comparisons ("X vs Y") with comparisons, "what is" with "what is", "what are" with "what are",
 * a count that matches the answer with the same count, "provide an example" with its kind, and a "when" or "where"
 * (answered "when they…", "at the…") with its own kind.
 */
const QWORD = /^(what|which|how|why|where|when|who|describe|explain|provide|according|define|list|name)\b/i;
export function formOf(term: string, items = 0): string {
  const t = term.trim().toLowerCase();
  if (/\bvs?\b\.?/.test(t)) return 'pair';
  const n = askedCount(term) === items ? items : 0;
  if (!QWORD.test(t)) return n ? `name ${n}` : 'name';
  if (n) return /\band (what|why|how)\b/.test(t) ? `asks ${n} and` : `asks ${n}`; // "…and what are they used for?" asks for more than the list
  const wh = t.match(/^(?:according to [^,?]*?\s)?(when|where)\b/)?.[1]; // answered "when they…", "at the … level"
  if (wh) return wh;
  if (/^provide an example\b/.test(t)) return 'example';
  const q = t.replace(/^according to [^,?]*,\s*/, '');
  return /^((what|which)\s+(\w+\s+)?(are|were|do)\b|which\s+\w+s\b|list\b)/.test(q) ? 'many' : 'one';
}
/** A term shown as an option: it starts with a capital and a name loses a trailing "?" (the author typed some each way), so neither gives anything away. */
export const termText = (term: string) => { const t = QWORD.test(term.trim()) ? term : term.replace(/\s*\?$/, ''); return t[0].toUpperCase() + t.slice(1); };

interface Feat { q: QuizletCard; i: number; shown: string; n: number; len: number; dash: boolean; lead: boolean; tw: string[]; dw: string[]; aw: string[]; lines: string[][]; form: string; echo: boolean }
interface Index { feats: Map<string, Feat>; idf: (w: string) => number }
const index = new WeakMap<Bank, Index>();
function indexOf(bank: Bank): Index {
  let x = index.get(bank);
  if (!x) {
    const set = bank.quizlet ?? [];
    const feats = new Map(set.map((q, i): [string, Feat] => {
      const shown = shownDef(q);
      const n = itemCount(shown);
      const tw = words(q.term); const dw = words(shown);
      return [q.id, { q, i, shown, n, len: shown.length, dash: /^-/m.test(shown), lead: /:$/m.test(shown), tw, dw, aw: [...new Set([...tw, ...dw])], lines: shown.split('\n').map(words).filter((l) => l.length), form: formOf(q.term, n), echo: tw.some((w) => has(dw, w)) }];
    }));
    const df = new Map<string, number>();
    for (const f of feats.values()) for (const w of f.aw) df.set(w, (df.get(w) ?? 0) + 1);
    x = { feats, idf: (w) => Math.min(3, Math.log(set.length / (df.get(w) ?? 1))) }; // capped, so one rare shared word doesn't make a topic
    index.set(bank, x);
  }
  return x;
}

/** One card nearby lists the other as an item ("Piaget's stages" has "1. sensorimotor"): a list isn't a wrong definition of its own item, nor its item a wrong name for it. */
const lists = (p: Feat, c: Feat) => p.n >= 3 && Math.abs(p.i - c.i) <= 8 && p.lines.some((l) => l.every((w) => c.tw.includes(w)));
const kin = (a: Feat, c: Feat) => lists(a, c) || lists(c, a);

/**
 * Three wrong options (or fewer) drawn from the eight best fits (none far below the third), each by its weight, and at most one from a group of cards
 * that answer alike (offered together, both would be ruled out at once). A clear best fit comes up nearly every time and
 * close ones take turns, so a card seen again can get different options without a poor fit standing in for a good one.
 */
function draw(cands: Feat[], fit: (c: Feat) => number, rand: () => number, k = 3): Feat[] {
  const ranked = cands.map((c) => ({ c, s: fit(c) })).sort((a, b) => b.s - a.s);
  const floor = (ranked[k - 1]?.s ?? -Infinity) - 1.5; // well below the k-th best fit is a poor fit: it never stands in for a good one
  const top = ranked.filter((x) => x.s >= floor).slice(0, 8);
  const pool = top.map((x) => ({ c: x.c, w: Math.exp(x.s - top[0].s) }));
  const out: Feat[] = [];
  while (out.length < k && pool.length) {
    let r = rand() * pool.reduce((t, x) => t + x.w, 0);
    const i = pool.findIndex((x) => (r -= x.w) < 0);
    const c = pool.splice(i < 0 ? pool.length - 1 : i, 1)[0].c;
    if (!c.q.same || !out.some((o) => o.q.same === c.q.same)) out.push(c);
  }
  for (const { c } of ranked) { // too few left after a group's second card was skipped: the next best fits
    if (out.length >= k) break;
    if (!out.includes(c) && (!c.q.same || !out.some((o) => o.q.same === c.q.same))) out.push(c);
  }
  return out;
}

/**
 * A Quizlet card ready to show. Asked as written, it offers four definitions: its own and three that look like it
 * (as many items when the term asks for a count, a list for a list, about as long) from cards on its topic (its section
 * of the set, shared words, nearness) that can't also answer it. A card with hand-written wrong options (`lures`: acronyms,
 * lettered lists, "which of these" questions) uses those, and their answers are never offered elsewhere, where they'd
 * become familiar. A card can instead be asked the other way round (`ask`): its definition, and four terms phrased
 * alike from its own section of the set, with the words of the four terms blanked out of the definition (`hide`) until
 * it's answered. A definition that repeats its term is asked that way whenever it can be; the rest half the time.
 * `before` is what's shown until the card is answered. Other facts come back unchanged.
 */
export function withChoices(bank: Bank, f: Flash, rand = Math.random): Flash {
  const { feats, idf } = indexOf(bank);
  const a = feats.get(f.id);
  if (!a) return f;
  const me = a.q;
  const sim = (x: readonly string[], y: readonly string[]) => { let s = 0; for (const w of x) if (has(y, w)) s += idf(w); return s; };
  const near = (c: Feat) => (a.q.topic && c.q.topic === a.q.topic ? 2.5 : 0) + 1.5 / (1 + Math.abs(c.i - a.i) / 6) + 0.4 * sim(a.aw, c.aw);
  const others = [...feats.values()].filter((c) => c.q.id !== me.id && !(me.same && c.q.same === me.same) && !me.apart?.includes(c.q.id) && !c.q.apart?.includes(me.id) && !kin(a, c));
  if (me.lures) return { ...f, options: [me.def, ...me.lures], before: { options: unshared([a.shown, ...me.lures.map(plain)]) } };

  const back = rand() < 0.5; // drawn every time, so a card's chances don't depend on what else it could do
  if (!spells(me.term, a.shown)) {
    // phrased alike and from its own section (a term on another topic is a giveaway); a hand-written card's term is phrased oddly ("What does OARS stand for…?")
    const alike = others.filter((c) => c.form === a.form && c.q.topic === me.topic && c.q.term !== me.term && !c.q.lures && !spells(c.q.term, a.shown));
    if (alike.length >= 3 && (a.echo || back)) {
      const seen = words(a.shown);
      const echoed = a.tw.filter((w) => has(a.dw, w));
      const extra = (c: Feat) => c.tw.filter((w) => !has(a.tw, w) && has(seen, w)).length; // its words in the definition would be blanked too
      const sharing = (c: Feat) => echoed.filter((w) => has(c.tw, w)).length; // sharing the words the definition repeats keeps them showing
      const fitT = (c: Feat) => near(c) - Math.abs(Math.log(c.q.term.length / me.term.length)) - 1.5 * extra(c) + sharing(c) - ((c.n >= 2) !== (a.n >= 2) ? 1.5 : 0); // "factors that…" names a list, not a model
      for (let tries = 0; tries < 6; tries++) { // a draw that blanks too much is drawn again, then the card is asked as written
        const pick = draw(alike, fitT, rand);
        const terms = [me, ...pick.map((c) => c.q)].map((q) => q.term);
        const all = terms.map(words);
        const hide = [...new Set(all.flat())].filter((w) => !all.every((t) => has(t, w))); // a word every option's term has points to none of them
        const runs = hiddenRuns(a.shown, hide).filter(([, h]) => h);
        const blanked = runs.reduce((t, [x]) => t + tokens(x).filter(meant).length, 0);
        if (pick.length === 3 && runs.length <= 8 && blanked <= Math.max(2, Math.ceil(tokens(a.shown).filter(meant).length / 3))) { // more and it's a puzzle, not a card
          return { ...f, ask: a.form === 'name' ? 'term' : 'question', prompt: me.def, options: terms.map(termText), hide, before: { prompt: a.shown } };
        }
      }
    }
  }

  const cands = others.filter((c) => c.q.def !== me.def && !c.q.lures);
  const echoed = a.tw.filter((w) => has(a.dw, w)); // the term's words its answer repeats: a wrong option repeating them too hides that
  const shape = a.n !== 2 || /^(many|asks|name \d|pair)/.test(a.form) ? 1 : 0.4; // a one-liner beside lists, or a list beside one-liners, stands out
  const list = a.n === 2 ? 1 : 2;
  const fit = (c: Feat) => near(c) + 0.6 * sim(echoed, c.dw) - shape * (0.6 * Math.min(3, Math.abs(c.n - a.n)) + ((c.n >= 2) !== (a.n >= 2) ? list : 0))
    - (c.dash !== a.dash ? 0.5 : 0) - (c.lead !== a.lead ? 0.5 : 0) - Math.abs(Math.log(c.len / a.len));
  const want = askedCount(me.term) === a.n ? a.n : 0; // a term asking for 4 gets four-item options, so the count gives nothing away
  const counted = cands.filter((c) => c.n === want);
  const pick = !want ? draw(cands, fit, rand) : counted.length >= 3 ? draw(counted, fit, rand) : [...counted, ...draw(cands.filter((c) => c.n !== want), fit, rand, 3 - counted.length)];
  return { ...f, options: [me.def, ...pick.map((c) => c.q.def)], before: { options: [a.shown, ...pick.map((c) => c.shown)] } };
}

/** Text split into shown and hidden runs: words matching one in `hide`, with the spaces between them, make one hidden run. */
export function hiddenRuns(text: string, hide: readonly string[] = []): [string, boolean][] {
  if (!hide.length) return [[text, false]];
  const out: [string, boolean][] = [];
  const parts = text.split(/([A-Za-z][A-Za-z']*)/);
  const hid = (w: string) => meant(w) && has(hide, stem(w));
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    const between = /^[ \t-]+$/.test(p) && out.at(-1)?.[1] && hid(parts[i + 1] ?? ''); // a space or hyphen between two hidden words
    const h = (i % 2 === 1 && hid(p)) || !!between;
    const last = out.at(-1);
    if (last && last[1] === h) last[0] += p; else out.push([p, h]);
  }
  return out;
}
