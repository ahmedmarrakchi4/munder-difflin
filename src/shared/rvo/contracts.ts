// Reliability Virtual Office — contrats partagés (schéma d'événements v1, cahier des charges §8.4 et §10.2).
// Ce module est pur : aucun accès disque, réseau ou Electron. Il est partagé par le moteur de
// démonstration, le renderer et les tests, et sert de référence au futur service métier Python.

export const RVO_SCHEMA_VERSION = 1 as const;

export const WORKER_IDS = ['kpi', 'vibration', 'maximo', 'manager', 'assistant'] as const;
export type WorkerId = (typeof WORKER_IDS)[number];

export const WORKER_STATES = [
  'IDLE', 'QUEUED', 'WAITING_INPUT', 'WAITING_AUTH', 'RUNNING', 'WAITING_REVIEW', 'PAUSED',
  'CANCELLING', 'CANCELLED', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'UNKNOWN'
] as const;
export type WorkerState = (typeof WORKER_STATES)[number];

/** Seule « simulation » existe dans cette version : la production n'est pas raccordée. */
export type RunMode = 'simulation' | 'production';

export type Animation = 'idle' | 'look' | 'read' | 'auth' | 'typing' | 'raise_hand' | 'rest' | 'success' | 'folder' | 'error' | 'offline';

export interface Progress {
  completed: number;
  /** null = total inconnu → progression indéterminée, aucune montée artificielle. */
  total: number | null;
  unit: string;
}

export type EventLevel = 'info' | 'warning' | 'error';

export interface RvoEvent {
  schema_version: typeof RVO_SCHEMA_VERSION;
  event_id: number;
  run_id: string | null;
  worker_id: WorkerId;
  mode: RunMode;
  state: WorkerState;
  stage: string | null;
  progress: Progress | null;
  message: string;
  level: EventLevel;
  timestamp: string;
}

export interface WorkerSnapshot {
  id: WorkerId;
  state: WorkerState;
  stage: string | null;
  progress: Progress | null;
  message: string;
  runId: string | null;
  lastEventId: number;
  lastActivity: string | null;
  mode: RunMode;
}

export const STATE_INFO: Record<WorkerState, { label: string; icon: string; animation: Animation; terminal: boolean; waiting: boolean }> = {
  IDLE:           { label: 'Disponible',          icon: '○', animation: 'idle',       terminal: false, waiting: false },
  QUEUED:         { label: 'En file',             icon: '⋯', animation: 'look',       terminal: false, waiting: false },
  WAITING_INPUT:  { label: 'Donnée manquante',    icon: '?', animation: 'read',       terminal: false, waiting: true },
  WAITING_AUTH:   { label: 'Connexion requise',   icon: '🔒', animation: 'auth',       terminal: false, waiting: true },
  RUNNING:        { label: 'En cours',            icon: '▶', animation: 'typing',     terminal: false, waiting: false },
  WAITING_REVIEW: { label: 'Validation humaine',  icon: '✋', animation: 'raise_hand', terminal: false, waiting: true },
  PAUSED:         { label: 'Pause confirmée',     icon: '❚❚', animation: 'rest',       terminal: false, waiting: false },
  CANCELLING:     { label: 'Annulation demandée', icon: '⨯', animation: 'look',       terminal: false, waiting: false },
  CANCELLED:      { label: 'Annulé',              icon: '⨯', animation: 'idle',       terminal: true,  waiting: false },
  SUCCEEDED:      { label: 'Terminé',             icon: '✓', animation: 'success',    terminal: true,  waiting: false },
  PARTIAL:        { label: 'Résultat partiel',    icon: '◐', animation: 'folder',     terminal: true,  waiting: false },
  FAILED:         { label: 'Erreur',              icon: '!', animation: 'error',      terminal: true,  waiting: false },
  UNKNOWN:        { label: 'Liaison interrompue', icon: '⌁', animation: 'offline',    terminal: false, waiting: false }
};

/** Libellé d'état affiché : en simulation, « Terminé » devient « Simulation terminée » (§12). */
export function stateLabel(state: WorkerState, mode: RunMode): string {
  if (mode === 'simulation' && state === 'SUCCEEDED') return 'Simulation terminée';
  if (mode === 'simulation' && state === 'PARTIAL') return 'Simulation partielle';
  return STATE_INFO[state].label;
}

/** Progression réelle : unités terminées / total connu ; null quand le total est inconnu. */
export function progressRatio(p: Progress | null): number | null {
  if (!p || p.total === null || p.total <= 0) return null;
  return Math.max(0, Math.min(1, p.completed / p.total));
}

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Validation stricte d'un événement reçu (contrat versionné partagé TS/Python). */
export function parseEvent(x: unknown): RvoEvent | null {
  if (!isObj(x)) return null;
  if (x.schema_version !== RVO_SCHEMA_VERSION) return null;
  if (!Number.isInteger(x.event_id) || (x.event_id as number) < 1) return null;
  if (!(WORKER_IDS as readonly unknown[]).includes(x.worker_id)) return null;
  if (!(WORKER_STATES as readonly unknown[]).includes(x.state)) return null;
  if (x.mode !== 'simulation' && x.mode !== 'production') return null;
  if (x.run_id !== null && typeof x.run_id !== 'string') return null;
  if (x.stage !== null && typeof x.stage !== 'string') return null;
  if (typeof x.message !== 'string' || typeof x.timestamp !== 'string') return null;
  if (!['info', 'warning', 'error'].includes(x.level as string)) return null;
  if (Number.isNaN(Date.parse(x.timestamp))) return null;
  let progress: Progress | null = null;
  if (x.progress !== null) {
    const p = x.progress;
    if (!isObj(p) || typeof p.completed !== 'number' || typeof p.unit !== 'string') return null;
    if (p.total !== null && typeof p.total !== 'number') return null;
    if (p.completed < 0 || (typeof p.total === 'number' && p.completed > p.total)) return null;
    progress = { completed: p.completed, total: p.total as number | null, unit: p.unit };
  }
  return {
    schema_version: RVO_SCHEMA_VERSION,
    event_id: x.event_id as number,
    run_id: x.run_id as string | null,
    worker_id: x.worker_id as WorkerId,
    mode: x.mode as RunMode,
    state: x.state as WorkerState,
    stage: x.stage as string | null,
    progress,
    message: x.message as string,
    level: x.level as EventLevel,
    timestamp: x.timestamp as string
  };
}

export function initialSnapshot(id: WorkerId): WorkerSnapshot {
  return { id, state: 'IDLE', stage: null, progress: null, message: 'Disponible', runId: null, lastEventId: 0, lastActivity: null, mode: 'simulation' };
}

/**
 * Réduit une suite d'événements en états de postes. Les animations dérivent uniquement de
 * ces états : les événements sont la vérité. Les doublons et événements obsolètes (id ≤ dernier
 * appliqué) sont ignorés.
 */
export function reduceSnapshots(
  prev: Record<WorkerId, WorkerSnapshot>,
  events: readonly RvoEvent[]
): Record<WorkerId, WorkerSnapshot> {
  const next = { ...prev };
  for (const e of events) {
    const cur = next[e.worker_id];
    if (e.event_id <= cur.lastEventId) continue;
    next[e.worker_id] = {
      id: e.worker_id,
      state: e.state,
      stage: e.stage,
      progress: e.progress,
      message: e.message,
      runId: e.run_id,
      lastEventId: e.event_id,
      lastActivity: e.timestamp,
      mode: e.mode
    };
  }
  return next;
}

export function emptySnapshots(): Record<WorkerId, WorkerSnapshot> {
  return Object.fromEntries(WORKER_IDS.map((id) => [id, initialSnapshot(id)])) as Record<WorkerId, WorkerSnapshot>;
}

/** Empreinte déterministe FNV-1a 32 bits ×2 (démonstration) — la production utilisera SHA-256 côté service. */
export function demoDigest(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (i & 0xff), 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** JSON stable (clés triées) pour calculer des empreintes reproductibles. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isObj(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
