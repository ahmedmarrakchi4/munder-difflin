// Tâche 2 — Vibration Monitoring (§6). Conversion des fiches larges (H/V/A) en mesures
// normalisées, rapprochement par dictionnaire d'alias validé, évaluation des seuils par
// paramètre. Une cellule vide reste manquante, jamais zéro. Les seuils gE ne réutilisent jamais
// les zones de vitesse.

export const VIB_PARAMETERS = ['velocity_mm_s', 'envelope_gE', 'temperature_C', 'rpm'] as const;
export type VibParameter = (typeof VIB_PARAMETERS)[number];
export const PARAM_LABEL: Record<VibParameter, { label: string; unit: string }> = {
  velocity_mm_s: { label: 'Vitesse', unit: 'mm/s' },
  envelope_gE:   { label: 'Enveloppe', unit: 'gE' },
  temperature_C: { label: 'Température', unit: '°C' },
  rpm:           { label: 'Rotation', unit: 'tr/min' }
};
export type Direction = 'H' | 'V' | 'A';

export interface VibSheetRow {
  row: number;
  equipmentRaw: string;
  palier: number;
  velocity: Partial<Record<Direction, number | null>>;
  envelope: Partial<Record<Direction, number | null>>;
  temperature: number | null;
  rpm: number | null;
  observation: string;
}

export interface VibSheet {
  visitor: number;
  fileName: string;
  sheet: string;
  measuredAt: string;
  device: string;
  rows: VibSheetRow[];
}

export interface Measurement {
  id: string;
  visitor: number;
  measuredAt: string;
  sector: string;
  equipment: string;
  point: string;
  parameter: VibParameter;
  value: number | null;
  unit: string;
  device: string;
  observation: string;
  provenance: string;
}

export interface EquipmentRef { code: string; label: string; sector: string; points: string[] }
export interface VibReferential { equipment: EquipmentRef[]; aliases: Record<string, string> }

export interface Threshold { alert: number; alarm: number; source: string; version: string }
/** clé : `${equipment}|${parameter}` (point générique) ou `${equipment}|${point}|${parameter}` */
export type ThresholdTable = Record<string, Threshold>;

export type VibStatus = 'normal' | 'alerte' | 'alarme' | 'non évalué' | 'manquante';

export interface PendingAlias { visitor: number; raw: string; provenance: string }

export interface NormalizeResult {
  measurements: Measurement[];
  pending: PendingAlias[];
  anomalies: string[];
  duplicates: number;
}

const DIRS: Direction[] = ['H', 'V', 'A'];

function cell(sheet: VibSheet, row: number, col: string) {
  return `${sheet.fileName} › ${sheet.sheet} › ${col}${row}`;
}

export function normalizeSheets(sheets: VibSheet[], ref: VibReferential, existingIds: Set<string> = new Set()): NormalizeResult {
  const byCode = new Map(ref.equipment.map((e) => [e.code, e]));
  const out: Measurement[] = [];
  const pending: PendingAlias[] = [];
  const anomalies: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const s of sheets) {
    for (const r of s.rows) {
      const code = ref.aliases[r.equipmentRaw.trim().toUpperCase()];
      const eq = code ? byCode.get(code) : undefined;
      if (!eq) { pending.push({ visitor: s.visitor, raw: r.equipmentRaw, provenance: cell(s, r.row, 'A') }); continue; }
      const push = (point: string, parameter: VibParameter, value: number | null | undefined, col: string) => {
        if (!eq.points.includes(point) && parameter !== 'rpm') {
          if (value !== null && value !== undefined) anomalies.push(`${eq.label} : point ${point} non autorisé (${cell(s, r.row, col)})`);
          return;
        }
        const session = `${s.visitor}|${s.measuredAt.slice(0, 10)}`;
        const id = `${session}|${eq.code}|${point}|${parameter}`;
        if (seen.has(id) || existingIds.has(id)) { duplicates++; return; }
        seen.add(id);
        if (typeof value === 'number' && (Number.isNaN(value) || value < 0)) {
          anomalies.push(`${eq.label} ${point} : valeur invalide (${cell(s, r.row, col)})`);
          return;
        }
        out.push({
          id, visitor: s.visitor, measuredAt: s.measuredAt, sector: eq.sector, equipment: eq.code, point, parameter,
          value: value === undefined ? null : value, unit: PARAM_LABEL[parameter].unit, device: s.device,
          observation: r.observation, provenance: cell(s, r.row, col)
        });
      };
      DIRS.forEach((d, i) => push(`${r.palier}${d}`, 'velocity_mm_s', r.velocity[d], String.fromCharCode(67 + i)));
      DIRS.forEach((d, i) => push(`${r.palier}${d}`, 'envelope_gE', r.envelope[d], String.fromCharCode(70 + i)));
      push(`${r.palier}`, 'temperature_C', r.temperature, 'I');
      if (r.palier === 1) push('arbre', 'rpm', r.rpm, 'J');
    }
  }
  return { measurements: out, pending, anomalies, duplicates };
}

export function thresholdFor(t: ThresholdTable, m: Pick<Measurement, 'equipment' | 'point' | 'parameter'>): Threshold | null {
  return t[`${m.equipment}|${m.point}|${m.parameter}`] ?? t[`${m.equipment}|${m.parameter}`] ?? null;
}

export function evaluate(m: Measurement, t: ThresholdTable): VibStatus {
  if (m.value === null) return 'manquante';
  if (m.parameter === 'rpm') return 'non évalué';
  const th = thresholdFor(t, m);
  if (!th) return 'non évalué';
  if (m.value >= th.alarm) return 'alarme';
  if (m.value >= th.alert) return 'alerte';
  return 'normal';
}

export interface TrendStats { count: number; last: number | null; min: number | null; max: number | null; mean: number | null; changePct: number | null }

/** Statistiques sur des mesures comparables ; pas de variation relative si la référence vaut zéro. */
export function trendStats(values: Array<number | null>): TrendStats {
  const v = values.filter((x): x is number => typeof x === 'number');
  if (v.length === 0) return { count: 0, last: null, min: null, max: null, mean: null, changePct: null };
  const first = v[0];
  const last = v[v.length - 1];
  return {
    count: v.length,
    last,
    min: Math.min(...v),
    max: Math.max(...v),
    mean: Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100,
    changePct: first === 0 || v.length < 2 ? null : Math.round(((last - first) / first) * 1000) / 10
  };
}

export interface SheetCheck { visitor: number; present: boolean; fileName: string | null; rows: number; valid: boolean; reason: string }

export function checkSheets(expected: number, sheets: VibSheet[]): SheetCheck[] {
  const out: SheetCheck[] = [];
  for (let v = 1; v <= expected; v++) {
    const s = sheets.find((x) => x.visitor === v);
    if (!s) out.push({ visitor: v, present: false, fileName: null, rows: 0, valid: false, reason: 'Fiche absente du dossier Visiteur_' + v });
    else if (s.rows.length === 0) out.push({ visitor: v, present: true, fileName: s.fileName, rows: 0, valid: false, reason: 'Fiche vide' });
    else out.push({ visitor: v, present: true, fileName: s.fileName, rows: s.rows.length, valid: true, reason: 'Complète et stable' });
  }
  return out;
}
