import { Fragment, useState } from 'react';
import type { WorkerId } from '@shared/rvo/contracts';
import { ROLES } from '@shared/rvo/roles';
import { ACTIONS } from '@shared/rvo/commands';
import { fmtDateTime, fmtTime } from '@shared/rvo/time';
import type { FeatureProps } from './common';

export function ArchivesData({ engine }: FeatureProps) {
  const [mod, setMod] = useState<WorkerId | 'tous'>('tous');
  const [kind, setKind] = useState<'tous' | 'rapport' | 'sauvegarde'>('tous');
  const [open, setOpen] = useState<string | null>(null);
  const list = engine.world.artifacts.filter((a) => (mod === 'tous' || a.module === mod) && (kind === 'tous' || a.kind === kind));
  return (
    <div className="rvo-pane">
      <div className="rvo-filters">
        <label>Module <select value={mod} onChange={(e) => setMod(e.target.value as WorkerId | 'tous')}><option value="tous">Tous</option>{(['kpi', 'vibration', 'maximo', 'assistant', 'manager'] as WorkerId[]).map((m) => <option key={m} value={m}>{ROLES[m].service}</option>)}</select></label>
        <label>Type <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="tous">Tous</option><option value="rapport">Rapports</option><option value="sauvegarde">Sauvegardes</option></select></label>
      </div>
      {list.length === 0 ? <p className="rvo-muted">Aucune archive. Les rapports et sauvegardes simulés apparaissent après chaque lot.</p> : (
        <table className="rvo-table dense"><thead><tr><th>Date</th><th>Module</th><th>Type</th><th>Titre</th><th>Dossier</th><th>Lot</th><th /></tr></thead>
          <tbody>{list.map((a) => (
            <Fragment key={a.id}>
              <tr><td>{fmtDateTime(a.createdAt)}</td><td>{ROLES[a.module].service}</td><td>{a.kind}</td><td>{a.title}</td><td>{a.folder}</td><td><code>{a.jobId}</code></td>
                <td><button className="rvo-btn small" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Masquer' : 'Voir'}</button></td></tr>
              {open === a.id && <tr><td colSpan={7}><ul className="small">{a.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>{a.kind === 'sauvegarde' && <button className="rvo-btn small" disabled title="La restauration exige une comparaison de version et une confirmation ; elle sera branchée sur le service métier">Restaurer… (comparaison requise)</button>}</td></tr>}
            </Fragment>
          ))}</tbody></table>
      )}
      <p className="rvo-note">Dossiers autorisés : 04_Rapports, 05_Sauvegardes, 06_Administration, 07_Manager. En démonstration, les archives existent uniquement en mémoire.</p>
    </div>
  );
}

export function ScheduleData({ engine, notify }: FeatureProps) {
  const now = engine.clock.now();
  return (
    <div className="rvo-pane">
      <p>Heure locale : <strong>{fmtTime(now.toISOString())}</strong> (Africa/Tunis)</p>
      <table className="rvo-table"><thead><tr><th>Heure</th><th>Règle</th><th>Jours</th><th>Action</th><th>Prochaine exécution</th><th>Active</th><th /></tr></thead>
        <tbody>{[...engine.world.schedules].sort((a, b) => a.time.localeCompare(b.time)).map((s) => (
          <tr key={s.id}>
            <td>{s.time}</td><td>{s.label}</td><td className="small">{s.days.map((d) => ['', 'L', 'Ma', 'Me', 'J', 'V', 'S', 'D'][d]).join(' ')}</td>
            <td className="small"><code>{s.action}</code><br />{ACTIONS[s.action].label}</td>
            <td>{fmtDateTime(engine.nextRun(s))}</td>
            <td><input type="checkbox" aria-label={`Activer ${s.label}`} checked={s.enabled} onChange={(e) => engine.setSchedule(s.id, e.target.checked)} /></td>
            <td><button className="rvo-btn small" onClick={() => notify(engine.runSchedule(s.id).message)}>Exécuter maintenant</button></td>
          </tr>
        ))}</tbody></table>
      <p className="rvo-note">Planificateur de démonstration : déclenchement manuel uniquement. Clé unique module/date contre le double déclenchement ; aucune approbation Maximo planifiée. Le PC doit rester allumé pour le mode automatique.</p>
    </div>
  );
}

export function JournalData({ engine, tab }: FeatureProps) {
  const [errorsOnly, setErrorsOnly] = useState(tab === 'errors');
  const ev = [...engine.events].reverse().filter((e) => !errorsOnly || e.level !== 'info').slice(0, 200);
  return (
    <div className="rvo-pane">
      <div className="rvo-row">
        <label className="rvo-check"><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} /> Erreurs et avertissements seulement</label>
        <span className="small">Liaison : {engine.link.connected ? 'active' : 'interrompue'} · dernier événement #{engine.link.lastEventId} à {fmtTime(engine.link.lastEventAt)}</span>
      </div>
      <table className="rvo-table dense"><thead><tr><th>#</th><th>Heure</th><th>Poste</th><th>État</th><th>Étape</th><th>Message</th></tr></thead>
        <tbody>{ev.map((e) => (
          <tr key={e.event_id} className={`lvl-${e.level}`}><td>{e.event_id}</td><td>{fmtTime(e.timestamp)}</td><td>{ROLES[e.worker_id].title}</td><td>{e.state}</td><td><code>{e.stage ?? ''}</code></td><td>{e.message}</td></tr>
        ))}</tbody></table>
      <p className="rvo-note">État des liaisons : OneDrive, Excel, Maximo et Graph non raccordés (démonstration). Événements schéma v{1}, ID monotone, mode simulation.</p>
    </div>
  );
}

export function SettingsData({ engine, settings, setSettings }: FeatureProps & { settings: { reducedMotion: boolean; zoom: number }; setSettings(s: { reducedMotion: boolean; zoom: number }): void }) {
  return (
    <div className="rvo-pane">
      <table className="rvo-table"><tbody>
        <tr><th>Mode</th><td><strong>Simulation</strong> — base, chemins et adaptateurs de démonstration. <button className="rvo-btn small" disabled title="Production non raccordée : nécessite validation métier et IT">Passer en production</button></td></tr>
        <tr><th>Chemins autorisés</th><td className="small">01_KPI · 02_Vibration/Visiteur_1…4 · 03_Maximo/Exports · 04_Rapports · 05_Sauvegardes · 06_Administration · 07_Manager — à configurer par assistant (aucun chemin réel en dur)</td></tr>
        <tr><th>Animations</th><td><label className="rvo-check"><input type="checkbox" checked={settings.reducedMotion} onChange={(e) => setSettings({ ...settings, reducedMotion: e.target.checked })} /> Mouvement réduit</label></td></tr>
        <tr><th>Zoom de confort</th><td><input type="range" min={0.8} max={1.4} step={0.05} value={settings.zoom} onChange={(e) => setSettings({ ...settings, zoom: Number(e.target.value) })} aria-label="Zoom" /> {Math.round(settings.zoom * 100)} %</td></tr>
        <tr><th>Diagnostic liaison</th><td>
          <button className="rvo-btn small" onClick={() => engine.setLink(!engine.link.connected)}>{engine.link.connected ? 'Simuler une coupure de liaison' : 'Rétablir et resynchroniser'}</button>
          <span className="small"> Coupée : états figés « Liaison interrompue », commandes critiques bloquées.</span>
        </td></tr>
        <tr><th>Télémétrie / tunnels / Slack</th><td>Désactivés pour RVO</td></tr>
      </tbody></table>
    </div>
  );
}
