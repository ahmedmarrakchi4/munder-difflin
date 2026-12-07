// Tâche 1 — KPI Maintenance (§5). Validation déterministe des lignes source et comparaison avec
// la destination. Les colonnes et règles réelles restent à configurer : ce module ne fait que
// appliquer un profil de mapping fourni (fictif en démonstration).

export interface KpiSourceRow {
  line: number;
  ot: string;
  start: string | null;
  end: string | null;
  sector: string;
  equipment: string;
  classification: string;
  cause: string;
  description: string;
}

export interface KpiNormalized {
  key: string;
  ot: string;
  start: string;
  end: string;
  durationMin: number;
  sector: string;
  equipment: string;
  classification: string;
  cause: string;
  description: string;
}

export type KpiVerdict = 'nouveau' | 'identique' | 'corrigé' | 'rejeté';

export interface KpiRowResult {
  source: KpiSourceRow;
  normalized: KpiNormalized | null;
  verdict: KpiVerdict;
  reasons: string[];
  changedFields: string[];
}

export interface KpiReferential {
  classifications: string[];
  /** alias (normalisé) → code équipement référentiel */
  equipmentAliases: Record<string, string>;
}

export interface KpiTotals { lues: number; nouvelles: number; identiques: number; corrigees: number; rejetees: number }

/** Clé métier : un OT peut comporter plusieurs événements → OT + début (clé de démonstration à valider). */
export function kpiKey(ot: string, startIso: string): string {
  return `${ot}|${startIso}`;
}

function alias(s: string): string {
  return s.trim().toUpperCase().replace(/\s+/g, ' ');
}

export function normalizeRow(row: KpiSourceRow, ref: KpiReferential): { value: KpiNormalized | null; reasons: string[] } {
  const reasons: string[] = [];
  if (!row.ot.trim()) reasons.push('Numéro OT manquant');
  if (!row.start) reasons.push('Date de début manquante');
  if (!row.end) reasons.push('Date de fin manquante');
  const start = row.start ? Date.parse(row.start) : NaN;
  const end = row.end ? Date.parse(row.end) : NaN;
  if (row.start && Number.isNaN(start)) reasons.push('Date de début illisible');
  if (row.end && Number.isNaN(end)) reasons.push('Date de fin illisible');
  let durationMin = NaN;
  if (!Number.isNaN(start) && !Number.isNaN(end)) {
    durationMin = Math.round((end - start) / 60_000);
    if (durationMin < 0) reasons.push('Durée négative (fin avant début)');
  }
  const cls = row.classification.trim().toUpperCase();
  if (!ref.classifications.includes(cls)) reasons.push(`Classification inconnue « ${row.classification || 'vide'} »`);
  const eq = ref.equipmentAliases[alias(row.equipment)];
  if (!eq) reasons.push(`Équipement hors référentiel « ${row.equipment || 'vide'} » (mis en attente)`);
  if (!row.cause.trim()) reasons.push('Cause manquante');
  if (reasons.length) return { value: null, reasons };
  const startIso = new Date(start).toISOString();
  return {
    value: {
      key: kpiKey(row.ot.trim(), startIso),
      ot: row.ot.trim(), // zéros initiaux préservés : l'OT reste une chaîne
      start: startIso,
      end: new Date(end).toISOString(),
      durationMin,
      sector: row.sector.trim(),
      equipment: eq,
      classification: cls,
      cause: row.cause.trim(),
      description: row.description
    },
    reasons
  };
}

const COMPARED: Array<keyof KpiNormalized> = ['end', 'durationMin', 'sector', 'equipment', 'classification', 'cause', 'description'];

export function compareKpi(rows: KpiSourceRow[], destination: KpiNormalized[], ref: KpiReferential): { rows: KpiRowResult[]; totals: KpiTotals } {
  const dest = new Map(destination.map((d) => [d.key, d]));
  const seen = new Set<string>();
  const out: KpiRowResult[] = [];
  for (const source of rows) {
    const { value, reasons } = normalizeRow(source, ref);
    if (!value) { out.push({ source, normalized: null, verdict: 'rejeté', reasons, changedFields: [] }); continue; }
    if (seen.has(value.key)) {
      out.push({ source, normalized: value, verdict: 'rejeté', reasons: ['Doublon dans la source (même OT et même début)'], changedFields: [] });
      continue;
    }
    seen.add(value.key);
    const existing = dest.get(value.key);
    if (!existing) { out.push({ source, normalized: value, verdict: 'nouveau', reasons: ['Absente de la destination'], changedFields: [] }); continue; }
    const changed = COMPARED.filter((f) => existing[f] !== value[f]);
    if (changed.length === 0) out.push({ source, normalized: value, verdict: 'identique', reasons: ['Déjà présente, identique'], changedFields: [] });
    else out.push({ source, normalized: value, verdict: 'corrigé', reasons: [`Correction : ${changed.join(', ')}`], changedFields: changed as string[] });
  }
  const totals: KpiTotals = {
    lues: rows.length,
    nouvelles: out.filter((r) => r.verdict === 'nouveau').length,
    identiques: out.filter((r) => r.verdict === 'identique').length,
    corrigees: out.filter((r) => r.verdict === 'corrigé').length,
    rejetees: out.filter((r) => r.verdict === 'rejeté').length
  };
  return { rows: out, totals };
}

/** Rejouer le même lot après publication ne doit créer aucun doublon (idempotence). */
export function applyKpi(destination: KpiNormalized[], results: KpiRowResult[]): KpiNormalized[] {
  const map = new Map(destination.map((d) => [d.key, d]));
  for (const r of results) {
    if ((r.verdict === 'nouveau' || r.verdict === 'corrigé') && r.normalized) map.set(r.normalized.key, r.normalized);
  }
  return [...map.values()].sort((a, b) => a.start.localeCompare(b.start));
}
