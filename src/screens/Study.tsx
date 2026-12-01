import { useState } from 'preact/hooks';
import { ctx, useDb } from '../ctx';
import { navigate } from '../router';
import { createSession } from '../lib/actions';
import { buildDrill, drillPool, type DrillSource } from '../lib/assemble';
import { fmtShort, ymd } from '../lib/dates';
import { scaledScore } from '../lib/scoring';
import { dueIds } from '../lib/srs';
import { availableItems, examHistory, formTaken, itemStats } from '../lib/stats';
import { ListLink, Page, Seg } from '../ui/bits';
import { Modal, alertDialog } from '../ui/dialog';
import { openQuiz, startQuiz, startReview } from './Today';
import { FlashSetup } from './Flash';
import type { FlashPool } from '../types';
import { flashCounts } from '../lib/flash';

type Pick = { title: string; src: DrillSource } | null;

export function Study() {
  const db = useDb();
  const [pick, setPick] = useState<Pick>(null);
  const [chooser, setChooser] = useState<'domain' | 'kg' | null>(null);
  const [flashOpen, setFlashOpen] = useState<FlashPool | null>(null);
  const fc = flashCounts(ctx.bank, db);
  const qc = flashCounts(ctx.bank, db, undefined, '', 'quizlet');
  const bp = ctx.bank.blueprint;
  const stats = itemStats(db.attempts);
  const avail = availableItems(ctx.bank, db);
  const count = (src: DrillSource) => drillPool(ctx.bank, db, src).length;
  const due = dueIds(db.srs, ymd(), db.settings.examDate).filter((id) => !db.hidden.includes(id)).length;
  const open = openQuiz();
  const tookA = formTaken(db, 'formA'), tookB = formTaken(db, 'formB');
  const lastScore = (kind: string) => {
    const s = examHistory(db).filter((x) => x.kind === kind).at(-1);
    return s ? `Taken ${fmtShort(s.submittedAt!)} · estimated ${scaledScore((100 * s.result!.raw) / s.result!.scoredCount, db.settings.rawTarget)}` : undefined;
  };
  const drill = (title: string, sub: string, src: DrillSource) => {
    const n = count(src);
    return n ? <ListLink onClick={() => setPick({ title, src })} title={title} sub={sub} right={<span class="badge">{n}</span>} />
      : <div class="list-item off"><span class="li-main"><span class="li-title">{title}</span><span class="li-sub" style={{ display: 'block' }}>{sub}</span></span><span class="badge">None yet</span></div>;
  };
  const seen = avail.filter((i) => stats.has(i.id)).length;

  return (
    <Page title="Study" noBack wide>
      <div class="cols">
      <div>
      <div class="section" style={{ marginTop: 0 }}>
        <h2>Full exams</h2>
        <div class="list">
          <ListLink href="#/start/formA" title="Form A" sub={lastScore('formA') ?? 'Best first: your diagnostic'} right={tookA || !db.attempts.length ? undefined : <span class="badge accent">Start here</span>} />{/* before any practice, Today's warm-up is where to start */}
          <ListLink href="#/start/formB" title="Form B" sub={lastScore('formB') ?? 'A second, separate form'} />
          <ListLink href="#/start/mixed" title="Mixed exam" sub={lastScore('mixed') ?? 'Assembled to the blueprint from unseen and weak-area questions'} />
        </div>
      </div>
      </div>
      <div class="col-tall">
      <div class="section">
        <h2>Drills</h2>
        <div class="list">
          <ListLink onClick={() => setPick({ title: 'Weakest areas', src: { type: 'weak' } })} title="Weakest areas" sub="Weighted by the blueprint and your current accuracy" right={tookA ? <span class="badge accent">Recommended</span> : undefined} />
          <ListLink onClick={() => setChooser('domain')} title="By domain" sub="Six exam domains" />
          <ListLink onClick={() => setChooser('kg')} title="By knowledge group" sub="Thirteen knowledge groups" />
          {drill('Missed questions', 'Last answered wrong', { type: 'missed' })}
          {drill('Flagged questions', 'Flagged in timed sessions', { type: 'flagged' })}
          {drill('Unseen questions', "Available questions you haven't tried", { type: 'unseen' })}
        </div>
      </div>
      </div>
      <div>
      <div class="section">
        <h2>Short sessions</h2>
        <div class="list">
          {fc.total > 0 && <ListLink onClick={() => setFlashOpen('facts')} title="Flash drill" sub="Quick recall: multiple choice and true/false" right={fc.due ? <span class="badge accent">{fc.due} due</span> : fc.practiced === 0 ? <span class="badge accent">New</span> : undefined} />}
          {qc.total > 0 && <ListLink onClick={() => setFlashOpen('quizlet')} title="Quizlet cards" sub={`${qc.total} terms from a shared set: match terms and definitions`} right={qc.due ? <span class="badge accent">{qc.due} due</span> : qc.practiced === 0 ? <span class="badge accent">New</span> : undefined} />}
          <ListLink href="#/start/block" title="Exam-pace block" sub="23 questions in 18 minutes — a fifth of an exam" />
          <ListLink onClick={startQuiz} title="Quick quiz" sub={open ? `Resume: ${open.revealed.length} of ${open.items.length} answered` : '10 questions, about 8 minutes'} />
          {due ? <ListLink onClick={startReview} title="Spaced review" sub="Missed and uncertain questions, timed to your exam date" right={<span class="badge accent">{due} due</span>} />
            : <div class="list-item off"><span class="li-main"><span class="li-title">Spaced review</span><span class="li-sub" style={{ display: 'block' }}>Missed and uncertain questions come back here</span></span><span class="badge">None due</span></div>}
          <ListLink href="#/cards" title="Concept cards" sub={`${ctx.bank.cards.length} cards with spaced review`} />
        </div>
      </div>
      </div>
      </div>

      <p class="small muted mt">
        {seen} of {avail.length} available questions seen. {!tookA || !tookB ? `Questions on ${[!tookA && 'Form A', !tookB && 'Form B'].filter(Boolean).join(' and ')} stay unseen until you take ${!tookA && !tookB ? 'them' : 'it'}.` : 'Both forms are now part of your drill pool.'}
      </p>

      {chooser && (
        <Modal title={chooser === 'domain' ? 'Choose a domain' : 'Choose a knowledge group'} onClose={() => setChooser(null)}>
          <div class="list">
            {(chooser === 'domain' ? bp.domains : bp.kgs).map((x) => {
              const src: DrillSource = chooser === 'domain' ? { type: 'domain', id: x.id as any } : { type: 'kg', id: x.id as any };
              return <ListLink onClick={() => { setChooser(null); setPick({ title: chooser === 'domain' ? `Domain ${x.id}: ${x.name}` : x.name, src }); }} title={chooser === 'domain' ? `${x.id}. ${x.name}` : x.name} sub={`${x.weight}% of the exam · ${count(src)} available`} />;
            })}
          </div>
        </Modal>
      )}
      {pick && <DrillSetup title={pick.title} src={pick.src} onClose={() => setPick(null)} />}
      {flashOpen && <FlashSetup pool={flashOpen} onClose={() => setFlashOpen(null)} />}
    </Page>
  );
}

export function DrillSetup({ title, src, onClose }: { title: string; src: DrillSource; onClose: () => void }) {
  const [mode, setMode] = useState<'tutor' | 'timed'>('tutor');
  const avail = drillPool(ctx.bank, ctx.store.state, src).length;
  const sizes = ['10', '20', '30', '50'].filter((v, i, a) => i === 0 || Number(a[i - 1]) < avail);
  const [n, setN] = useState(sizes.includes('20') ? '20' : '10');
  async function go() {
    const s = buildDrill(ctx.bank, ctx.store.state, src, Number(n), mode === 'timed');
    if (!s) { onClose(); await alertDialog({ title: 'Nothing to drill', body: 'No available questions match this choice yet.' }); return; }
    createSession(s);
    if (mode === 'timed') { const st = Date.now(); ctx.store.putSession({ ...s, startedAt: st, visitAt: st }); }
    onClose(); navigate(`s/${s.id}`);
  }
  return (
    <Modal title={title} onClose={onClose}>
      <p class="small muted">{avail} question{avail === 1 ? '' : 's'} available.</p>
      <div class="field"><span class="label" id="dl-n">Questions</span>
        <Seg name="n" label="Number of questions" value={n} onChange={setN} options={sizes.map((v) => ({ v, label: Number(v) > avail ? `All ${avail}` : v }))} />
      </div>
      <div class="field"><span class="label">Mode</span>
        <Seg name="dm" label="Drill mode" value={mode} onChange={setMode} options={[{ v: 'tutor', label: 'Tutor' }, { v: 'timed', label: 'Timed' }]} />
        <span class="hint">{mode === 'tutor' ? 'See the rationale after each answer.' : `About ${Math.max(1, Math.round((Math.min(Number(n), avail) * ctx.bank.blueprint.exam.secondsPerItem) / 60))} minutes at exam pace (${ctx.bank.blueprint.exam.secondsPerItem} s per question), feedback at the end.`}</span>
      </div>
      <div class="btn-row">
        <button class="btn" onClick={onClose}>Cancel</button>
        <button class="btn primary" onClick={go} disabled={!avail}>Start</button>
      </div>
    </Modal>
  );
}
