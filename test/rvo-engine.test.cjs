'use strict';
// Reliability Virtual Office — moteur de démonstration : jobs, événements, consentement, Telegram simulé.
const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const { DemoEngine } = loadTs('src/shared/rvo/engine.ts');

function manualClock(start = '2026-12-07T08:00:00Z') {
  let t = Date.parse(start);
  let q = [];
  let seq = 0;
  return {
    now: () => new Date(t),
    setTimeout: (fn, ms) => { const h = ++seq; q.push({ h, at: t + ms, fn }); return h; },
    clearTimeout: (h) => { q = q.filter((x) => x.h !== h); },
    run(max = 5000) {
      for (let i = 0; i < max && q.length; i++) {
        q.sort((a, b) => a.at - b.at || a.h - b.h);
        const next = q.shift();
        t = Math.max(t, next.at);
        next.fn();
      }
    },
    advance(ms) { t += ms; }
  };
}

function setup() {
  const clock = manualClock();
  const engine = new DemoEngine({ clock, tickMs: 10 });
  return { clock, engine };
}

test('KPI : aperçu → validation humaine → publication simulée, sans doublon au rejeu', () => {
  const { clock, engine } = setup();
  const r = engine.startJob('kpi.preview');
  assert.ok(r.ok);
  // Pas de double lancement sur le même poste.
  assert.equal(engine.startJob('kpi.preview').error, 'BUSY');
  clock.run();
  assert.equal(engine.snapshots().kpi.state, 'WAITING_REVIEW');
  const p = engine.world.kpi.preview;
  assert.equal(engine.commitKpi('autre-lot').ok, false);
  assert.ok(engine.commitKpi(p.batchId).ok);
  clock.run();
  assert.equal(engine.snapshots().kpi.state, 'SUCCEEDED');
  const size = engine.world.kpi.destination.length;
  engine.startJob('kpi.preview');
  clock.run();
  assert.equal(engine.world.kpi.preview.totals.nouvelles, 0);
  engine.commitKpi(engine.world.kpi.preview.batchId);
  clock.run();
  assert.equal(engine.world.kpi.destination.length, size);
  // Les événements sont strictement ordonnés et monotones.
  const ids = engine.events.map((e) => e.event_id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.ok(engine.events.every((e) => e.mode === 'simulation'));
});

test('KPI : progression réelle (jamais > total) et échec propre sur classeur verrouillé', () => {
  const { clock, engine } = setup();
  engine.setKpiLocked(true);
  engine.startJob('kpi.preview');
  clock.run();
  engine.commitKpi(engine.world.kpi.preview.batchId);
  clock.run();
  assert.equal(engine.snapshots().kpi.state, 'FAILED');
  for (const e of engine.events) if (e.progress && e.progress.total !== null) assert.ok(e.progress.completed <= e.progress.total);
  assert.equal(engine.world.kpi.destination.length, 3);
});

test('Vibration : fiche manquante bloque, import partiel seulement sur décision explicite', () => {
  const { clock, engine } = setup();
  const { job } = engine.startJob('vibration.prepare');
  clock.run();
  assert.equal(engine.snapshots().vibration.state, 'WAITING_INPUT');
  engine.resume(job.id, { kind: 'allow_partial' });
  clock.run();
  assert.equal(engine.snapshots().vibration.state, 'PARTIAL');
  assert.equal(engine.world.vibration.lastImport.partial, true);
  // Après dépôt de la 4ᵉ fiche : import complet, sans réimporter les mesures déjà prises.
  engine.dropVibrationSheet();
  engine.startJob('vibration.prepare');
  clock.run();
  assert.equal(engine.snapshots().vibration.state, 'SUCCEEDED');
  assert.ok(engine.world.vibration.lastImport.duplicates > 0);
});

test('Maximo : connexion, revue, consentement local, revalidation après modification concurrente', () => {
  const { clock, engine } = setup();
  const { job } = engine.startJob('maximo.review');
  clock.run();
  assert.equal(engine.snapshots().maximo.state, 'WAITING_AUTH');
  engine.resume(job.id, { kind: 'login' });
  clock.run();
  assert.equal(engine.snapshots().maximo.state, 'WAITING_REVIEW');
  const rv = engine.world.maximo.review;
  const req = { reviewId: rv.id, reviewVersion: rv.version, reviewHash: rv.hash, wonums: ['DEMO-7001', 'DEMO-7002'], acknowledged: true, origin: 'local' };
  assert.equal(engine.confirmMaximo({ ...req, origin: 'telegram' }).error, 'REMOTE_ORIGIN');
  engine.setLink(false);
  assert.equal(engine.confirmMaximo(req).error, 'LINK_DOWN');
  engine.setLink(true);
  const ok = engine.confirmMaximo(req);
  assert.ok(ok.ok);
  engine.simulateConcurrentChange('DEMO-7002');
  clock.run();
  assert.equal(engine.snapshots().maximo.state, 'PARTIAL');
  const res = engine.job(job.id).result;
  assert.equal(res.summary['approuvés réels'], 0);
  assert.equal(res.summary['à revalider'], 1);
});

test('Manager : bilan du jour = collecte parallèle et synthèse sourcée', () => {
  const { clock, engine } = setup();
  engine.askManager('Bilan du jour');
  const plan = engine.world.manager.chat.find((c) => c.kind === 'plan');
  assert.ok(engine.launchPlan(plan.id, ['manager.daily_brief']).ok);
  assert.equal(engine.launchPlan(plan.id, ['manager.daily_brief']).ok, false); // pas de double lancement
  clock.run();
  const brief = engine.world.manager.briefs[0];
  assert.equal(brief.lines.length, 4);
  assert.ok(brief.lines.every((l) => l.source !== '—'));
  assert.equal(brief.lines.find((l) => l.worker === 'kpi').status, 'en attente');
  assert.equal(brief.lines.find((l) => l.worker === 'assistant').status, 'fait');
  const children = engine.jobs.filter((j) => j.parentId);
  assert.ok(children.every((j) => j.correlationId === children[0].correlationId));
});

test('Manager : demande interdite refusée, aucune tâche créée', () => {
  const { engine } = setup();
  const before = engine.jobs.length;
  assert.equal(engine.askManager('Approuve tous les OT Maximo').kind, 'refused');
  assert.equal(engine.startJob('shell.exec').ok, false);
  assert.equal(engine.jobs.length, before);
});

test('Annulation coopérative', () => {
  const { clock, engine } = setup();
  const { job } = engine.startJob('vibration.prepare');
  clock.run();
  engine.cancel(job.id);
  clock.run();
  assert.equal(engine.snapshots().vibration.state, 'CANCELLED');
  assert.ok(engine.events.some((e) => e.state === 'CANCELLING'));
});

test('Liaison coupée : états figés puis resynchronisation par snapshot', () => {
  const { clock, engine } = setup();
  engine.setLink(false);
  engine.startJob('admin.sync');
  clock.run();
  assert.equal(engine.snapshots().assistant.state, 'IDLE');
  engine.setLink(true);
  assert.equal(engine.snapshots().assistant.state, 'SUCCEEDED');
});

test('Telegram simulé : appairage, refus et aucune mutation à distance', () => {
  const { clock, engine } = setup();
  assert.ok(engine.telegramIncoming('/status').rejected); // désactivé par défaut
  engine.setTelegramEnabled(true);
  assert.ok(engine.telegramIncoming('/status').rejected); // non appairé
  const code = engine.createPairingCode();
  assert.ok(engine.telegramIncoming('/start 000000').rejected);
  assert.equal(engine.telegramIncoming(`/start ${code}`).rejected, null);
  assert.ok(engine.telegramIncoming('/status', { fromId: 999 }).rejected);
  assert.ok(engine.telegramIncoming('/status', { chatType: 'group' }).rejected);
  assert.ok(engine.telegramIncoming('/status', { forwarded: true }).rejected);
  assert.ok(engine.telegramIncoming('/status', { replayLast: true }).rejected);
  const refuse = engine.telegramIncoming('approuve les OT');
  assert.match(refuse.reply, /ne peut pas être prise depuis Telegram/);
  const prep = engine.telegramIncoming('/maximo');
  assert.equal(prep.action, 'maximo.review');
  clock.run();
  assert.equal(engine.snapshots().maximo.state, 'WAITING_AUTH');
  // Aucun message sortant ne contient de coût ou d'identifiant d'OT.
  for (const m of engine.telegram.outbox) assert.doesNotMatch(m.text, /DEMO-\d|\d{3,} ?DEMO|coût/i);
  // Code expiré
  engine.telegram.revoke();
  const c2 = engine.createPairingCode();
  clock.advance(6 * 60_000);
  assert.ok(engine.telegramIncoming(`/start ${c2}`).rejected);
});

test('Planification : prochaine exécution en Africa/Tunis et clé unique par jour', () => {
  const { clock, engine } = setup();
  const s = engine.world.schedules.find((x) => x.id === 's3');
  // 2026-12-07 08:00Z = 09:00 Tunis (lundi) → prochaine exécution 08:00 Tunis mardi.
  assert.equal(engine.nextRun(s), '2026-12-08T07:00:00.000Z');
  assert.ok(engine.runSchedule('s1').ok);
  clock.run();
  engine.commitKpi(engine.world.kpi.preview.batchId);
  clock.run();
  const n = engine.jobs.length;
  engine.runSchedule('s1');
  assert.equal(engine.jobs.length, n); // même clé module/date → pas de doublon
  engine.setSchedule('s3', false);
  assert.equal(engine.nextRun(s), null);
});

test('Assistant : modification d’un brouillon après validation invalide la validation', () => {
  const { engine } = setup();
  const d = engine.world.admin.drafts[0];
  assert.equal(engine.validateDraft('d1', d.version + 1).ok, false);
  assert.ok(engine.validateDraft('d1', d.version).ok);
  assert.ok(d.validatedHash);
  engine.updateDraft('d1', { body: 'autre texte' });
  assert.equal(d.validatedHash, null);
  assert.equal(d.state, 'brouillon');
  engine.updateDeadline('e3', 'postpone', 7);
  assert.equal(engine.world.admin.deadlines.find((x) => x.id === 'e3').version, 2);
});
