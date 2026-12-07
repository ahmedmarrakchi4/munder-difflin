import { useMemo, useState } from 'react';
import { KPI_MAPPING, KPI_REFERENTIAL } from '@shared/rvo/fixtures';
import type { KpiVerdict } from '@shared/rvo/kpi';
import { fmtDateTime } from '@shared/rvo/time';
import { Tabs } from '../ui/Window';
import { Fictif } from '../ui/bits';
import type { FeatureProps } from './common';

type Tab = 'sources' | 'mapping' | 'preview' | 'run' | 'history';

export function KpiData({ engine, tab: initial }: FeatureProps) {
  const [tab, setTab] = useState<Tab>((initial as Tab) ?? 'preview');
  const [filter, setFilter] = useState<KpiVerdict | 'tous'>('tous');
  const w = engine.world.kpi;
  const p = w.preview;
  const rows = useMemo(() => (p ? p.rows.filter((r) => filter === 'tous' || r.verdict === filter) : []), [p, filter]);
  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['sources', 'Sources'], ['mapping', 'Mapping'], ['preview', 'Prévisualisation'], ['run', 'Exécution'], ['history', 'Historique']]} />
      {tab === 'sources' && (
        <div className="rvo-pane">
          <table className="rvo-table"><tbody>
            <tr><th>Source</th><td>01_KPI/Source/Arrets_DEMO.xlsx <Fictif /> — feuille « Arrêts », en-tête ligne 1</td></tr>
            <tr><th>Période</th><td>Veille (contrôle de date avant lecture ; jamais « le dernier fichier » par défaut)</td></tr>
            <tr><th>Destination</th><td>01_KPI/Production/KPI_Maintenance_DEMO.xlsm <Fictif /> — modèle préservé (formules, macros)</td></tr>
            <tr><th>Synchronisation</th><td>OneDrive : simulé « à jour » — aucun accès disque en démonstration</td></tr>
            <tr><th>Lignes source</th><td>{w.source.length}</td></tr>
            <tr><th>Lignes destination</th><td>{w.destination.length}</td></tr>
          </tbody></table>
          <p className="rvo-note">En production, les chemins sont choisis par l’assistant de configuration et vérifiés dans les racines autorisées.</p>
        </div>
      )}
      {tab === 'mapping' && (
        <div className="rvo-pane">
          <p className="rvo-note">Profil de mapping <strong>v0-demo</strong> <Fictif /> — le mapping réel feuille/colonne reste à établir à partir du classeur source (aucune colonne inventée).</p>
          <table className="rvo-table">
            <thead><tr><th>Source</th><th>Destination</th><th>Transformation</th><th>Obligatoire</th><th>Clé</th></tr></thead>
            <tbody>{KPI_MAPPING.map((m) => (<tr key={m.target}><td>{m.source}</td><td>{m.target}</td><td>{m.transform}</td><td>{m.required ? 'oui' : 'non'}</td><td>{m.key ? 'oui' : ''}</td></tr>))}</tbody>
          </table>
          <p className="rvo-muted small">Classifications du référentiel : {KPI_REFERENTIAL.classifications.join(', ')} · Clé métier : OT + début (un OT peut avoir plusieurs événements).</p>
        </div>
      )}
      {tab === 'preview' && (
        <div className="rvo-pane">
          {!p && <p className="rvo-muted">Aucun aperçu. Démarrez la simulation : l’agent lit, normalise et compare sans rien écrire.</p>}
          {p && (
            <>
              <div className="rvo-chips">
                {(['tous', 'nouveau', 'corrigé', 'identique', 'rejeté'] as const).map((f) => (
                  <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                    {f} {f === 'tous' ? p.totals.lues : p.rows.filter((r) => r.verdict === f).length}
                  </button>
                ))}
              </div>
              <table className="rvo-table dense">
                <thead><tr><th>L.</th><th>OT</th><th>Début (brut)</th><th>Équipement brut → normalisé</th><th>Classif.</th><th>Durée</th><th>Verdict</th><th>Raison</th></tr></thead>
                <tbody>{rows.map((r, i) => (
                  <tr key={i} className={`v-${r.verdict}`}>
                    <td>{r.source.line}</td><td><code>{r.source.ot}</code></td><td>{fmtDateTime(r.source.start)}</td>
                    <td>{r.source.equipment} → <strong>{r.normalized?.equipment ?? '—'}</strong></td>
                    <td>{r.source.classification}</td><td>{r.normalized ? `${r.normalized.durationMin} min` : '—'}</td>
                    <td><span className={`rvo-verdict v-${r.verdict}`}>{r.verdict}</span></td><td>{r.reasons.join(' ; ')}</td>
                  </tr>
                ))}</tbody>
              </table>
              <p className="rvo-muted small">Lot {p.batchId} · empreinte {p.hash} · totaux de contrôle : {p.totals.nouvelles} + {p.totals.corrigees} + {p.totals.identiques} + {p.totals.rejetees} = {p.totals.lues}</p>
            </>
          )}
        </div>
      )}
      {tab === 'run' && (
        <div className="rvo-pane">
          <ol className="rvo-steps">
            {['Vérifier disponibilité et période', 'Empreinte et enregistrement du lot', 'Lecture des feuilles configurées', 'Normalisation et contrôles', 'Comparaison avec la destination', 'Validation humaine de l’aperçu', 'Sauvegarde horodatée', 'Écriture sur copie (xlwings en production)', 'Recalcul et vérification', 'Publication après contrôle de conflit', 'Bilan'].map((s) => <li key={s}>{s}</li>)}
          </ol>
          <label className="rvo-check"><input type="checkbox" checked={w.lockedScenario} onChange={(e) => engine.setKpiLocked(e.target.checked)} /> Scénario de démonstration : classeur destination verrouillé</label>
        </div>
      )}
      {tab === 'history' && (
        <div className="rvo-pane">
          {w.batches.length === 0 ? <p className="rvo-muted">Aucun lot.</p> : (
            <table className="rvo-table"><thead><tr><th>Lot</th><th>Date</th><th>État</th><th>+</th><th>Corr.</th><th>Rejets</th><th>Sauvegarde</th></tr></thead>
              <tbody>{w.batches.map((b) => (<tr key={b.batchId}><td>{b.batchId}</td><td>{fmtDateTime(b.at)}</td><td>{b.state}</td><td>{b.totals.nouvelles}</td><td>{b.totals.corrigees}</td><td>{b.totals.rejetees}</td><td>{b.backup ?? '—'}</td></tr>))}</tbody>
            </table>
          )}
          <p className="rvo-note">Restauration guidée : disponible depuis l’armoire d’archives, avec comparaison de version et confirmation.</p>
        </div>
      )}
    </>
  );
}

export function KpiControls({ engine, notify }: FeatureProps) {
  const p = engine.world.kpi.preview;
  const job = p ? engine.job(p.jobId) : undefined;
  const waiting = job?.waiting?.stage === 'PREVIEW_READY';
  const [ack, setAck] = useState(false);
  if (!waiting || !p) return null;
  return (
    <div className="rvo-decision">
      <p><strong>Décision requise</strong> — lot {p.batchId}</p>
      <p className="small">{p.totals.nouvelles} ajout(s), {p.totals.corrigees} correction(s). Les {p.totals.rejetees} rejets restent isolés.</p>
      <label className="rvo-check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> J’ai relu l’aperçu de ce lot</label>
      <button className="rvo-btn primary" disabled={!ack || !engine.link.connected} onClick={() => { const r = engine.commitKpi(p.batchId); notify(r.message); }}>Confirmer la publication (simulation)</button>
      <button className="rvo-btn" onClick={() => job && engine.resume(job.id, { kind: 'discard' })}>Abandonner l’aperçu</button>
    </div>
  );
}
