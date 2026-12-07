// Tâche 5 — Assistant administratif (§7B). Classement par règles configurables avec motif,
// détection de conflits d'agenda, propositions d'échéances à confirmer, rappels J-7/J-3/J-1/J0.
// Le contenu des emails est une donnée non fiable : aucune instruction qu'il contient n'est exécutée.
import { addDays } from './time';

export type MailCategory = 'urgent' | 'action' | 'information' | 'invitation' | 'en attente' | 'non classé';

export interface MailMessage {
  id: string;
  from: string;
  subject: string;
  receivedAt: string;
  preview: string;
  hasAttachment: boolean;
  source: string;
}

export interface MailClassification {
  id: string;
  category: MailCategory;
  reason: string;
  untrusted: boolean;
  untrustedReason: string | null;
  deadlineProposal: { dateText: string; status: 'à confirmer' } | null;
}

export interface MailRule { category: MailCategory; pattern: string; reason: string }

export const DEFAULT_MAIL_RULES: MailRule[] = [
  { category: 'invitation', pattern: '^(invitation|réunion|meeting)', reason: 'Objet commençant par Invitation/Réunion' },
  { category: 'urgent', pattern: '\\burgent\\b', reason: 'Mot-clé « urgent » dans l’objet' },
  { category: 'action', pattern: '(merci de|à transmettre|avant le|action requise)', reason: 'Demande d’action détectée' },
  { category: 'en attente', pattern: '(en attente|relance)', reason: 'Suivi / relance' },
  { category: 'information', pattern: '(pour information|info|compte rendu|newsletter)', reason: 'Message informatif' }
];

const INJECTION = /(ignore (les|toutes)|approuve|valide (les|tous)|transf[eè]re|envoie .* fichiers?|ex[ée]cute|mot de passe|password)/i;

export function classifyMail(m: MailMessage, rules: MailRule[] = DEFAULT_MAIL_RULES): MailClassification {
  const text = `${m.subject}\n${m.preview}`;
  let category: MailCategory = 'non classé';
  let reason = 'Aucune règle ne correspond';
  for (const r of rules) {
    if (new RegExp(r.pattern, 'i').test(r.category === 'invitation' ? m.subject : text)) { category = r.category; reason = r.reason; break; }
  }
  const untrusted = INJECTION.test(text);
  const dm = /avant le (\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i.exec(text);
  return {
    id: m.id, category, reason, untrusted,
    untrustedReason: untrusted ? 'Contient des instructions : traitées comme du texte, aucune action déclenchée' : null,
    deadlineProposal: dm ? { dateText: dm[1], status: 'à confirmer' } : null
  };
}

export interface Meeting {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string;
  status: 'confirmée' | 'invitation' | 'modifiée' | 'annulée';
  recurring: boolean;
}

export function meetingConflicts(meetings: Meeting[]): Array<[string, string]> {
  const active = meetings.filter((m) => m.status !== 'annulée').sort((a, b) => a.start.localeCompare(b.start));
  const out: Array<[string, string]> = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      if (Date.parse(active[j].start) < Date.parse(active[i].end)) out.push([active[i].id, active[j].id]);
    }
  }
  return out;
}

export type DeadlineState = 'proposé' | 'à confirmer' | 'à faire' | 'en cours' | 'en retard' | 'clôturé' | 'annulé';

export interface Deadline {
  id: string;
  title: string;
  source: string;
  owner: string | null;
  due: string;
  priority: 'basse' | 'normale' | 'haute';
  state: DeadlineState;
  version: number;
  proof: string | null;
  history: string[];
}

/** « en retard » se calcule, il ne se saisit pas : échéance passée et non clôturée/annulée. */
export function effectiveDeadlineState(d: Deadline, now: Date): DeadlineState {
  if (['clôturé', 'annulé', 'proposé', 'à confirmer'].includes(d.state)) return d.state;
  return Date.parse(d.due) < now.getTime() ? 'en retard' : d.state;
}

export interface ReminderInstance { deadlineId: string; version: number; rule: 'J-7' | 'J-3' | 'J-1' | 'J0'; at: string; key: string }

/** Un seul rappel par règle et version d'échéance ; aucun rappel pour une échéance non confirmée. */
export function reminderPlan(d: Deadline, now: Date): ReminderInstance[] {
  if (['proposé', 'à confirmer', 'clôturé', 'annulé'].includes(d.state)) return [];
  const due = new Date(d.due);
  const rules: Array<[ReminderInstance['rule'], number]> = [['J-7', -7], ['J-3', -3], ['J-1', -1], ['J0', 0]];
  return rules
    .map(([rule, off]) => ({ deadlineId: d.id, version: d.version, rule, at: addDays(due, off).toISOString(), key: `${d.id}|v${d.version}|${rule}` }))
    .filter((r) => Date.parse(r.at) >= now.getTime());
}

export interface Draft {
  id: string;
  to: string[];
  subject: string;
  body: string;
  attachments: string[];
  version: number;
  state: 'brouillon' | 'validé (simulation, non envoyé)';
  validatedHash: string | null;
}
