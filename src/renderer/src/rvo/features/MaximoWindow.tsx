import { useEffect, useState } from 'react';
import { ERROR_TEXT, rulesBlockers, type ConsentError } from '@shared/rvo/maximo';
import { fmtDateTime, fmtTime } from '@shared/rvo/time';
import { Tabs } from '../ui/Window';
import { Fictif } from '../ui/bits';
import type { FeatureProps } from './common';

type Tab = 'connexion' | 'file' | 'regles' | 'revue' | 'journal';

export function MaximoData({ engine, tab: initial, notify }: FeatureProps) {
  const w = engine.world.maximo;
  const job = engine.activeJob('maximo');
  const reviewWaiting = job?.waiting?.stage === 'REVIEW_READY';
  const [tab, setTab] = useState<Tab>((initial as Tab) ?? (reviewWaiting ? 'revue' : 'file'));
  const [sel, setSel] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  const [filter, setFilter] = useState<'tous' | 'conforme' | 'exception' | 'à vérifier'>('tous');
  const review = w.review;
  useEffect(() => { setSel([]); setAck(false); }, [review?.id, review?.version]);
  const items = review ? review.items.filter((i) => filter === 'tous' || i.result === filter) : [];
  const blockers = rulesBlockers(w.rules);
  const selectedItems = review?.items.filter((i) => sel.includes(i.wonum)) ?? [];
  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['connexion', 'Connexion'], ['file', 'File OT'], ['regles', 'Règles'], ['revue', 'Revue et confirmation'], ['journal', 'Journal']]} />
      {tab === 'connexion' && (
        <div className="rvo-pane">
          <table className="rvo-table"><tbody>
            <tr><th>Adaptateur</th><td>Simulation (aucune connexion Maximo). Production : API REST/OSLC si autorisée, sinon Playwright visible ou PAD assisté.</td></tr>
            <tr><th>URL d’entreprise</th><td>Non configurée — à valider avec l’IT</td></tr>
            <tr><th>Session</th><td>{w.session ? 'Ouverte (simulée)' : 'Fermée'} — authentification interactive, aucun mot de passe stocké, aucun contournement MFA</td></tr>
            <tr><th>Test lecture seule</th><td>Simulé lors de « Démarrer la simulation »</td></tr>
          </tbody></table>
        </div>
      )}
      {tab === 'file' && (
        <div className="rvo-pane">
          <table className="rvo-table dense">
            <thead><tr><th>OT / site</th><th>Description</th><th>Équipement</th><th>Statut</th><th>Coût</th><th>Groupe actuel</th></tr></thead>
            <tbody>{w.ots.map((o) => (
              <tr key={o.wonum}><td><code>{o.wonum}</code><br /><span className="small">{o.site}</span></td><td>{o.description}</td><td>{o.equipment}</td><td>{o.status}</td><td>{o.cost === null ? '—' : `${o.cost} ${o.currency}`}</td><td>{o.currentGroup ?? '—'}</td></tr>
            ))}</tbody>
          </table>
          <p className="rvo-muted small">File <Fictif /> — 8 OT, pagination simulée.</p>
        </div>
      )}
      {tab === 'regles' && (
        <div className="rvo-pane">
          <div className="rvo-chips">
            <button className={w.rules.version !== 'empty-0' ? 'on' : ''} onClick={() => engine.setMaximoRules('demo')}>Profil de démonstration (fictif)</button>
            <button className={w.rules.version === 'empty-0' ? 'on' : ''} onClick={() => engine.setMaximoRules('empty')}>Configuration initiale (vide)</button>
          </div>
          {blockers.length > 0 && <div className="rvo-alert">Blocage : {blockers.join(' ; ')}. Aucune revue n’est produite tant que les règles ne sont pas renseignées et validées.</div>}
          <table className="rvo-table"><tbody>
            <tr><th>Profil</th><td>{w.rules.label} · {w.rules.version}</td></tr>
            <tr><th>Champ de coût</th><td>{w.rules.costField ?? 'non défini'}</td></tr>
            <tr><th>Plafond</th><td>{w.rules.costLimit === null ? 'non renseigné' : `${w.rules.costLimit} ${w.rules.currency}`}</td></tr>
            <tr><th>Statuts éligibles</th><td>{w.rules.eligibleStatuses.join(', ') || 'aucun'}</td></tr>
            <tr><th>Coût nul/manquant</th><td>{w.rules.zeroCost}</td></tr>
          </tbody></table>
          {w.rules.groupMapping.length > 0 && (
            <table className="rvo-table dense"><thead><tr><th>Secteur</th><th>Type de travail</th><th>Groupe</th></tr></thead>
              <tbody>{w.rules.groupMapping.map((g, i) => <tr key={i}><td>{g.sector}</td><td>{g.worktype}</td><td>{g.group}</td></tr>)}</tbody></table>
          )}
        </div>
      )}
      {tab === 'revue' && (
        <div className="rvo-pane">
          {!review ? <p className="rvo-muted">Aucune revue. Démarrez la simulation pour lire les OT et préparer la liste.</p> : (
            <>
              <p className="small">Revue <code>{review.id}</code> v{review.version} · règles {review.rulesVersion} · expire à {fmtTime(review.expiresAt)} · empreinte <code>{review.hash}</code></p>
              <div className="rvo-chips">
                {(['tous', 'conforme', 'exception', 'à vérifier'] as const).map((f) => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f} {f === 'tous' ? review.items.length : review.items.filter((i) => i.result === f).length}</button>)}
              </div>
              <table className="rvo-table dense">
                <thead><tr><th>Sél.</th><th>OT</th><th>Coût</th><th>Groupe actuel → proposé</th><th>Contrôle</th><th>Motif</th></tr></thead>
                <tbody>{items.map((i) => (
                  <tr key={i.wonum} className={`r-${i.result.replace(' ', '-').replace('à', 'a')}`}>
                    <td><input type="checkbox" aria-label={`Sélectionner ${i.wonum}`} disabled={i.result !== 'conforme' || !reviewWaiting} checked={sel.includes(i.wonum)} onChange={(e) => setSel(e.target.checked ? [...sel, i.wonum] : sel.filter((x) => x !== i.wonum))} /></td>
                    <td><code>{i.wonum}</code><br /><span className="small">{i.description}</span></td>
                    <td>{i.cost === null ? '—' : `${i.cost} ${i.currency}`}</td>
                    <td>{i.currentGroup ?? '—'} → <strong>{i.proposedGroup ?? '—'}</strong></td>
                    <td><span className={`rvo-verdict r-${i.result === 'conforme' ? 'ok' : i.result === 'exception' ? 'ko' : 'check'}`}>{i.result}</span></td>
                    <td className="small">{i.reason}</td>
                  </tr>
                ))}</tbody>
              </table>
              {reviewWaiting && (
                <div className="rvo-decision wide">
                  <p><strong>Confirmation explicite de ce lot uniquement</strong> — aucune présélection ; les exceptions ne sont pas sélectionnables.</p>
                  <p className="small">{selectedItems.length} OT sélectionné(s) · total {selectedItems.reduce((s, i) => s + (i.cost ?? 0), 0)} DEMO · changements : {selectedItems.map((i) => `${i.wonum} → ${i.proposedGroup}`).join(', ') || 'aucun'}</p>
                  <label className="rvo-check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Je confirme l’affectation des groupes et l’action de workflow pour ces {selectedItems.length} OT (revue v{review.version}). En démonstration, rien n’est envoyé à Maximo.</label>
                  <div className="rvo-row">
                    <button className="rvo-btn primary" disabled={!engine.link.connected} onClick={() => {
                      const r = engine.confirmMaximo({ reviewId: review.id, reviewVersion: review.version, reviewHash: review.hash, wonums: sel, acknowledged: ack, origin: 'local' });
                      if (r.ok) { notify(`Consentement enregistré (${r.consent.hash}) — exécution simulée`); setTab('journal'); }
                      else notify(r.error === 'LINK_DOWN' ? 'Liaison interrompue : confirmation bloquée' : r.error === 'NO_REVIEW' ? 'Revue introuvable' : ERROR_TEXT[r.error as ConsentError]);
                    }}>Confirmer ce lot (simulation)</button>
                    <button className="rvo-btn" onClick={() => job && engine.resume(job.id, { kind: 'discard' })}>Fermer la revue sans décision</button>
                  </div>
                  <button className="rvo-btn ghost small" disabled={sel.length === 0} onClick={() => { engine.simulateConcurrentChange(sel[sel.length - 1]); notify('Scénario : OT modifié dans Maximo après la revue'); }}>Scénario démo : modification concurrente du dernier OT sélectionné</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {tab === 'journal' && (
        <div className="rvo-pane">
          {w.journal.length === 0 ? <p className="rvo-muted">Aucune action.</p> : (
            <table className="rvo-table dense"><thead><tr><th>Heure</th><th>OT</th><th>Initial</th><th>Final</th><th>Décision</th><th>Opérateur</th><th>Règle</th><th>Erreur</th></tr></thead>
              <tbody>{w.journal.map((j, i) => (<tr key={i}><td>{fmtDateTime(j.at)}</td><td>{j.wonum}</td><td>{j.initial}</td><td>{j.final}</td><td>{j.decision}</td><td>{j.operator}</td><td>{j.rule}</td><td className="small">{j.error ?? ''}</td></tr>))}</tbody>
            </table>
          )}
          {w.consents.length > 0 && <p className="rvo-muted small">Consentements : {w.consents.map((c) => `${c.hash} (v${c.reviewVersion}, ${c.wonums.length} OT, ${fmtTime(c.timestamp)})`).join(' · ')}</p>}
        </div>
      )}
    </>
  );
}

export function MaximoControls({ engine }: FeatureProps) {
  const job = engine.activeJob('maximo');
  if (job?.waiting?.stage === 'CONNECT') {
    return (
      <div className="rvo-decision">
        <p><strong>Connexion requise</strong></p>
        <p className="small">En production, l’authentification se fait dans le navigateur visible. Ici, elle est simulée.</p>
        <button className="rvo-btn primary" onClick={() => engine.resume(job.id, { kind: 'login' })}>Se connecter (simulation)</button>
      </div>
    );
  }
  if (job?.waiting?.stage === 'RULES_MISSING') {
    return (
      <div className="rvo-decision">
        <p><strong>Règles incomplètes</strong></p>
        <p className="small">{job.waiting.message}</p>
        <button className="rvo-btn" onClick={() => engine.resume(job.id, { kind: 'retry' })}>Revérifier les règles</button>
      </div>
    );
  }
  if (job?.waiting?.stage === 'REVIEW_READY') return <div className="rvo-decision"><p><strong>Revue prête</strong></p><p className="small">Ouvrez l’onglet « Revue et confirmation ».</p></div>;
  return null;
}
