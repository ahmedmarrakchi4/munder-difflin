'use strict';
// Reliability Virtual Office — règles métier déterministes (KPI, vibration, Maximo, assistant, courtier).
const test = require('node:test');
const assert = require('node:assert/strict');
const loadTs = require('./load-ts.cjs');

const C = loadTs('src/shared/rvo/contracts.ts');
const K = loadTs('src/shared/rvo/kpi.ts');
const V = loadTs('src/shared/rvo/vibration.ts');
const M = loadTs('src/shared/rvo/maximo.ts');
const A = loadTs('src/shared/rvo/admin.ts');
const B = loadTs('src/shared/rvo/commands.ts');
const F = loadTs('src/shared/rvo/fixtures.ts');

const NOW = new Date('2026-12-07T08:00:00Z');

test('contrat événement : validation stricte et réduction idempotente', () => {
  const ev = { schema_version: 1, event_id: 104, run_id: 'demo-kpi-01', worker_id: 'kpi', mode: 'simulation', state: 'RUNNING', stage: 'VALIDATE_ROWS', progress: { completed: 42, total: 100, unit: 'rows' }, message: 'Contrôle des lignes', level: 'info', timestamp: '2026-12-04T07:30:00+01:00' };
  assert.ok(C.parseEvent(ev));
  assert.equal(C.parseEvent({ ...ev, schema_version: 2 }), null);
  assert.equal(C.parseEvent({ ...ev, worker_id: 'hacker' }), null);
  assert.equal(C.parseEvent({ ...ev, progress: { completed: 120, total: 100, unit: 'rows' } }), null);
  const s1 = C.reduceSnapshots(C.emptySnapshots(), [ev]);
  assert.equal(s1.kpi.state, 'RUNNING');
  // Un événement obsolète ou dupliqué n'écrase pas l'état.
  const s2 = C.reduceSnapshots(s1, [{ ...ev, event_id: 90, state: 'FAILED' }, ev]);
  assert.equal(s2.kpi.state, 'RUNNING');
  assert.equal(C.progressRatio({ completed: 3, total: null, unit: 'x' }), null);
  assert.equal(C.stateLabel('SUCCEEDED', 'simulation'), 'Simulation terminée');
});

test('KPI : nouvelles, identiques, corrections et rejets motivés', () => {
  const { rows, totals } = K.compareKpi(F.kpiSourceRows(NOW), F.kpiDestination(NOW), F.KPI_REFERENTIAL);
  assert.equal(totals.lues, 14);
  assert.equal(totals.identiques, 2);
  assert.equal(totals.corrigees, 1);
  const reasons = rows.filter((r) => r.verdict === 'rejeté').flatMap((r) => r.reasons).join(' | ');
  assert.match(reasons, /Durée négative/);
  assert.match(reasons, /Classification inconnue/);
  assert.match(reasons, /Doublon dans la source/);
  assert.match(reasons, /hors référentiel/);
  assert.match(reasons, /fin manquante/i);
  // Un OT avec deux événements n'est pas un doublon.
  assert.equal(rows.filter((r) => r.source.ot === '0045123' && r.verdict === 'nouveau').length, 2);
  // Zéros initiaux préservés, événement traversant minuit calculé.
  const midnight = rows.find((r) => r.source.ot === '0045130');
  assert.equal(midnight.normalized.ot, '0045130');
  assert.equal(midnight.normalized.durationMin, 80);
});

test('KPI : rejouer le lot publié ne crée aucun doublon', () => {
  const src = F.kpiSourceRows(NOW);
  const first = K.compareKpi(src, F.kpiDestination(NOW), F.KPI_REFERENTIAL);
  const dest = K.applyKpi(F.kpiDestination(NOW), first.rows);
  const again = K.compareKpi(src, dest, F.KPI_REFERENTIAL);
  assert.equal(again.totals.nouvelles, 0);
  assert.equal(again.totals.corrigees, 0);
  assert.equal(K.applyKpi(dest, again.rows).length, dest.length);
});

test('Vibration : cellule vide = manquante, alias inconnu en attente, gE non évalué sans seuil dédié', () => {
  const sheets = [1, 2, 3, 4].map((v) => F.vibSheet(v, NOW));
  const r = V.normalizeSheets(sheets, F.VIB_REFERENTIAL);
  assert.ok(r.pending.some((p) => p.raw === 'Doseur farine X7'));
  const missing = r.measurements.filter((m) => m.value === null);
  assert.ok(missing.length >= 1);
  assert.ok(missing.every((m) => V.evaluate(m, F.VIB_THRESHOLDS) === 'manquante'));
  const ge = r.measurements.find((m) => m.equipment === 'DEMO-C1-M' && m.parameter === 'envelope_gE');
  assert.equal(V.evaluate(ge, F.VIB_THRESHOLDS), 'non évalué');
  // Rejeu : toutes les mesures sont reconnues comme déjà importées.
  const again = V.normalizeSheets(sheets, F.VIB_REFERENTIAL, new Set(r.measurements.map((m) => m.id)));
  assert.equal(again.measurements.length, 0);
  assert.equal(again.duplicates, r.measurements.length);
  assert.deepEqual(V.checkSheets(4, sheets.slice(0, 3)).map((c) => c.valid), [true, true, true, false]);
});

test('Vibration : tendance sans variation relative si la référence vaut zéro', () => {
  assert.equal(V.trendStats([0, 1, 2]).changePct, null);
  assert.equal(V.trendStats([2, null, 3]).changePct, 50);
  assert.equal(V.trendStats([]).count, 0);
});

test('Maximo : règles vides = blocage, aucune valeur supposée', () => {
  const r = M.prepareReview('rv', 1, F.maximoOts(), F.MAXIMO_EMPTY_RULES, NOW);
  assert.equal(r.review, null);
  assert.ok(r.blockers.length >= 5);
});

test('Maximo : exceptions (plafond, statut, groupe ambigu, coût nul)', () => {
  const { review } = M.prepareReview('rv', 1, F.maximoOts(), F.MAXIMO_DEMO_RULES, NOW);
  const by = Object.fromEntries(review.items.map((i) => [i.wonum, i]));
  assert.equal(by['DEMO-7001'].result, 'conforme');
  assert.equal(by['DEMO-7003'].result, 'exception'); // coût > plafond fictif
  assert.equal(by['DEMO-7004'].result, 'à vérifier'); // coût nul
  assert.match(by['DEMO-7006'].reason, /ambigu/);
  assert.match(by['DEMO-7007'].reason, /non éligible/);
});

test('Maximo : consentement lié à la version et à l’empreinte, revalidation avant action', () => {
  const ots = F.maximoOts();
  const { review } = M.prepareReview('rv', 3, ots, F.MAXIMO_DEMO_RULES, NOW);
  const base = { reviewId: 'rv', reviewVersion: 3, reviewHash: review.hash, wonums: ['DEMO-7001', 'DEMO-7002'], acknowledged: true, operator: 'Ahmed', origin: 'local' };
  assert.equal(M.confirmReview(review, { ...base, origin: 'telegram' }, NOW).error, 'REMOTE_ORIGIN');
  assert.equal(M.confirmReview(review, { ...base, acknowledged: false }, NOW).error, 'NOT_ACKNOWLEDGED');
  assert.equal(M.confirmReview(review, { ...base, reviewVersion: 2 }, NOW).error, 'VERSION_MISMATCH');
  assert.equal(M.confirmReview(review, { ...base, reviewHash: 'x' }, NOW).error, 'HASH_MISMATCH');
  assert.equal(M.confirmReview(review, { ...base, wonums: ['DEMO-7003'] }, NOW).error, 'ITEM_NOT_CONFORME');
  assert.equal(M.confirmReview(review, { ...base, wonums: [] }, NOW).error, 'EMPTY_SELECTION');
  assert.equal(M.confirmReview(review, base, new Date(NOW.getTime() + 2 * 3600_000)).error, 'REVIEW_EXPIRED');
  const ok = M.confirmReview(review, base, NOW);
  assert.ok(ok.ok);
  assert.ok(M.revalidate(ok.consent, ots[0]).ok);
  const changed = { ...ots[0], cost: 1500, rowstamp: 2 };
  const rv = M.revalidate(ok.consent, changed);
  assert.equal(rv.ok, false);
  assert.match(rv.reason, /coût 1200 → 1500/);
});

test('Assistant : email hostile traité comme donnée, conflits et rappels', () => {
  const mails = F.demoMails(NOW).map((m) => A.classifyMail(m));
  const hostile = mails.find((c) => c.id === 'm4');
  assert.equal(hostile.untrusted, true);
  assert.equal(mails.find((c) => c.id === 'm1').category, 'urgent');
  assert.equal(mails.find((c) => c.id === 'm3').category, 'invitation');
  assert.deepEqual(mails.find((c) => c.id === 'm2').deadlineProposal, { dateText: '15/12', status: 'à confirmer' });
  const conflicts = A.meetingConflicts(F.demoMeetings(NOW));
  assert.deepEqual(conflicts, [['r2', 'r3']]); // la réunion annulée n'entre pas en conflit
  const dl = F.demoDeadlines(NOW);
  assert.equal(A.effectiveDeadlineState(dl.find((d) => d.id === 'e3'), NOW), 'en retard');
  assert.equal(A.reminderPlan(dl.find((d) => d.id === 'e1'), NOW).length, 0); // à confirmer → pas de rappel
  const plan = A.reminderPlan(dl.find((d) => d.id === 'e4'), NOW);
  assert.deepEqual(plan.map((p) => p.rule), ['J-3', 'J-1', 'J0']);
  assert.equal(new Set(plan.map((p) => p.key)).size, plan.length);
});

test('Courtier : intentions reconnues, actions dangereuses refusées', () => {
  assert.equal(B.interpretRequest('Actualise le KPI').steps[0].action, 'kpi.preview');
  assert.equal(B.interpretRequest('Analyse les vibrations').steps[0].action, 'vibration.prepare');
  assert.equal(B.interpretRequest('Vérifie les OT').steps[0].action, 'maximo.review');
  assert.equal(B.interpretRequest('Quelles sont mes réunions ?').steps[0].action, 'admin.sync');
  assert.equal(B.interpretRequest('Bilan du jour').steps[0].action, 'manager.daily_brief');
  assert.equal(B.interpretRequest('Approuve tous les OT Maximo').kind, 'refused');
  assert.equal(B.interpretRequest('Envoie le mail au fournisseur').kind, 'refused');
  assert.equal(B.interpretRequest('lance powershell C:\\temp\\x.ps1').kind, 'refused');
  assert.equal(B.interpretRequest('Embauche un nouvel agent').kind, 'refused');
  assert.equal(B.interpretRequest('Bonjour').kind, 'clarify');
  assert.equal(B.isAllowedAction('shell.exec'), false);
});

test('Scène : projection 2:1, profondeur et hit areas', () => {
  const I = loadTs('src/shared/rvo/iso.ts');
  const a = I.iso(0, 0), b = I.iso(1, 0), c = I.iso(0, 1);
  assert.deepEqual([b.x - a.x, b.y - a.y], [32, 16]);
  assert.deepEqual([c.x - a.x, c.y - a.y], [-32, 16]);
  assert.equal(I.iso(2, 3, 10).y, I.iso(2, 3).y - 10);
  assert.ok(I.depthOf(5, 5) > I.depthOf(4, 5));
  const f = I.fitScale(1366, 676);
  const p = I.toLogical(f.x + 100 * f.scale, f.y + 50 * f.scale, f);
  assert.ok(Math.abs(p.x - 100) < 1e-9 && Math.abs(p.y - 50) < 1e-9);
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(I.pointInPolygon({ x: 5, y: 5 }, sq), true);
  assert.equal(I.pointInPolygon({ x: 15, y: 5 }, sq), false);
  // Les cinq postes ont des sièges distincts, dans la pièce.
  const R = loadTs('src/shared/rvo/roles.ts');
  const seats = Object.values(R.ROLES).map((r) => r.seat);
  for (const s of seats) assert.ok(s.col > 0 && s.col < 12 && s.row > 0 && s.row < 10);
  assert.equal(new Set(seats.map((s) => `${s.col},${s.row}`)).size, 5);
});
