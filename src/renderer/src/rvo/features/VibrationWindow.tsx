import { useMemo, useState } from 'react';
import { VIB_EQUIPMENT } from '@shared/rvo/fixtures';
import { PARAM_LABEL, VIB_PARAMETERS, checkSheets, trendStats, type VibParameter } from '@shared/rvo/vibration';
import { fmtDate, fmtDateTime } from '@shared/rvo/time';
import { Tabs } from '../ui/Window';
import { Fictif } from '../ui/bits';
import type { FeatureProps } from './common';

type Tab = 'reception' | 'measures' | 'equipment' | 'aliases' | 'thresholds';

function Sparkline({ values }: { values: Array<number | null> }) {
  const v = values.map((x) => (x === null ? null : x));
  const nums = v.filter((x): x is number => x !== null);
  if (nums.length < 2) return <p className="rvo-muted small">Historique insuffisant pour une tendance.</p>;
  const max = Math.max(...nums) * 1.1, min = Math.min(0, ...nums);
  const W = 360, H = 90;
  const pts = v.map((x, i) => (x === null ? null : [10 + (i / (v.length - 1)) * (W - 20), H - 10 - ((x - min) / (max - min || 1)) * (H - 20)] as const));
  const d = pts.filter(Boolean).map((p, i) => `${i ? 'L' : 'M'}${p![0].toFixed(1)},${p![1].toFixed(1)}`).join(' ');
  return (
    <svg className="rvo-spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Courbe de tendance">
      <line x1="10" y1={H - 10} x2={W - 10} y2={H - 10} stroke="#b9aa8b" />
      <path d={d} fill="none" stroke="#253751" strokeWidth="2" />
      {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r="3" fill={i === pts.length - 1 ? '#E4AD22' : '#253751'} />)}
    </svg>
  );
}

export function VibrationData({ engine, tab: initial }: FeatureProps) {
  const [tab, setTab] = useState<Tab>((initial as Tab) ?? 'reception');
  const w = engine.world.vibration;
  const imp = w.lastImport;
  const [sector, setSector] = useState('');
  const [equip, setEquip] = useState('');
  const [point, setPoint] = useState('');
  const [param, setParam] = useState<VibParameter | ''>('');
  const [focus, setFocus] = useState<{ equipment: string; point: string; parameter: VibParameter } | null>(null);
  const checks = checkSheets(w.expected, w.sheets);
  const rows = useMemo(() => (imp?.measurements ?? []).filter((m) => (!sector || m.sector === sector) && (!equip || m.equipment === equip) && (!point || m.point === point) && (!param || m.parameter === param)), [imp, sector, equip, point, param]);
  const sectors = [...new Set(VIB_EQUIPMENT.map((e) => e.sector))];
  const equips = VIB_EQUIPMENT.filter((e) => !sector || e.sector === sector);
  const points = equip ? VIB_EQUIPMENT.find((e) => e.code === equip)?.points ?? [] : [];
  const label = (code: string) => VIB_EQUIPMENT.find((e) => e.code === code)?.label ?? code;
  const series = focus ? [...w.history, ...(imp?.measurements ?? [])].filter((m) => m.equipment === focus.equipment && m.point === focus.point && m.parameter === focus.parameter).sort((a, b) => a.measuredAt.localeCompare(b.measuredAt)) : [];
  const stats = trendStats(series.map((m) => m.value));
  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['reception', 'Réception 4 fiches'], ['measures', 'Mesures'], ['equipment', 'Fiche équipement'], ['aliases', 'Alias machines'], ['thresholds', 'Seuils']]} />
      {tab === 'reception' && (
        <div className="rvo-pane">
          <div className="rvo-slots">
            {checks.map((c) => {
              const s = w.sheets.find((x) => x.visitor === c.visitor);
              return (
                <div key={c.visitor} className={`rvo-slot ${c.valid ? 'ok' : 'missing'}`}>
                  <strong>Visiteur {c.visitor}</strong>
                  <span>{c.fileName ?? '— aucun fichier —'}</span>
                  <span>{s ? `${fmtDateTime(s.measuredAt)} · ${s.device}` : ''}</span>
                  <span>{c.valid ? `${c.rows} lignes · ` : ''}{c.reason}</span>
                </div>
              );
            })}
          </div>
          <button className="rvo-btn" disabled={w.dropQueue.length === 0} onClick={() => engine.dropVibrationSheet()}>Simuler le dépôt de la fiche manquante</button>
          <p className="rvo-note">Import incomplet interdit par défaut ; un import partiel exige une décision explicite et reste signalé.</p>
        </div>
      )}
      {tab === 'measures' && (
        <div className="rvo-pane">
          <div className="rvo-filters">
            <label>Secteur <select value={sector} onChange={(e) => { setSector(e.target.value); setEquip(''); setPoint(''); }}><option value="">Tous</option>{sectors.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label>Équipement <select value={equip} onChange={(e) => { setEquip(e.target.value); setPoint(''); }}><option value="">Tous</option>{equips.map((e) => <option key={e.code} value={e.code}>{e.label}</option>)}</select></label>
            <label>Point <select value={point} disabled={!equip} onChange={(e) => setPoint(e.target.value)}><option value="">Tous</option>{points.map((p) => <option key={p}>{p}</option>)}</select></label>
            <label>Paramètre <select value={param} onChange={(e) => setParam(e.target.value as VibParameter | '')}><option value="">Tous</option>{VIB_PARAMETERS.map((p) => <option key={p} value={p}>{PARAM_LABEL[p].label}</option>)}</select></label>
          </div>
          {!imp ? <p className="rvo-muted">Aucun import. Démarrez la simulation.</p> : (
            <table className="rvo-table dense">
              <thead><tr><th>Équipement</th><th>Point</th><th>Paramètre</th><th>Valeur</th><th>Statut</th><th>Date réelle</th><th>Provenance</th></tr></thead>
              <tbody>{rows.slice(0, 120).map((m) => (
                <tr key={m.id} className={`s-${m.status.replace(' ', '-')}`} onClick={() => { setFocus({ equipment: m.equipment, point: m.point, parameter: m.parameter }); setTab('equipment'); }} style={{ cursor: 'pointer' }}>
                  <td>{label(m.equipment)}</td><td>{m.point}</td><td>{PARAM_LABEL[m.parameter].label}</td>
                  <td>{m.value === null ? <em>manquante</em> : `${m.value} ${m.unit}`}</td>
                  <td><span className={`rvo-vib s-${m.status.replace(' ', '-')}`}>{m.status}</span></td>
                  <td>{fmtDateTime(m.measuredAt)}</td><td className="small">{m.provenance}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {imp && <p className="rvo-muted small">{rows.length} mesure(s) · {imp.anomalies.length} anomalie(s) · {imp.duplicates} doublon(s) ignoré(s). Cliquez une ligne pour la tendance.</p>}
        </div>
      )}
      {tab === 'equipment' && (
        <div className="rvo-pane">
          {!focus ? <p className="rvo-muted">Sélectionnez une mesure dans l’onglet Mesures.</p> : (
            <>
              <h3>{label(focus.equipment)} — {focus.point} — {PARAM_LABEL[focus.parameter].label}</h3>
              <Sparkline values={series.map((m) => m.value)} />
              <table className="rvo-table"><tbody>
                <tr><th>Dernier relevé</th><td>{stats.last ?? '—'} {PARAM_LABEL[focus.parameter].unit}</td><th>Mesures comparables</th><td>{stats.count}</td></tr>
                <tr><th>Min / Max</th><td>{stats.min ?? '—'} / {stats.max ?? '—'}</td><th>Moyenne</th><td>{stats.mean ?? '—'}</td></tr>
                <tr><th>Évolution</th><td colSpan={3}>{stats.changePct === null ? 'non calculée (référence nulle ou historique insuffisant)' : `${stats.changePct > 0 ? '+' : ''}${stats.changePct} % depuis le ${fmtDate(series[0]?.measuredAt)}`}</td></tr>
              </tbody></table>
              <p className="rvo-note">Aucune conclusion de défaut mécanique à partir d’une valeur globale seule ; aucune décision d’arrêt automatique.</p>
            </>
          )}
        </div>
      )}
      {tab === 'aliases' && (
        <div className="rvo-pane">
          {!imp || imp.pending.length === 0 ? <p className="rvo-muted">Aucun équipement en attente.</p> : (
            <table className="rvo-table"><thead><tr><th>Nom saisi</th><th>Visiteur</th><th>Provenance</th><th>Rapprochement (validation humaine)</th></tr></thead>
              <tbody>{imp.pending.map((p) => (
                <tr key={p.raw + p.visitor}><td>{p.raw}</td><td>{p.visitor}</td><td className="small">{p.provenance}</td>
                  <td>{w.aliases[p.raw.toUpperCase()] ? `Validé → ${w.aliases[p.raw.toUpperCase()]}` : (
                    <select defaultValue="" onChange={(e) => e.target.value && engine.validateAlias(p.raw, e.target.value)} aria-label={`Rapprocher ${p.raw}`}>
                      <option value="">Choisir… (jamais automatique)</option>{VIB_EQUIPMENT.map((e) => <option key={e.code} value={e.code}>{e.label}</option>)}
                    </select>)}</td></tr>
              ))}</tbody></table>
          )}
          <p className="rvo-note">Les noms inconnus ne sont jamais affectés par simple ressemblance.</p>
        </div>
      )}
      {tab === 'thresholds' && (
        <div className="rvo-pane">
          <p className="rvo-note">Profil de seuils <Fictif /> version demo-1. Sans seuil : statut « non évalué ». Les seuils gE sont distincts des zones de vitesse ISO 20816.</p>
          <table className="rvo-table"><thead><tr><th>Équipement</th><th>Paramètre</th><th>Alerte</th><th>Alarme</th><th>Source</th></tr></thead>
            <tbody>{Object.entries(w.thresholds).map(([k, t]) => { const [eq, pr] = k.split('|'); return (<tr key={k}><td>{label(eq)}</td><td>{PARAM_LABEL[pr as VibParameter]?.label ?? pr}</td><td>{t.alert}</td><td>{t.alarm}</td><td className="small">{t.source}</td></tr>); })}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function VibrationControls({ engine }: FeatureProps) {
  const job = engine.activeJob('vibration');
  if (job?.waiting?.stage !== 'SHEETS_MISSING') return null;
  return (
    <div className="rvo-decision">
      <p><strong>Fiche manquante</strong></p>
      <p className="small">{job.waiting.message}</p>
      <button className="rvo-btn" onClick={() => engine.resume(job.id, { kind: 'retry' })}>Revérifier les dossiers</button>
      <button className="rvo-btn warn" onClick={() => engine.resume(job.id, { kind: 'allow_partial' })}>Autoriser l’import partiel pour ce lot</button>
    </div>
  );
}
