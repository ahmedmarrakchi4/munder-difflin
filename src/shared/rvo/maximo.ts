// Tâche 3 — Revue des OT Maximo (§7, §10.4). Préparation déterministe de la liste de revue,
// consentement explicite lié à la version du lot et à son empreinte, revalidation avant toute
// action. L'approbation autonome est interdite dans cette version.
import { demoDigest, stableJson } from './contracts';

export interface MaximoOt {
  wonum: string;
  site: string;
  description: string;
  equipment: string;
  sector: string;
  worktype: string;
  status: string;
  cost: number | null;
  currency: string;
  currentGroup: string | null;
  rowstamp: number;
}

export interface GroupRule { sector: string; worktype: string; group: string }

export interface MaximoRules {
  validated: boolean;
  label: string;
  costField: string | null;
  currency: string | null;
  costLimit: number | null;
  eligibleStatuses: string[];
  zeroCost: 'à vérifier' | 'exception';
  groupMapping: GroupRule[];
  version: string;
}

export type ReviewResult = 'conforme' | 'exception' | 'à vérifier';

export interface ReviewItem {
  wonum: string;
  description: string;
  equipment: string;
  status: string;
  cost: number | null;
  currency: string;
  currentGroup: string | null;
  proposedGroup: string | null;
  result: ReviewResult;
  reason: string;
  expected: { status: string; cost: number | null; group: string | null; rowstamp: number };
}

export interface MaximoReview {
  id: string;
  version: number;
  createdAt: string;
  expiresAt: string;
  rulesVersion: string;
  items: ReviewItem[];
  hash: string;
}

/** Règles incomplètes = blocage (§7.2 : aucun seuil ni groupe supposé). */
export function rulesBlockers(r: MaximoRules): string[] {
  const b: string[] = [];
  if (!r.validated) b.push('Règles non validées par le responsable métier');
  if (!r.costField) b.push('Champ de coût non défini');
  if (!r.currency) b.push('Devise non définie');
  if (r.costLimit === null) b.push('Plafond de coût non renseigné');
  if (r.eligibleStatuses.length === 0) b.push('Statuts éligibles non renseignés');
  if (r.groupMapping.length === 0) b.push('Référentiel des groupes d’exécution vide');
  return b;
}

export function reviewOne(ot: MaximoOt, r: MaximoRules): ReviewItem {
  const matches = r.groupMapping.filter((g) => g.sector === ot.sector && g.worktype === ot.worktype);
  const proposed = matches.length === 1 ? matches[0].group : null;
  let result: ReviewResult = 'conforme';
  let reason = 'Coût sous le plafond et groupe déterminé par le référentiel';
  if (!r.eligibleStatuses.includes(ot.status)) { result = 'exception'; reason = `Statut « ${ot.status} » non éligible`; }
  else if (matches.length === 0) { result = 'exception'; reason = 'Aucune règle de groupe ne correspond'; }
  else if (matches.length > 1) { result = 'exception'; reason = 'Groupe ambigu : plusieurs règles correspondent'; }
  else if (ot.cost === null || ot.cost === 0) { result = r.zeroCost; reason = 'Coût manquant ou nul : contrôle requis'; }
  else if (r.currency && ot.currency !== r.currency) { result = 'exception'; reason = `Devise ${ot.currency} différente de ${r.currency}`; }
  else if (r.costLimit !== null && ot.cost > r.costLimit) { result = 'exception'; reason = `Coût ${ot.cost} > plafond ${r.costLimit}`; }
  return {
    wonum: ot.wonum, description: ot.description, equipment: ot.equipment, status: ot.status,
    cost: ot.cost, currency: ot.currency, currentGroup: ot.currentGroup, proposedGroup: proposed, result, reason,
    expected: { status: ot.status, cost: ot.cost, group: ot.currentGroup, rowstamp: ot.rowstamp }
  };
}

export function prepareReview(id: string, version: number, ots: MaximoOt[], r: MaximoRules, now: Date, ttlMin = 60): { review: MaximoReview | null; blockers: string[] } {
  const blockers = rulesBlockers(r);
  if (blockers.length) return { review: null, blockers };
  const items = ots.map((o) => reviewOne(o, r));
  const review: MaximoReview = {
    id, version, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + ttlMin * 60_000).toISOString(),
    rulesVersion: r.version, items, hash: demoDigest(stableJson({ id, version, rules: r.version, items }))
  };
  return { review, blockers: [] };
}

export interface ConsentRecord {
  reviewId: string;
  reviewVersion: number;
  reviewHash: string;
  rulesVersion: string;
  wonums: string[];
  expected: Record<string, ReviewItem['expected'] & { proposedGroup: string | null }>;
  operator: string;
  timestamp: string;
  hash: string;
}

export type ConsentError =
  | 'REVIEW_EXPIRED' | 'VERSION_MISMATCH' | 'HASH_MISMATCH' | 'EMPTY_SELECTION' | 'NOT_ACKNOWLEDGED'
  | 'ITEM_NOT_CONFORME' | 'UNKNOWN_ITEM' | 'REMOTE_ORIGIN';

export interface ConsentRequest {
  reviewId: string;
  reviewVersion: number;
  reviewHash: string;
  wonums: string[];
  acknowledged: boolean;
  operator: string;
  origin: 'local' | 'telegram';
}

/** Le consentement est vérifié côté moteur : jamais déduit d'une animation ni d'un message distant. */
export function confirmReview(review: MaximoReview, req: ConsentRequest, now: Date): { ok: true; consent: ConsentRecord } | { ok: false; error: ConsentError } {
  if (req.origin !== 'local') return { ok: false, error: 'REMOTE_ORIGIN' };
  if (now.getTime() > Date.parse(review.expiresAt)) return { ok: false, error: 'REVIEW_EXPIRED' };
  if (req.reviewVersion !== review.version) return { ok: false, error: 'VERSION_MISMATCH' };
  if (req.reviewHash !== review.hash) return { ok: false, error: 'HASH_MISMATCH' };
  if (!req.acknowledged) return { ok: false, error: 'NOT_ACKNOWLEDGED' };
  const unique = [...new Set(req.wonums)];
  if (unique.length === 0) return { ok: false, error: 'EMPTY_SELECTION' };
  const expected: ConsentRecord['expected'] = {};
  for (const w of unique) {
    const it = review.items.find((i) => i.wonum === w);
    if (!it) return { ok: false, error: 'UNKNOWN_ITEM' };
    if (it.result !== 'conforme') return { ok: false, error: 'ITEM_NOT_CONFORME' };
    expected[w] = { ...it.expected, proposedGroup: it.proposedGroup };
  }
  const base = { reviewId: review.id, reviewVersion: review.version, reviewHash: review.hash, rulesVersion: review.rulesVersion, wonums: unique, expected, operator: req.operator, timestamp: now.toISOString() };
  return { ok: true, consent: { ...base, hash: demoDigest(stableJson(base)) } };
}

/** Relecture avant action : tout changement de coût, groupe, statut ou version invalide l'autorisation. */
export function revalidate(consent: ConsentRecord, current: MaximoOt | undefined): { ok: true } | { ok: false; reason: string } {
  if (!current) return { ok: false, reason: 'OT introuvable à la relecture' };
  const e = consent.expected[current.wonum];
  if (!e) return { ok: false, reason: 'OT hors du consentement' };
  if (current.rowstamp !== e.rowstamp) {
    const what: string[] = [];
    if (current.cost !== e.cost) what.push(`coût ${e.cost} → ${current.cost}`);
    if (current.status !== e.status) what.push(`statut ${e.status} → ${current.status}`);
    if (current.currentGroup !== e.group) what.push(`groupe ${e.group ?? '—'} → ${current.currentGroup ?? '—'}`);
    return { ok: false, reason: `OT modifié depuis la revue (${what.join(', ') || 'version'}) : nouvelle validation requise` };
  }
  return { ok: true };
}

export const ERROR_TEXT: Record<ConsentError, string> = {
  REVIEW_EXPIRED: 'Revue expirée : relancer la préparation.',
  VERSION_MISMATCH: 'La revue a changé de version : relire avant de confirmer.',
  HASH_MISMATCH: 'Le contenu de la revue ne correspond plus à ce qui est affiché.',
  EMPTY_SELECTION: 'Aucun OT sélectionné.',
  NOT_ACKNOWLEDGED: 'Cochez la confirmation explicite du lot.',
  ITEM_NOT_CONFORME: 'Seuls les OT conformes peuvent être confirmés ; les exceptions restent à traiter.',
  UNKNOWN_ITEM: 'OT inconnu dans cette revue.',
  REMOTE_ORIGIN: 'Aucune approbation depuis Telegram ou un canal distant.'
};
