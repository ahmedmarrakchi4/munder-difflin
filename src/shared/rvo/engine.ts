// Moteur de démonstration RVO — hors ligne, déterministe, sans aucun effet réel.
//
// Il joue le rôle du futur service métier (FastAPI) : jobs typés, files par poste, événements
// ordonnés et persistés avant publication, consentements, archives et planification. Toutes les
// écritures (Excel, Maximo, emails, Telegram) sont simulées sur des données fictives en mémoire.
// Le passage en production n'existe pas dans cette version : `mode` est figé à « simulation ».
import {
  RVO_SCHEMA_VERSION, STATE_INFO, demoDigest, emptySnapshots, reduceSnapshots, stableJson,
  type EventLevel, type Progress, type RunMode, type RvoEvent, type WorkerId, type WorkerSnapshot, type WorkerState
} from './contracts';
import { ACTIONS, interpretRequest, isAllowedAction, type ActionId, type Interpretation, type PlanStep, type Priority } from './commands';
import { applyKpi, compareKpi, type KpiNormalized, type KpiRowResult, type KpiSourceRow, type KpiTotals } from './kpi';
import { checkSheets, evaluate, normalizeSheets, type Measurement, type PendingAlias, type SheetCheck, type ThresholdTable, type VibSheet, type VibStatus } from './vibration';
import { confirmReview, prepareReview, revalidate, type ConsentError, type ConsentRecord, type ConsentRequest, type MaximoOt, type MaximoReview, type MaximoRules } from './maximo';
import { classifyMail, effectiveDeadlineState, meetingConflicts, reminderPlan, type Deadline, type Draft, type MailClassification, type MailMessage, type Meeting } from './admin';
import { MockTelegram } from './telegram';
import * as F from './fixtures';
import { addDays, tunisParts } from './time';

// ── Horloge injectable (tests déterministes) ─────────────────────────────────
export interface Clock {
  now(): Date;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => new Date(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>)
};

// ── Jobs ─────────────────────────────────────────────────────────────────────
type WaitState = 'WAITING_INPUT' | 'WAITING_AUTH' | 'WAITING_REVIEW';
export type JobYield =
  | { kind: 'progress'; stage: string; message: string; completed: number; total: number | null; unit: string; level?: EventLevel }
  | { kind: 'wait'; state: WaitState; stage: string; message: string; level?: EventLevel }
  | { kind: 'note'; stage: string; message: string; level?: EventLevel };
export type JobResume = { kind: string; [k: string]: unknown } | undefined;
export interface JobEnd { state: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'CANCELLED'; message: string; summary: Record<string, string | number> }
type JobGen = Generator<JobYield, JobEnd, JobResume>;

export type JobAction = ActionId | 'manager.delegate';
export type Origin = 'local' | 'telegram' | 'manager' | 'planificateur';

export interface Job {
  id: string;
  runId: string;
  worker: WorkerId;
  action: JobAction;
  label: string;
  mode: RunMode;
  origin: Origin;
  priority: Priority;
  parentId: string | null;
  correlationId: string;
  idempotencyKey: string;
  createdAt: string;
  endedAt: string | null;
  state: WorkerState;
  waiting: (JobYield & { kind: 'wait' }) | null;
  cancelRequested: boolean;
  result: JobEnd | null;
  log: Array<{ at: string; stage: string; message: string; level: EventLevel }>;
}

export interface Artifact {
  id: string;
  module: WorkerId;
  kind: 'rapport' | 'sauvegarde' | 'export';
  title: string;
  folder: string;
  createdAt: string;
  jobId: string;
  lines: string[];
}

export interface Schedule {
  id: string;
  label: string;
  time: string; // HH:MM Africa/Tunis
  days: number[]; // 1 = lundi … 7 = dimanche
  action: ActionId;
  enabled: boolean;
  lastRunKey: string | null;
}

export interface ChatEntry {
  id: number;
  at: string;
  from: 'ahmed' | 'manager' | 'telegram';
  text: string;
  kind: 'demande' | 'plan' | 'refus' | 'question' | 'synthese' | 'info';
  plan?: PlanStep[];
  planId?: string;
  planLaunched?: boolean;
}

export interface Brief {
  id: string;
  at: string;
  lines: Array<{ worker: WorkerId; status: 'fait' | 'en attente' | 'indisponible' | 'erreur'; text: string; source: string }>;
}

export interface KpiPreview { batchId: string; hash: string; rows: KpiRowResult[]; totals: KpiTotals; jobId: string; createdAt: string }
export interface KpiBatch { batchId: string; hash: string; at: string; totals: KpiTotals; state: string; backup: string | null }

export interface VibImport {
  jobId: string; at: string; checks: SheetCheck[]; partial: boolean;
  measurements: Array<Measurement & { status: VibStatus }>; pending: PendingAlias[]; anomalies: string[]; duplicates: number;
}

export interface MaximoJournalEntry { at: string; wonum: string; initial: string; final: string; decision: string; operator: string; rule: string; error: string | null }

export interface DemoWorld {
  kpi: { source: KpiSourceRow[]; destination: KpiNormalized[]; preview: KpiPreview | null; batches: KpiBatch[]; lockedScenario: boolean };
  vibration: { expected: number; sheets: VibSheet[]; dropQueue: VibSheet[]; history: Measurement[]; thresholds: ThresholdTable; lastImport: VibImport | null; aliases: Record<string, string> };
  maximo: { ots: MaximoOt[]; rules: MaximoRules; session: boolean; review: MaximoReview | null; reviewSeq: number; consents: ConsentRecord[]; journal: MaximoJournalEntry[] };
  admin: { mails: MailMessage[]; classes: Record<string, MailClassification>; meetings: Meeting[]; deadlines: Deadline[]; drafts: Draft[]; lastSync: string | null };
  manager: { chat: ChatEntry[]; briefs: Brief[]; aiEnabled: false };
  artifacts: Artifact[];
  schedules: Schedule[];
}

export interface EngineOptions { clock?: Clock; tickMs?: number; operator?: string }

type Listener = () => void;

export class DemoEngine {
  readonly mode: RunMode = 'simulation';
  readonly operator: string;
  readonly clock: Clock;
  tickMs: number;
  /** Journal d'événements append-only (ID monotone). */
  readonly events: RvoEvent[] = [];
  jobs: Job[] = [];
  world: DemoWorld;
  telegram: MockTelegram;
  /** Liaison simulée service → interface (WebSocket). */
  link = { connected: true, lastEventAt: null as string | null, lastEventId: 0 };
  version = 0;
  private published = emptySnapshots();
  private nextEventId = 1;
  private seq = 1;
  private chatSeq = 1;
  private gens = new Map<string, JobGen>();
  private resumes = new Map<string, JobResume>();
  private timers = new Map<string, unknown>();
  private listeners = new Set<Listener>();
  private updateSeq = 1000;

  constructor(opts: EngineOptions = {}) {
    this.clock = opts.clock ?? realClock;
    this.tickMs = opts.tickMs ?? 420;
    this.operator = opts.operator ?? 'Ahmed (poste local)';
    const now = this.clock.now();
    this.world = DemoEngine.buildWorld(now);
    this.telegram = new MockTelegram(() => this.clock.now());
    this.chat('manager', 'Bonjour Ahmed. Mode démonstration hors ligne : données fictives, aucune écriture réelle. Que souhaitez-vous ?', 'info');
  }

  static buildWorld(now: Date): DemoWorld {
    const all = [1, 2, 3, 4].map((v) => F.vibSheet(v, now));
    return {
      kpi: { source: F.kpiSourceRows(now), destination: F.kpiDestination(now), preview: null, batches: [], lockedScenario: false },
      vibration: { expected: 4, sheets: all.slice(0, 3), dropQueue: all.slice(3), history: F.vibHistory(now), thresholds: { ...F.VIB_THRESHOLDS }, lastImport: null, aliases: { ...F.VIB_REFERENTIAL.aliases } },
      maximo: { ots: F.maximoOts(), rules: F.MAXIMO_DEMO_RULES, session: false, review: null, reviewSeq: 0, consents: [], journal: [] },
      admin: { mails: F.demoMails(now), classes: {}, meetings: F.demoMeetings(now), deadlines: F.demoDeadlines(now), drafts: F.demoDrafts(), lastSync: null },
      manager: { chat: [], briefs: [], aiEnabled: false },
      artifacts: [],
      schedules: [
        { id: 's1', label: 'Contrôle des sources et import KPI', time: '07:35', days: [1, 2, 3, 4, 5, 6], action: 'kpi.preview', enabled: true, lastRunKey: null },
        { id: 's2', label: 'Import vibration si fiches disponibles', time: '07:45', days: [1, 2, 3, 4, 5, 6], action: 'vibration.prepare', enabled: true, lastRunKey: null },
        { id: 's3', label: 'Préparation revue Maximo', time: '08:00', days: [1, 2, 3, 4, 5], action: 'maximo.review', enabled: true, lastRunKey: null },
        { id: 's4', label: 'Briefing du matin', time: '07:00', days: [1, 2, 3, 4, 5, 6], action: 'manager.daily_brief', enabled: true, lastRunKey: null },
        { id: 's5', label: 'Bilan du soir', time: '17:00', days: [1, 2, 3, 4, 5, 6], action: 'manager.daily_brief', enabled: false, lastRunKey: null }
      ]
    };
  }

  // ── Abonnement (équivalent WebSocket + snapshot REST) ──────────────────────
  subscribe = (fn: Listener): (() => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVersion = (): number => this.version;
  private notify() { this.version++; for (const l of this.listeners) l(); }

  /** États publiés à l'interface ; figés quand la liaison est coupée. */
  snapshots(): Record<WorkerId, WorkerSnapshot> { return this.published; }

  /** Snapshot REST complet recalculé depuis le journal persistant. */
  restSnapshot(): Record<WorkerId, WorkerSnapshot> { return reduceSnapshots(emptySnapshots(), this.events); }

  eventsSince(id: number): RvoEvent[] { return this.events.filter((e) => e.event_id > id); }

  setLink(connected: boolean): void {
    if (connected && !this.link.connected) {
      // Resynchronisation : nouveau snapshot REST puis reprise depuis le dernier ID.
      this.published = this.restSnapshot();
      this.link.lastEventId = this.events.length ? this.events[this.events.length - 1].event_id : 0;
    }
    this.link.connected = connected;
    this.notify();
  }

  private emit(worker: WorkerId, runId: string | null, state: WorkerState, stage: string | null, message: string, progress: Progress | null = null, level: EventLevel = 'info'): RvoEvent {
    const ev: RvoEvent = {
      schema_version: RVO_SCHEMA_VERSION, event_id: this.nextEventId++, run_id: runId, worker_id: worker, mode: this.mode,
      state, stage, progress, message, level, timestamp: this.clock.now().toISOString()
    };
    this.events.push(ev); // persisté avant publication
    if (this.events.length > 5000) this.events.splice(0, 1000);
    if (this.link.connected) {
      this.published = reduceSnapshots(this.published, [ev]);
      this.link.lastEventAt = ev.timestamp;
      this.link.lastEventId = ev.event_id;
    }
    return ev;
  }

  private id(prefix: string): string { return `${prefix}-${String(this.seq++).padStart(4, '0')}`; }

  private chat(from: ChatEntry['from'], text: string, kind: ChatEntry['kind'], extra: Partial<ChatEntry> = {}): ChatEntry {
    const e: ChatEntry = { id: this.chatSeq++, at: this.clock.now().toISOString(), from, text, kind, ...extra };
    this.world.manager.chat.push(e);
    return e;
  }

  activeJob(worker: WorkerId): Job | null {
    return [...this.jobs].reverse().find((j) => j.worker === worker && !STATE_INFO[j.state].terminal) ?? null;
  }

  lastJob(worker: WorkerId): Job | null {
    return [...this.jobs].reverse().find((j) => j.worker === worker) ?? null;
  }

  job(id: string): Job | undefined { return this.jobs.find((j) => j.id === id); }

  // ── Création de jobs via le courtier ───────────────────────────────────────
  startJob(action: JobAction, opts: { origin?: Origin; priority?: Priority; parentId?: string | null; idempotencyKey?: string; delegate?: ActionId[] } = {}):
    { ok: true; job: Job } | { ok: false; error: 'ACTION_NOT_ALLOWED' | 'BUSY' | 'LINK_DOWN'; message: string } {
    if (action !== 'manager.delegate' && !isAllowedAction(action)) return { ok: false, error: 'ACTION_NOT_ALLOWED', message: 'Action non autorisée par le courtier' };
    const worker: WorkerId = action === 'manager.delegate' ? 'manager' : ACTIONS[action].worker;
    const key = opts.idempotencyKey;
    if (key) {
      const dup = this.jobs.find((j) => j.idempotencyKey === key);
      if (dup) return { ok: true, job: dup };
    }
    const active = this.activeJob(worker);
    if (active) return { ok: false, error: 'BUSY', message: `Poste occupé par ${active.id} (${STATE_INFO[active.state].label}) : pas de double lancement` };
    const id = this.id('job');
    const parent = opts.parentId ? this.job(opts.parentId) : undefined;
    const job: Job = {
      id, runId: `demo-${worker}-${id.slice(4)}`, worker, action,
      label: action === 'manager.delegate' ? 'Délégation du plan validé' : ACTIONS[action].label,
      mode: this.mode, origin: opts.origin ?? 'local', priority: opts.priority ?? 'normale',
      parentId: opts.parentId ?? null, correlationId: parent?.correlationId ?? id, idempotencyKey: key ?? id,
      createdAt: this.clock.now().toISOString(), endedAt: null, state: 'QUEUED', waiting: null, cancelRequested: false, result: null, log: []
    };
    this.jobs.push(job);
    this.gens.set(id, this.makeGen(job, opts.delegate));
    this.setState(job, 'QUEUED', 'QUEUED', `En file — ${job.label}`);
    this.schedule(job, this.tickMs / 2);
    this.notify();
    return { ok: true, job };
  }

  private makeGen(job: Job, delegate?: ActionId[]): JobGen {
    switch (job.action) {
      case 'kpi.preview': return this.kpiGen(job);
      case 'vibration.prepare': return this.vibGen(job);
      case 'maximo.review': return this.maximoGen(job);
      case 'admin.sync': return this.adminGen(job, true);
      case 'admin.list_deadlines': return this.adminGen(job, false);
      case 'manager.daily_brief': return this.managerGen(job, ['kpi.preview', 'vibration.prepare', 'maximo.review', 'admin.sync'], true);
      case 'manager.delegate': return this.managerGen(job, delegate ?? [], false);
    }
  }

  private setState(job: Job, state: WorkerState, stage: string | null, message: string, progress: Progress | null = null, level: EventLevel = 'info') {
    job.state = state;
    const prev = job.log[job.log.length - 1];
    if (!prev || prev.message !== message || prev.stage !== (stage ?? '')) job.log.push({ at: this.clock.now().toISOString(), stage: stage ?? '', message, level });
    this.emit(job.worker, job.runId, state, stage, message, progress, level);
  }

  private schedule(job: Job, ms: number) {
    const h = this.clock.setTimeout(() => { this.timers.delete(job.id); this.step(job); }, ms);
    this.timers.set(job.id, h);
  }

  private step(job: Job) {
    const gen = this.gens.get(job.id);
    if (!gen || STATE_INFO[job.state].terminal) return;
    if (job.cancelRequested) {
      if (job.state !== 'CANCELLING') {
        this.setState(job, 'CANCELLING', 'CANCEL', 'Annulation demandée : fin de l’étape sûre en cours');
        this.notify();
        this.schedule(job, this.tickMs);
        return;
      }
      gen.return({ state: 'CANCELLED', message: 'Annulé', summary: {} });
      this.finish(job, { state: 'CANCELLED', message: 'Annulé à la demande — aucun effet appliqué', summary: {} });
      return;
    }
    const resume = this.resumes.get(job.id);
    this.resumes.delete(job.id);
    let r: IteratorResult<JobYield, JobEnd>;
    try {
      r = gen.next(resume);
    } catch (err) {
      this.finish(job, { state: 'FAILED', message: `Erreur interne : ${(err as Error).message}`, summary: {} });
      return;
    }
    if (r.done) { this.finish(job, r.value); return; }
    const y = r.value;
    if (y.kind === 'wait') {
      job.waiting = y;
      this.setState(job, y.state, y.stage, y.message, null, y.level ?? 'warning');
      if (y.state === 'WAITING_REVIEW' || y.state === 'WAITING_AUTH') {
        this.telegram.send('Des éléments sont à vérifier dans RVO.', 'notification', `${job.id}|${y.stage}`);
      }
      this.notify();
      return;
    }
    if (y.kind === 'progress') {
      this.setState(job, 'RUNNING', y.stage, y.message, { completed: y.completed, total: y.total, unit: y.unit }, y.level ?? 'info');
    } else {
      this.setState(job, 'RUNNING', y.stage, y.message, null, y.level ?? 'info');
    }
    this.notify();
    this.schedule(job, this.tickMs);
  }

  private finish(job: Job, end: JobEnd) {
    job.result = end;
    job.waiting = null;
    job.endedAt = this.clock.now().toISOString();
    const level: EventLevel = end.state === 'FAILED' ? 'error' : end.state === 'PARTIAL' ? 'warning' : 'info';
    this.setState(job, end.state, 'DONE', end.message, null, level);
    this.gens.delete(job.id);
    if (end.state === 'FAILED') this.telegram.send('Une erreur est à examiner dans RVO.', 'notification', `${job.id}|failed`);
    this.notify();
  }

  resume(jobId: string, input: JobResume): boolean {
    const job = this.job(jobId);
    if (!job || !job.waiting) return false;
    job.waiting = null;
    this.resumes.set(jobId, input);
    this.setState(job, 'RUNNING', 'RESUME', 'Reprise après décision locale');
    this.schedule(job, this.tickMs / 2);
    this.notify();
    return true;
  }

  cancel(jobId: string): boolean {
    const job = this.job(jobId);
    if (!job || STATE_INFO[job.state].terminal || job.cancelRequested) return false;
    job.cancelRequested = true;
    if (job.waiting) { job.waiting = null; this.schedule(job, 0); }
    // Les enfants d'une délégation sont annulés aussi.
    for (const c of this.jobs.filter((j) => j.parentId === jobId)) this.cancel(c.id);
    this.notify();
    return true;
  }

  /** Remet un poste terminé à l'état Disponible (accusé de lecture, sans effet métier). */
  acknowledge(worker: WorkerId): void {
    const last = this.lastJob(worker);
    if (last && !STATE_INFO[last.state].terminal) return;
    this.emit(worker, null, 'IDLE', null, 'Disponible');
    this.notify();
  }

  private artifact(job: Job, kind: Artifact['kind'], title: string, folder: string, lines: string[]): Artifact {
    const a: Artifact = { id: this.id('art'), module: job.worker, kind, title, folder, createdAt: this.clock.now().toISOString(), jobId: job.id, lines };
    this.world.artifacts.unshift(a);
    return a;
  }

  // ── Tâche 1 : KPI ──────────────────────────────────────────────────────────
  private *kpiGen(job: Job): JobGen {
    const w = this.world.kpi;
    yield { kind: 'note', stage: 'CHECK_SOURCE', message: 'Vérification de la disponibilité et de la période du fichier source (fictif)' };
    const period = F.tunisMidnight(addDays(this.clock.now(), -1)).toISOString();
    yield { kind: 'note', stage: 'CHECK_SOURCE', message: `Période attendue : veille — fichier 01_KPI/Source/Arrets_DEMO.xlsx conforme (${w.source.length} lignes)` };
    const hash = demoDigest(stableJson(w.source));
    const batchId = this.id('lot-kpi');
    yield { kind: 'note', stage: 'HASH', message: `Lot ${batchId} enregistré — empreinte ${hash}` };
    const n = w.source.length;
    for (let i = 2; i <= n; i += 3) yield { kind: 'progress', stage: 'READ_ROWS', message: 'Lecture des lignes source', completed: Math.min(i, n), total: n, unit: 'lignes' };
    yield { kind: 'progress', stage: 'READ_ROWS', message: 'Lecture des lignes source', completed: n, total: n, unit: 'lignes' };
    const cmp = compareKpi(w.source, w.destination, F.KPI_REFERENTIAL);
    for (let i = 3; i <= n; i += 4) yield { kind: 'progress', stage: 'VALIDATE_ROWS', message: 'Contrôle des lignes (dates, durées, classification, doublons)', completed: Math.min(i, n), total: n, unit: 'lignes' };
    w.preview = { batchId, hash, rows: cmp.rows, totals: cmp.totals, jobId: job.id, createdAt: this.clock.now().toISOString() };
    void period;
    const t = cmp.totals;
    const decision = yield {
      kind: 'wait', state: 'WAITING_REVIEW', stage: 'PREVIEW_READY',
      message: `Aperçu prêt : ${t.nouvelles} nouvelles, ${t.corrigees} corrections, ${t.identiques} identiques, ${t.rejetees} rejets — confirmation locale requise`
    };
    if (!decision || decision.kind !== 'commit' || decision.batchId !== batchId) {
      w.batches.unshift({ batchId, hash, at: this.clock.now().toISOString(), totals: t, state: 'abandonné', backup: null });
      return { state: 'CANCELLED', message: 'Aperçu abandonné — aucune écriture', summary: { ...t } };
    }
    const stamp = this.clock.now().toISOString().replace(/[-:]/g, '').slice(0, 15);
    const backup = `05_Sauvegardes/KPI_DEMO_${stamp}.xlsm`;
    yield { kind: 'note', stage: 'BACKUP', message: `Sauvegarde horodatée simulée : ${backup}` };
    this.artifact(job, 'sauvegarde', `Sauvegarde KPI avant lot ${batchId}`, '05_Sauvegardes', [`Copie simulée de la destination (${w.destination.length} lignes)`, `Empreinte source ${hash}`]);
    if (w.lockedScenario) {
      w.batches.unshift({ batchId, hash, at: this.clock.now().toISOString(), totals: t, state: 'échec (verrou)', backup });
      return { state: 'FAILED', message: 'Classeur KPI verrouillé par un autre utilisateur (scénario démo) : arrêt propre, original préservé, reprise possible', summary: { ...t } };
    }
    const toWrite = t.nouvelles + t.corrigees;
    for (let i = 1; i <= toWrite; i++) yield { kind: 'progress', stage: 'WRITE_COPY', message: 'Écriture simulée sur copie locale — aucun classeur réel modifié', completed: i, total: toWrite, unit: 'lignes' };
    yield { kind: 'progress', stage: 'RECALC', message: 'Recalcul des formules et actualisation des tableaux (simulés)', completed: 0, total: null, unit: 'étapes' };
    const before = w.destination.length;
    w.destination = applyKpi(w.destination, cmp.rows);
    yield { kind: 'note', stage: 'VERIFY', message: `Contrôle : ${before} → ${w.destination.length} lignes (attendu +${t.nouvelles}) ; destination inchangée depuis la lecture` };
    w.batches.unshift({ batchId, hash, at: this.clock.now().toISOString(), totals: t, state: 'publié (simulation)', backup });
    w.preview = null;
    this.artifact(job, 'rapport', `Rapport d’import KPI ${batchId}`, '04_Rapports', [
      `Lignes lues : ${t.lues}`, `Ajoutées : ${t.nouvelles}`, `Corrigées : ${t.corrigees}`, `Identiques : ${t.identiques}`, `Rejetées : ${t.rejetees}`, 'Mode : simulation (aucune écriture réelle)'
    ]);
    return { state: 'SUCCEEDED', message: `Import simulé : +${t.nouvelles} lignes, ${t.corrigees} corrections, ${t.rejetees} rejets isolés`, summary: { ...t } };
  }

  // ── Tâche 2 : Vibration ────────────────────────────────────────────────────
  private *vibGen(job: Job): JobGen {
    const w = this.world.vibration;
    let partial = false;
    let checks: SheetCheck[] = [];
    for (;;) {
      checks = checkSheets(w.expected, w.sheets);
      for (let i = 1; i <= checks.length; i++) yield { kind: 'progress', stage: 'DETECT_SHEETS', message: 'Détection des fiches dans 02_Vibration/Visiteur_1…4', completed: i, total: checks.length, unit: 'fiches' };
      const missing = checks.filter((c) => !c.valid);
      if (missing.length === 0) break;
      const r = yield {
        kind: 'wait', state: 'WAITING_INPUT', stage: 'SHEETS_MISSING',
        message: `${missing.map((m) => `Fiche visiteur ${m.visitor} manquante`).join(', ')} — import partiel interdit par défaut`
      };
      if (r?.kind === 'allow_partial') { partial = true; break; }
    }
    const valid = w.sheets.filter((s) => checks.find((c) => c.visitor === s.visitor)?.valid);
    const existing = new Set(w.history.map((m) => m.id));
    if (w.lastImport) for (const m of w.lastImport.measurements) existing.add(m.id);
    for (let i = 1; i <= valid.length; i++) yield { kind: 'progress', stage: 'CONVERT', message: 'Conversion des fiches larges H/V/A en mesures normalisées', completed: i, total: valid.length, unit: 'fiches' };
    const norm = normalizeSheets(valid, { equipment: F.VIB_EQUIPMENT, aliases: w.aliases }, existing);
    if (norm.pending.length) yield { kind: 'note', stage: 'ALIASES', message: `${norm.pending.length} équipement(s) inconnu(s) mis en attente de validation humaine`, level: 'warning' };
    if (norm.duplicates) yield { kind: 'note', stage: 'DEDUP', message: `${norm.duplicates} mesure(s) déjà importée(s) ignorée(s) (rejeu sans doublon)` };
    const total = norm.measurements.length;
    const evaluated = norm.measurements.map((m) => ({ ...m, status: evaluate(m, w.thresholds) }));
    for (let i = 6; i < total + 6; i += 6) yield { kind: 'progress', stage: 'EVALUATE', message: 'Évaluation des seuils par machine, point et paramètre', completed: Math.min(i, total), total, unit: 'mesures' };
    yield { kind: 'note', stage: 'BACKUP', message: 'Sauvegarde simulée du classeur central puis ajout sans écraser l’historique' };
    w.lastImport = { jobId: job.id, at: this.clock.now().toISOString(), checks, partial, measurements: evaluated, pending: norm.pending, anomalies: norm.anomalies, duplicates: norm.duplicates };
    const count = (s: VibStatus) => evaluated.filter((m) => m.status === s).length;
    const summary = {
      fiches: `${valid.length}/${w.expected}`, mesures: total, alertes: count('alerte'), alarmes: count('alarme'),
      'non évaluées': count('non évalué'), manquantes: count('manquante'), 'en attente': norm.pending.length
    };
    this.artifact(job, 'rapport', `Rapport vibration ${this.clock.now().toISOString().slice(0, 10)}`, '04_Rapports', [
      `Fiches reçues : ${summary.fiches}${partial ? ' (import partiel autorisé explicitement)' : ''}`,
      `Mesures : ${total} — alertes ${summary.alertes}, alarmes ${summary.alarmes}, non évaluées ${summary['non évaluées']}, manquantes ${summary.manquantes}`,
      `Équipements en attente d’alias : ${norm.pending.map((p) => p.raw).join(', ') || 'aucun'}`,
      'Seuils : profil FICTIF de démonstration', 'Aucune conclusion de défaut à partir d’une valeur globale seule'
    ]);
    const msg = `${total} mesures (${summary.fiches} fiches) — ${summary.alarmes} alarme(s), ${summary.alertes} alerte(s), ${summary['non évaluées']} non évaluée(s)`;
    return { state: partial ? 'PARTIAL' : 'SUCCEEDED', message: partial ? `Import partiel : ${msg}` : msg, summary };
  }

  // ── Tâche 3 : Maximo ───────────────────────────────────────────────────────
  private *maximoGen(job: Job): JobGen {
    const w = this.world.maximo;
    while (!w.session) {
      const r = yield { kind: 'wait', state: 'WAITING_AUTH', stage: 'CONNECT', message: 'Connexion Maximo requise — authentification interactive (simulée, aucun mot de passe stocké)' };
      if (r?.kind === 'login') w.session = true;
    }
    const n = w.ots.length;
    yield { kind: 'progress', stage: 'LIST_PENDING', message: 'Lecture de la file des OT (page 1/2, simulée)', completed: Math.ceil(n / 2), total: n, unit: 'OT' };
    yield { kind: 'progress', stage: 'LIST_PENDING', message: 'Lecture de la file des OT (page 2/2, simulée)', completed: n, total: n, unit: 'OT' };
    for (let i = 1; i <= n; i++) yield { kind: 'progress', stage: 'READ_DETAIL', message: `Lecture du détail ${w.ots[i - 1].wonum}`, completed: i, total: n, unit: 'OT' };
    let prepared = prepareReview(this.id('revue'), ++w.reviewSeq, w.ots, w.rules, this.clock.now());
    while (!prepared.review) {
      const r = yield { kind: 'wait', state: 'WAITING_INPUT', stage: 'RULES_MISSING', message: `Règles Maximo incomplètes : ${prepared.blockers.join(' ; ')}` };
      if (r?.kind === 'retry') prepared = prepareReview(this.id('revue'), ++w.reviewSeq, w.ots, w.rules, this.clock.now());
    }
    w.review = prepared.review;
    const conformes = prepared.review.items.filter((i) => i.result === 'conforme').length;
    const decision = yield {
      kind: 'wait', state: 'WAITING_REVIEW', stage: 'REVIEW_READY',
      message: `Revue v${prepared.review.version} prête : ${conformes} conformes, ${prepared.review.items.length - conformes} exceptions/à vérifier — confirmation locale requise`
    };
    if (!decision || decision.kind !== 'consent') return { state: 'CANCELLED', message: 'Revue fermée sans consentement — aucune modification', summary: { examinés: n } };
    const consent = decision.consent as ConsentRecord;
    let ok = 0;
    const invalid: string[] = [];
    for (let i = 0; i < consent.wonums.length; i++) {
      const wonum = consent.wonums[i];
      const cur = w.ots.find((o) => o.wonum === wonum);
      yield { kind: 'progress', stage: 'REREAD', message: `Relecture ${wonum} avant action`, completed: i, total: consent.wonums.length, unit: 'OT' };
      const check = revalidate(consent, cur);
      const exp = consent.expected[wonum];
      if (!check.ok) {
        invalid.push(wonum);
        w.journal.unshift({ at: this.clock.now().toISOString(), wonum, initial: `${exp.status} / ${exp.group ?? '—'}`, final: 'inchangé', decision: 'Revalidation requise', operator: consent.operator, rule: consent.rulesVersion, error: check.reason });
        yield { kind: 'note', stage: 'REREAD', message: `${wonum} : ${check.reason}`, level: 'warning' };
        continue;
      }
      yield { kind: 'progress', stage: 'APPLY_GROUP', message: `${wonum} : affectation ${exp.proposedGroup} (simulée)`, completed: i, total: consent.wonums.length, unit: 'OT' };
      yield { kind: 'progress', stage: 'WORKFLOW', message: `${wonum} : action de workflow (simulée, aucune approbation réelle)`, completed: i + 1, total: consent.wonums.length, unit: 'OT' };
      ok++;
      w.journal.unshift({ at: this.clock.now().toISOString(), wonum, initial: `${exp.status} / ${exp.group ?? '—'}`, final: `${exp.status} / ${exp.proposedGroup} (simulé)`, decision: 'Confirmé localement — exécution simulée', operator: consent.operator, rule: consent.rulesVersion, error: null });
    }
    this.artifact(job, 'rapport', `Revue Maximo v${consent.reviewVersion}`, '04_Rapports', [
      `OT examinés : ${n}`, `Sélectionnés et confirmés : ${consent.wonums.length}`, `Traités en simulation : ${ok}`, `Revalidation requise : ${invalid.join(', ') || 'aucun'}`,
      `Consentement ${consent.hash} — ${consent.operator}`, 'Aucune approbation réelle : Maximo non raccordé'
    ]);
    const summary = { examinés: n, confirmés: consent.wonums.length, simulés: ok, 'à revalider': invalid.length, 'approuvés réels': 0 };
    if (invalid.length) return { state: 'PARTIAL', message: `Simulation partielle : ${ok} OT traités virtuellement, ${invalid.length} à revalider — aucune approbation réelle`, summary };
    return { state: 'SUCCEEDED', message: `Simulation : ${ok} OT traités virtuellement — aucune approbation réelle dans Maximo`, summary };
  }

  // ── Tâche 5 : Assistant administratif ──────────────────────────────────────
  private *adminGen(job: Job, full: boolean): JobGen {
    const w = this.world.admin;
    const now = this.clock.now();
    if (full) {
      for (let i = 0; i < w.mails.length; i++) {
        w.classes[w.mails[i].id] = classifyMail(w.mails[i]);
        yield { kind: 'progress', stage: 'SYNC_MAIL', message: 'Lecture des emails (jeu fictif, lecture seule)', completed: i + 1, total: w.mails.length, unit: 'emails' };
      }
      const untrusted = Object.values(w.classes).filter((c) => c.untrusted).length;
      if (untrusted) yield { kind: 'note', stage: 'SYNC_MAIL', message: `${untrusted} email(s) contenant des instructions : traités comme données non fiables`, level: 'warning' };
      yield { kind: 'progress', stage: 'SYNC_CALENDAR', message: 'Lecture de l’agenda (fictif) et détection des conflits', completed: 1, total: 1, unit: 'calendrier' };
      w.lastSync = now.toISOString();
    }
    yield { kind: 'progress', stage: 'DEADLINES', message: 'Calcul des échéances et des rappels J-7/J-3/J-1/J0', completed: 1, total: 1, unit: 'plan' };
    const today = w.meetings.filter((m) => m.status !== 'annulée' && m.start.slice(0, 10) === now.toISOString().slice(0, 10)).length;
    const conflicts = meetingConflicts(w.meetings).length;
    const states = w.deadlines.map((d) => effectiveDeadlineState(d, now));
    const late = states.filter((s) => s === 'en retard').length;
    const soon = w.deadlines.filter((d, i) => !['clôturé', 'annulé', 'en retard'].includes(states[i]) && Date.parse(d.due) - now.getTime() < 3 * 86_400_000).length;
    const toProcess = Object.values(w.classes).filter((c) => ['urgent', 'action', 'invitation'].includes(c.category)).length;
    const summary: Record<string, number> = full
      ? { 'emails à traiter': toProcess, 'réunions du jour': today, conflits: conflicts, 'échéances < 3 j': soon, 'en retard': late }
      : { 'échéances < 3 j': soon, 'en retard': late, 'à confirmer': states.filter((s) => s === 'à confirmer').length };
    return { state: 'SUCCEEDED', message: Object.entries(summary).map(([k, v]) => `${v} ${k}`).join(' · '), summary };
  }

  // ── Tâche 4 : Manager ──────────────────────────────────────────────────────
  private *managerGen(job: Job, actions: ActionId[], brief: boolean): JobGen {
    yield { kind: 'note', stage: 'PLAN', message: `Plan : ${actions.length} délégation(s) via le courtier de commandes` };
    const children: Record<string, string | null> = {};
    for (const a of actions) {
      const r = this.startJob(a, { origin: 'manager', parentId: job.id, priority: job.priority });
      children[a] = r.ok ? r.job.id : null;
      if (!r.ok) yield { kind: 'note', stage: 'DELEGATE', message: `${ACTIONS[a].worker} : ${r.message}`, level: 'warning' };
    }
    const settled = () => actions.filter((a) => {
      const id = children[a];
      if (!id) return true;
      const j = this.job(id);
      return !j || STATE_INFO[j.state].terminal || STATE_INFO[j.state].waiting;
    }).length;
    let guard = 0;
    while (settled() < actions.length && guard++ < 400) {
      yield { kind: 'progress', stage: 'COLLECT', message: 'Attente des résultats vérifiés des collaborateurs', completed: settled(), total: actions.length, unit: 'collaborateurs' };
    }
    const lines: Brief['lines'] = actions.map((a) => {
      const worker = ACTIONS[a].worker;
      const id = children[a];
      const j = id ? this.job(id) : this.lastJob(worker);
      if (!j) return { worker, status: 'indisponible', text: 'Information indisponible', source: '—' };
      const src = `${j.id} (${j.runId})`;
      if (j.result && j.result.state === 'FAILED') return { worker, status: 'erreur', text: j.result.message, source: src };
      if (j.result) return { worker, status: 'fait', text: `${j.result.state === 'SUCCEEDED' ? 'Simulation terminée' : j.result.state === 'PARTIAL' ? 'Partiel' : 'Annulé'} — ${j.result.message}`, source: src };
      if (j.waiting) return { worker, status: 'en attente', text: j.waiting.message, source: src };
      return { worker, status: 'indisponible', text: 'Résultat non encore vérifié', source: src };
    });
    const b: Brief = { id: this.id('bilan'), at: this.clock.now().toISOString(), lines };
    this.world.manager.briefs.unshift(b);
    const text = (brief ? 'Bilan du jour (faits issus des résultats, mode simulation) :\n' : 'Délégation terminée :\n') +
      lines.map((l) => `• ${l.worker.toUpperCase()} — ${l.status} : ${l.text}`).join('\n');
    this.chat('manager', text, 'synthese');
    this.telegram.send('Le bilan est disponible dans RVO.', 'notification', `${b.id}`);
    const waiting = lines.filter((l) => l.status === 'en attente').length;
    return { state: 'SUCCEEDED', message: `${brief ? 'Bilan' : 'Délégation'} produit : ${lines.filter((l) => l.status === 'fait').length} fait(s), ${waiting} en attente de décision`, summary: { collaborateurs: lines.length, 'en attente': waiting } };
  }

  // ── Interactions locales typées (l'équivalent des routes REST) ─────────────
  askManager(text: string, origin: 'ahmed' | 'telegram' = 'ahmed'): Interpretation {
    this.chat(origin, text, 'demande');
    const it = interpretRequest(text);
    if (it.kind === 'refused') this.chat('manager', `Refusé : ${it.reason}`, 'refus');
    else if (it.kind === 'clarify') this.chat('manager', `${it.question} Exemples : ${it.suggestions.join(' · ')}`, 'question');
    else this.chat('manager', `Plan proposé (${it.intent}). Modifiez puis lancez :`, 'plan', { plan: it.steps.map((s) => ({ ...s })), planId: this.id('plan'), planLaunched: false });
    this.notify();
    return it;
  }

  launchPlan(chatId: number, enabled: ActionId[]): { ok: boolean; message: string } {
    const entry = this.world.manager.chat.find((c) => c.id === chatId);
    if (!entry || !entry.plan || entry.planLaunched) return { ok: false, message: 'Plan introuvable ou déjà lancé' };
    const actions = entry.plan.filter((s) => enabled.includes(s.action) && isAllowedAction(s.action)).map((s) => s.action);
    if (actions.length === 0) return { ok: false, message: 'Aucune étape sélectionnée' };
    let r;
    if (actions.length === 1 && actions[0] === 'manager.daily_brief') r = this.startJob('manager.daily_brief', { idempotencyKey: entry.planId });
    else r = this.startJob('manager.delegate', { delegate: actions.filter((a) => a !== 'manager.daily_brief'), idempotencyKey: entry.planId });
    if (!r.ok) { this.chat('manager', r.message, 'info'); this.notify(); return { ok: false, message: r.message }; }
    entry.planLaunched = true;
    this.chat('manager', `Délégation lancée (${r.job.id}).`, 'info');
    this.notify();
    return { ok: true, message: r.job.id };
  }

  commitKpi(batchId: string): { ok: boolean; message: string } {
    if (!this.link.connected) return { ok: false, message: 'Liaison interrompue : commande critique bloquée jusqu’à resynchronisation' };
    const p = this.world.kpi.preview;
    if (!p || p.batchId !== batchId) return { ok: false, message: 'Aperçu périmé : relancer la préparation' };
    const job = this.job(p.jobId);
    if (!job?.waiting || job.waiting.stage !== 'PREVIEW_READY') return { ok: false, message: 'Aucun aperçu en attente' };
    this.resume(job.id, { kind: 'commit', batchId });
    return { ok: true, message: 'Publication simulée lancée' };
  }

  confirmMaximo(req: Omit<ConsentRequest, 'operator'>): { ok: true; consent: ConsentRecord } | { ok: false; error: ConsentError | 'LINK_DOWN' | 'NO_REVIEW' } {
    if (!this.link.connected) return { ok: false, error: 'LINK_DOWN' };
    const review = this.world.maximo.review;
    const job = [...this.jobs].reverse().find((j) => j.worker === 'maximo' && j.waiting?.stage === 'REVIEW_READY');
    if (!review || !job || review.id !== req.reviewId) return { ok: false, error: 'NO_REVIEW' };
    const r = confirmReview(review, { ...req, operator: this.operator }, this.clock.now());
    if (!r.ok) return r;
    this.world.maximo.consents.unshift(r.consent);
    this.resume(job.id, { kind: 'consent', consent: r.consent });
    return r;
  }

  /** Scénario démo : un OT change dans « Maximo » entre la revue et l'exécution. */
  simulateConcurrentChange(wonum: string): void {
    const ot = this.world.maximo.ots.find((o) => o.wonum === wonum);
    if (!ot) return;
    ot.cost = (ot.cost ?? 0) + 350;
    ot.rowstamp++;
    this.emit('maximo', this.activeJob('maximo')?.runId ?? null, this.snapshots().maximo.state, 'EXTERNAL_CHANGE', `${wonum} modifié dans Maximo (simulation) : la revue devra être revalidée`, this.snapshots().maximo.progress, 'warning');
    this.notify();
  }

  dropVibrationSheet(): boolean {
    const s = this.world.vibration.dropQueue.shift();
    if (!s) return false;
    this.world.vibration.sheets.push(s);
    this.emit('vibration', this.activeJob('vibration')?.runId ?? null, this.snapshots().vibration.state, 'SHEET_RECEIVED', `Fiche visiteur ${s.visitor} déposée (${s.fileName})`, null);
    this.notify();
    return true;
  }

  validateAlias(raw: string, code: string): void {
    this.world.vibration.aliases[raw.trim().toUpperCase()] = code;
    this.notify();
  }

  setMaximoRules(kind: 'demo' | 'empty'): void { this.world.maximo.rules = kind === 'demo' ? F.MAXIMO_DEMO_RULES : F.MAXIMO_EMPTY_RULES; this.notify(); }
  setKpiLocked(v: boolean): void { this.world.kpi.lockedScenario = v; this.notify(); }

  // Assistant
  updateDraft(id: string, patch: Partial<Pick<Draft, 'subject' | 'body' | 'to'>>): void {
    const d = this.world.admin.drafts.find((x) => x.id === id);
    if (!d) return;
    Object.assign(d, patch);
    d.version++;
    d.state = 'brouillon';
    d.validatedHash = null; // toute modification invalide la validation
    this.notify();
  }

  validateDraft(id: string, version: number): { ok: boolean; message: string } {
    const d = this.world.admin.drafts.find((x) => x.id === id);
    if (!d) return { ok: false, message: 'Brouillon introuvable' };
    if (d.version !== version) return { ok: false, message: 'Le brouillon a changé : relire avant de valider' };
    d.validatedHash = demoDigest(stableJson({ to: d.to, subject: d.subject, body: d.body, attachments: d.attachments, version: d.version }));
    d.state = 'validé (simulation, non envoyé)';
    this.emit('assistant', null, this.snapshots().assistant.state, 'DRAFT', `Brouillon « ${d.subject} » validé localement — non envoyé (simulation)`);
    this.notify();
    return { ok: true, message: 'Validé localement. Mode démonstration : aucun envoi.' };
  }

  updateDeadline(id: string, op: 'confirm' | 'close' | 'postpone' | 'cancel', arg?: string | number): void {
    const d = this.world.admin.deadlines.find((x) => x.id === id);
    if (!d) return;
    const at = this.clock.now().toISOString();
    if (op === 'confirm') { d.state = 'à faire'; d.owner = d.owner ?? 'Ahmed'; d.history.push(`${at} confirmée`); }
    if (op === 'close') { d.state = 'clôturé'; d.proof = typeof arg === 'string' && arg ? arg : 'Clôture manuelle'; d.history.push(`${at} clôturée`); }
    if (op === 'cancel') { d.state = 'annulé'; d.history.push(`${at} annulée`); }
    if (op === 'postpone') {
      const days = typeof arg === 'number' ? arg : 7;
      d.history.push(`${at} reportée de ${days} j (ancienne échéance ${d.due})`);
      d.due = addDays(new Date(d.due), days).toISOString();
      d.version++; // les rappels de l'ancienne version deviennent obsolètes
      if (d.state === 'en retard') d.state = 'à faire';
    }
    this.notify();
  }

  reminders(): ReturnType<typeof reminderPlan> {
    const now = this.clock.now();
    return this.world.admin.deadlines.flatMap((d) => reminderPlan(d, now));
  }

  // Telegram (faux transport)
  telegramIncoming(text: string, opts: { fromId?: number; chatType?: 'private' | 'group'; forwarded?: boolean; replayLast?: boolean } = {}) {
    const id = opts.replayLast ? this.updateSeq : ++this.updateSeq;
    const d = this.telegram.handle({ update_id: id, from_id: opts.fromId ?? 4242, chat_id: opts.fromId ?? 4242, chat_type: opts.chatType ?? 'private', text, forwarded: opts.forwarded });
    if (!d.rejected) this.chat('telegram', text, 'demande');
    if (d.action) {
      const r = this.startJob(d.action, { origin: 'telegram' });
      this.chat('manager', r.ok ? `Préparation lancée depuis Telegram (${r.job.id}). Toute décision reste locale.` : r.message, 'info');
    }
    this.notify();
    return d;
  }

  setTelegramEnabled(v: boolean): void { this.telegram.enabled = v; this.notify(); }
  createPairingCode(): string {
    const code = String(100000 + Math.floor((this.seq * 7919 + this.clock.now().getTime()) % 900000));
    this.telegram.createPairingCode(code);
    this.notify();
    return code;
  }

  // Planification
  setSchedule(id: string, enabled: boolean): void {
    const s = this.world.schedules.find((x) => x.id === id);
    if (s) s.enabled = enabled;
    this.notify();
  }

  nextRun(s: Schedule, from: Date = this.clock.now()): string | null {
    if (!s.enabled || s.days.length === 0) return null;
    const [hh, mm] = s.time.split(':').map(Number);
    const base = F.tunisMidnight(from);
    for (let d = 0; d <= 7; d++) {
      const t = new Date(addDays(base, d).getTime() + (hh * 60 + mm) * 60_000);
      const wd = tunisParts(t).weekday || 7;
      if (t > from && s.days.includes(wd)) return t.toISOString();
    }
    return null;
  }

  /** Lancement manuel d'une règle ; clé unique module/date pour éviter le double déclenchement. */
  runSchedule(id: string): { ok: boolean; message: string } {
    const s = this.world.schedules.find((x) => x.id === id);
    if (!s) return { ok: false, message: 'Règle inconnue' };
    const key = `${s.action}|${this.clock.now().toISOString().slice(0, 10)}|${s.id}`;
    const r = this.startJob(s.action, { origin: 'planificateur', idempotencyKey: key });
    if (!r.ok) return { ok: false, message: r.message };
    s.lastRunKey = key;
    this.notify();
    return { ok: true, message: `Job ${r.job.id}` };
  }

  /** Arrête les minuteries (fermeture de la fenêtre / tests). */
  dispose(): void {
    for (const h of this.timers.values()) this.clock.clearTimeout(h);
    this.timers.clear();
    this.listeners.clear();
  }
}
