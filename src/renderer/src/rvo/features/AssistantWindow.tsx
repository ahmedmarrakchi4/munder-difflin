import { useState } from 'react';
import { effectiveDeadlineState, meetingConflicts, type MailCategory } from '@shared/rvo/admin';
import { fmtDate, fmtDateTime, fmtTime } from '@shared/rvo/time';
import { Tabs } from '../ui/Window';
import { Fictif } from '../ui/bits';
import type { FeatureProps } from './common';

type Tab = 'inbox' | 'drafts' | 'calendar' | 'deadlines' | 'report';

export function AssistantData({ engine, tab: initial, notify }: FeatureProps) {
  const [tab, setTab] = useState<Tab>((initial as Tab) ?? 'inbox');
  const [cat, setCat] = useState<MailCategory | 'tous'>('tous');
  const w = engine.world.admin;
  const now = engine.clock.now();
  const synced = !!w.lastSync;
  const conflicts = meetingConflicts(w.meetings);
  const inConflict = new Set(conflicts.flat());
  const draft = w.drafts[0];
  const [body, setBody] = useState(draft?.body ?? '');
  const reminders = engine.reminders();
  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['inbox', 'Boîte de réception'], ['drafts', 'Brouillons'], ['calendar', 'Calendrier'], ['deadlines', 'Échéances'], ['report', 'Rapport du jour']]} />
      {tab === 'inbox' && (
        <div className="rvo-pane">
          {!synced ? <p className="rvo-muted">Pas encore synchronisé. Démarrez la simulation (jeu d’emails <Fictif />, lecture seule). Une synchronisation absente n’est pas une boîte vide.</p> : (
            <>
              <div className="rvo-chips">{(['tous', 'urgent', 'action', 'invitation', 'en attente', 'information', 'non classé'] as const).map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
              <table className="rvo-table dense"><thead><tr><th>Expéditeur</th><th>Objet</th><th>Reçu</th><th>Priorité</th><th>Motif</th><th>Action proposée</th></tr></thead>
                <tbody>{w.mails.filter((m) => cat === 'tous' || w.classes[m.id]?.category === cat).map((m) => {
                  const c = w.classes[m.id];
                  return (
                    <tr key={m.id} className={c?.untrusted ? 'untrusted' : ''}>
                      <td className="small">{m.from}</td><td><strong>{m.subject}</strong><br /><span className="small">{m.preview}</span>{c?.untrusted && <div className="rvo-alert small">⚠ {c.untrustedReason}</div>}</td>
                      <td>{fmtDateTime(m.receivedAt)}</td><td><span className={`rvo-verdict m-${c?.category.replace(' ', '-')}`}>{c?.category}</span></td>
                      <td className="small">{c?.reason}</td>
                      <td className="small">{c?.deadlineProposal ? `Échéance « ${c.deadlineProposal.dateText} » ${c.deadlineProposal.status}` : c?.category === 'invitation' ? 'Décision locale sur l’invitation' : '—'}</td>
                    </tr>
                  );
                })}</tbody></table>
              <p className="rvo-muted small">Aucun statut de lecture modifié, aucun déplacement, transfert ni suppression. Source : {w.mails[0]?.source}.</p>
            </>
          )}
        </div>
      )}
      {tab === 'drafts' && draft && (
        <div className="rvo-pane">
          <table className="rvo-table"><tbody>
            <tr><th>Destinataires</th><td>{draft.to.join(', ')}</td></tr>
            <tr><th>Objet</th><td>{draft.subject}</td></tr>
            <tr><th>Pièces jointes</th><td>{draft.attachments.length ? draft.attachments.join(', ') : 'aucune'}</td></tr>
            <tr><th>Version / état</th><td>v{draft.version} — {draft.state}{draft.validatedHash ? ` (empreinte ${draft.validatedHash})` : ''}</td></tr>
          </tbody></table>
          <textarea className="rvo-textarea" value={body} onChange={(e) => setBody(e.target.value)} rows={7} aria-label="Corps du brouillon" />
          <div className="rvo-row">
            <button className="rvo-btn" disabled={body === draft.body} onClick={() => engine.updateDraft(draft.id, { body })}>Enregistrer (invalide toute validation)</button>
            <button className="rvo-btn primary" disabled={body !== draft.body || draft.state !== 'brouillon'} onClick={() => notify(engine.validateDraft(draft.id, draft.version).message)}>Valider l’envoi (simulation — rien n’est envoyé)</button>
          </div>
        </div>
      )}
      {tab === 'calendar' && (
        <div className="rvo-pane">
          <table className="rvo-table"><thead><tr><th>Jour</th><th>Horaire (Africa/Tunis)</th><th>Réunion</th><th>Lieu</th><th>État</th></tr></thead>
            <tbody>{[...w.meetings].sort((a, b) => a.start.localeCompare(b.start)).map((m) => (
              <tr key={m.id} className={m.status === 'annulée' ? 'cancelled' : inConflict.has(m.id) ? 'conflict' : ''}>
                <td>{fmtDate(m.start)}</td><td>{fmtTime(m.start).slice(0, 5)}–{fmtTime(m.end).slice(0, 5)}</td>
                <td>{m.title}{m.recurring ? ' ↻' : ''}</td><td>{m.location}</td>
                <td>{m.status}{inConflict.has(m.id) ? ' · ⚠ chevauchement' : ''}</td>
              </tr>
            ))}</tbody></table>
          <p className="rvo-note">Aucune acceptation, refus ou modification sans décision locale. Écriture calendrier désactivée.</p>
        </div>
      )}
      {tab === 'deadlines' && (
        <div className="rvo-pane">
          <table className="rvo-table dense"><thead><tr><th>Titre</th><th>Source</th><th>Responsable</th><th>Échéance</th><th>Priorité</th><th>État</th><th>Actions</th></tr></thead>
            <tbody>{w.deadlines.map((d) => {
              const st = effectiveDeadlineState(d, now);
              return (
                <tr key={d.id} className={`d-${st.replace(' ', '-')}`}>
                  <td>{d.title}</td><td className="small">{d.source}</td><td>{d.owner ?? <em>non renseigné</em>}</td><td>{fmtDateTime(d.due)}</td><td>{d.priority}</td>
                  <td><span className={`rvo-verdict d-${st.replace(' ', '-')}`}>{st}</span>{d.proof ? <div className="small">preuve : {d.proof}</div> : null}</td>
                  <td className="rvo-row">
                    {st === 'à confirmer' && <button className="rvo-btn small" onClick={() => engine.updateDeadline(d.id, 'confirm')}>Confirmer</button>}
                    {!['clôturé', 'annulé', 'à confirmer'].includes(st) && <button className="rvo-btn small" onClick={() => engine.updateDeadline(d.id, 'postpone', 7)}>Reporter +7 j</button>}
                    {!['clôturé', 'annulé'].includes(st) && <button className="rvo-btn small" onClick={() => engine.updateDeadline(d.id, 'close', 'Clôture manuelle (démo)')}>Clôturer</button>}
                  </td>
                </tr>
              );
            })}</tbody></table>
          <h4>Rappels planifiés ({reminders.length})</h4>
          <p className="small">{reminders.slice(0, 12).map((r) => `${r.rule} ${w.deadlines.find((d) => d.id === r.deadlineId)?.title.split(' (')[0]} (${fmtDate(r.at)})`).join(' · ') || 'aucun'}</p>
          <p className="rvo-note">Une échéance extraite d’un email reste « à confirmer » et ne génère aucun rappel. Aucune relance automatique aux tiers.</p>
        </div>
      )}
      {tab === 'report' && (
        <div className="rvo-pane">
          <table className="rvo-table"><tbody>
            <tr><th>Dernière synchronisation</th><td>{w.lastSync ? fmtDateTime(w.lastSync) : 'jamais — données indisponibles'}</td></tr>
            <tr><th>Emails à traiter</th><td>{synced ? Object.values(w.classes).filter((c) => ['urgent', 'action', 'invitation'].includes(c.category)).length : '—'}</td></tr>
            <tr><th>Réunions / conflits</th><td>{w.meetings.filter((m) => m.status !== 'annulée').length} / {conflicts.length}</td></tr>
            <tr><th>Échéances en retard</th><td>{w.deadlines.filter((d) => effectiveDeadlineState(d, now) === 'en retard').length}</td></tr>
            <tr><th>Ambiguïtés</th><td>{w.deadlines.filter((d) => !d.owner).length} échéance(s) sans responsable ; {synced ? Object.values(w.classes).filter((c) => c.untrusted).length : '—'} email(s) non fiable(s)</td></tr>
            <tr><th>Connecteur</th><td>Microsoft Graph non configuré — démonstration, aucun appel réseau</td></tr>
          </tbody></table>
        </div>
      )}
    </>
  );
}
