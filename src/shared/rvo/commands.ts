// Courtier de commandes typées (§2.2, §7A). Le manager ne peut demander que des actions
// prédéfinies ; aucun texte libre, email ou message Telegram ne devient une commande arbitraire.
// L'interprétation ci-dessous est déterministe (mode sans IA) : mots-clés français fixes.
import type { WorkerId } from './contracts';

export const ACTIONS = {
  'kpi.preview':          { worker: 'kpi',       label: 'Préparer la mise à jour KPI (vérification période + aperçu)', effect: 'prepare' },
  'vibration.prepare':    { worker: 'vibration', label: 'Vérifier les quatre fiches et préparer l’import vibration',   effect: 'prepare' },
  'maximo.review':        { worker: 'maximo',    label: 'Lire les OT et préparer la revue Maximo',                       effect: 'prepare' },
  'admin.sync':           { worker: 'assistant', label: 'Synchroniser emails, agenda et échéances (jeu fictif)',          effect: 'read' },
  'admin.list_deadlines': { worker: 'assistant', label: 'Lister les échéances proches',                                   effect: 'read' },
  'manager.daily_brief':  { worker: 'manager',   label: 'Bilan du jour : collecte parallèle et synthèse sourcée',         effect: 'read' }
} as const satisfies Record<string, { worker: WorkerId; label: string; effect: 'read' | 'prepare' }>;

export type ActionId = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[];

export function isAllowedAction(x: unknown): x is ActionId {
  return typeof x === 'string' && Object.prototype.hasOwnProperty.call(ACTIONS, x);
}

export type Priority = 'basse' | 'normale' | 'haute';

export interface PlanStep {
  action: ActionId;
  worker: WorkerId;
  label: string;
  enabled: boolean;
  dependsOn: ActionId[];
}

export type Interpretation =
  | { kind: 'plan'; intent: string; steps: PlanStep[]; priority: Priority }
  | { kind: 'refused'; reason: string }
  | { kind: 'clarify'; question: string; suggestions: string[] };

function norm(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

function step(action: ActionId, dependsOn: ActionId[] = []): PlanStep {
  const a = ACTIONS[action];
  return { action, worker: a.worker, label: a.label, enabled: true, dependsOn };
}

/** Demandes qui exigent une décision humaine locale : jamais exécutées par le manager. */
const FORBIDDEN: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(approuv|valid)\w*\b.*\b(ot|maximo|ordre)/, reason: 'L’approbation des OT exige une confirmation humaine locale dans la fenêtre Maximo ; le manager ne peut que préparer la revue.' },
  { re: /\b(envoi|envoie|envoyer|transf[eè]re|forward)\w*\b.*\b(mail|email|courriel|message)/, reason: 'L’envoi d’un email exige une validation locale du brouillon par Ahmed.' },
  { re: /\b(supprim|efface|delete|rm |del )\w*/, reason: 'Aucune suppression n’est autorisée par le courtier de commandes.' },
  { re: /\b(publi|ecri|ecrire|commit)\w*\b.*\b(excel|kpi|classeur)/, reason: 'La publication Excel est confirmée localement après aperçu ; elle ne peut pas être commandée à distance.' },
  { re: /\b(accept|refus|annul|modifi|deplac)\w*\b.*\b(reunion|rendez|invitation)/, reason: 'Aucune modification de réunion sans décision locale.' },
  { re: /(powershell|cmd\.exe|bash|shell|script|https?:\/\/|\.exe\b|[a-z]:\\)/, reason: 'Commande libre, URL ou chemin refusés : seules les actions prédéfinies sont autorisées.' },
  { re: /\b(embauch|recrut|ajoute un agent|nouvel agent)/, reason: 'Le manager ne peut pas embaucher d’agent sans modification de la configuration.' },
  { re: /\b(seuil|plafond)\w*\b.*\b(change|modifi|fixe|mets|met)/, reason: 'Les seuils et plafonds sont des décisions métier saisies et validées localement.' }
];

export function interpretRequest(text: string): Interpretation {
  const t = norm(text);
  if (!t) return { kind: 'clarify', question: 'Que souhaitez-vous ?', suggestions: SUGGESTIONS };
  for (const f of FORBIDDEN) if (f.re.test(t)) return { kind: 'refused', reason: f.reason };

  if (/\b(bilan|synthese|resume|point)\b.*\b(jour|journee|matin|soir)?/.test(t) && /\b(bilan|synthese|resume)\b/.test(t)) {
    return { kind: 'plan', intent: 'Bilan du jour', priority: 'normale', steps: [step('manager.daily_brief')] };
  }
  const steps: PlanStep[] = [];
  if (/\bkpi\b|indicateur|disponibilite|mtbf|mttr/.test(t)) steps.push(step('kpi.preview'));
  if (/vibra|fiche|visiteur|palier/.test(t)) steps.push(step('vibration.prepare'));
  if (/\bot\b|\bots\b|maximo|ordre[s]? de travail/.test(t)) steps.push(step('maximo.review'));
  if (/reunion|agenda|calendrier|rendez|mail|courrier|boite/.test(t)) steps.push(step('admin.sync'));
  if (/echeance|deadline|retard|rappel|plan d.action/.test(t)) steps.push(step('admin.list_deadlines'));
  if (steps.length === 0) {
    return { kind: 'clarify', question: 'Je n’ai pas reconnu d’action autorisée. Pouvez-vous préciser ?', suggestions: SUGGESTIONS };
  }
  const priority: Priority = /urgent|vite|immediat|prioritaire/.test(t) ? 'haute' : 'normale';
  return { kind: 'plan', intent: steps.map((s) => ACTIONS[s.action].label).join(' + '), priority, steps };
}

export const SUGGESTIONS = ['Actualise le KPI', 'Analyse les vibrations', 'Vérifie les OT', 'Quelles sont mes réunions ?', 'Bilan du jour'];

// ── Telegram (MVP) : commandes fixes, réponses génériques, aucune mutation (§7A) ──
export const TELEGRAM_COMMANDS = ['/start', '/help', '/status', '/today', '/kpi', '/vibration', '/maximo', '/agenda', '/deadlines', '/tasks', '/mute', '/unmute'] as const;
export type TelegramCommand = (typeof TELEGRAM_COMMANDS)[number];

export function telegramCommandAction(cmd: string): ActionId | null {
  switch (cmd) {
    case '/kpi': return 'kpi.preview';
    case '/vibration': return 'vibration.prepare';
    case '/maximo': return 'maximo.review';
    case '/agenda': return 'admin.sync';
    case '/deadlines': return 'admin.list_deadlines';
    case '/today': return 'manager.daily_brief';
    default: return null;
  }
}
