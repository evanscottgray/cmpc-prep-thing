#!/usr/bin/env node
// Compiles content/ into public/data/bank.json (the single runtime content file the app fetches).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rd = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const list = (d) => fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.json')).sort() : [];

const items = list('content/items').flatMap((f) => rd(`content/items/${f}`));
const cards = list('content/cards').flatMap((f) => rd(`content/cards/${f}`));
const flash = list('content/flash').flatMap((f) => rd(`content/flash/${f}`));
const quizlet = list('content/quizlet').flatMap((f) => rd(`content/quizlet/${f}`)); // kept in set order (distractors come from nearby cards)
// Cards that could answer each other share a `same` key, so neither is offered as a wrong option for the other.
const same = new Map((fs.existsSync(path.join(ROOT, 'content/quizlet-apart.json')) ? rd('content/quizlet-apart.json').groups : []).flatMap((g) => g.map((id) => [id, g[0]])));
// Single pairs kept apart where a whole group would be too much ("characteristics of CBT" and each wave of CBT).
const pairs = fs.existsSync(path.join(ROOT, 'content/quizlet-apart.json')) ? rd('content/quizlet-apart.json').pairs ?? [] : [];
const apart = (id) => pairs.filter((p) => p.includes(id)).map((p) => p.find((x) => x !== id));
// Hand-written wrong options for cards the set can't supply fair ones for (acronyms, "which of these" questions).
const lures = fs.existsSync(path.join(ROOT, 'content/quizlet-lures.json')) ? rd('content/quizlet-lures.json').lures : {};
// Sections of the set by topic: wrong options come from the card's own section first.
const topic = new Map(Object.entries(fs.existsSync(path.join(ROOT, 'content/quizlet-topics.json')) ? rd('content/quizlet-topics.json').topics : {}).flatMap(([t, ids]) => ids.map((id) => [id, t])));
const bp = rd('content/blueprint.json');
const refs = rd('content/references.json').refs;

items.sort((a, b) => a.id.localeCompare(b.id));
flash.sort((a, b) => a.id.localeCompare(b.id));
const KG_ORDER = bp.kgs.map((k) => k.id);
cards.sort((a, b) => KG_ORDER.indexOf(a.kg) - KG_ORDER.indexOf(b.kg) || (a.category ? 0 : 1) - (b.category ? 0 : 1) || 0);

const usedRefs = new Set([...items.flatMap((i) => i.refs), ...cards.flatMap((c) => c.refs || []), ...flash.flatMap((f) => f.refs)]);
const refOut = Object.fromEntries(Object.entries(refs).filter(([k]) => usedRefs.has(k)).map(([k, v]) => [k, { s: v.short, c: v.citation }]));

// Card bodies are written as one block; split them into short paragraphs so they read well on a phone.
const ABBR = /(?:\b(?:e\.g|i\.e|vs|etc|al|Dr|Mr|Ms|Mrs|St|No|approx)\.|\b[A-Z]\.)$/;
function paragraphs(text) {
  const sentences = [];
  for (const part of text.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9])/)) {
    if (sentences.length && ABBR.test(sentences.at(-1))) sentences[sentences.length - 1] += ` ${part}`; else sentences.push(part);
  }
  const out = [];
  for (const s of sentences) {
    const max = out.length <= 1 ? 30 : 48; // words: a short lead, then longer paragraphs
    const n = out.length ? out.at(-1).split(' ').length : Infinity;
    if (n + s.split(' ').length <= max) out[out.length - 1] += ` ${s}`; else out.push(s);
  }
  return out;
}

const body = {
  blueprint: { domains: bp.domains, kgs: bp.kgs, grid: bp.grid, unscoredPerForm: bp.unscoredPerForm, exam: bp.exam },
  items: items.map((i) => ({
    id: i.id, pool: i.pool, scored: i.scored, domain: i.domain, kg: i.kg, topic: i.topic,
    cog: i.cognitive, diff: i.difficulty, fmt: i.format, ctx: i.context,
    stem: i.stem, options: i.options, answer: i.answer, rationales: i.rationales, takeaway: i.takeaway, refs: i.refs,
  })),
  cards: cards.map(({ _file, body, ...c }) => ({ ...c, body: paragraphs(body) })),
  refs: refOut,
  ...(flash.length ? { flash: flash.map(({ _file, ...f }) => f) } : {}),
  ...(quizlet.length ? { quizlet: quizlet.map(({ id, term, def }) => ({ id, term, def, ...(same.has(id) ? { same: same.get(id) } : {}), ...(apart(id).length ? { apart: apart(id) } : {}), ...(topic.has(id) ? { topic: topic.get(id) } : {}), ...(lures[id] ? { lures: lures[id] } : {}) })) } : {}),
};
const json = JSON.stringify(body);
const version = crypto.createHash('sha256').update(json).digest('hex').slice(0, 12);
fs.mkdirSync(path.join(ROOT, 'public/data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'public/data/bank.json'), JSON.stringify({ version, ...body }));
console.log(`bank.json: ${items.length} items, ${cards.length} cards, ${flash.length} flash facts, ${quizlet.length} Quizlet cards, ${Object.keys(refOut).length} refs, version ${version}, ${(json.length / 1024).toFixed(0)} KB`);
