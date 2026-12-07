import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { STATE_INFO, progressRatio, stateLabel, type WorkerId } from '@shared/rvo/contracts';
import { ROLES, ROLE_ORDER } from '@shared/rvo/roles';
import { fmtDateTime, fmtTime } from '@shared/rvo/time';
import { OfficeScene, type SceneTarget } from './office/OfficeScene';
import { useEngine } from './useEngine';
import { RvoWindow } from './ui/Window';
import { StateBadge } from './ui/bits';
import { DEFAULT_ACTION, WorkerControls, WorkerJournal } from './features/common';
import { KpiControls, KpiData } from './features/KpiWindow';
import { VibrationControls, VibrationData } from './features/VibrationWindow';
import { MaximoControls, MaximoData } from './features/MaximoWindow';
import { ManagerData } from './features/ManagerWindow';
import { AssistantData } from './features/AssistantWindow';
import { ArchivesData, JournalData, ScheduleData, SettingsData } from './features/ObjectWindows';

type ObjKind = 'archives' | 'schedule' | 'journal' | 'settings';
type WinKind = WorkerId | ObjKind;
interface Win { key: string; kind: WinKind; tab?: string; z: number; n: number }
interface Pt { x: number; y: number }

const OBJ_TITLE: Record<ObjKind, string> = { archives: 'Armoire d’archives', schedule: 'Horloge — planification', journal: 'Tableau mural — journal global', settings: 'Paramètres' };

export function RvoApp() {
  const engine = useEngine();
  const snaps = engine.snapshots();
  const [wins, setWins] = useState<Win[]>([]);
  const [selected, setSelected] = useState<WorkerId | null>(null);
  const [tip, setTip] = useState<{ target: SceneTarget; at: Pt } | null>(null);
  const [menu, setMenu] = useState<{ target: SceneTarget; at: Pt } | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: number; text: string }>>([]);
  const [settings, setSettings] = useState(() => ({ reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, zoom: 1 }));
  const zTop = useRef(10);
  const nWin = useRef(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OfficeScene | null>(null);

  const notify = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const open = useCallback((kind: WinKind, tab?: string) => {
    setWins((ws) => {
      const z = ++zTop.current;
      const found = ws.find((w) => w.kind === kind);
      if (found) return ws.map((w) => (w.kind === kind ? { ...w, z, tab: tab ?? w.tab, key: tab && tab !== w.tab ? `${kind}-${z}` : w.key } : w));
      return [...ws, { key: `${kind}-${z}`, kind, tab, z, n: nWin.current++ }];
    });
  }, []);
  const close = (kind: WinKind) => setWins((ws) => ws.filter((w) => w.kind !== kind));
  const focus = (kind: WinKind) => setWins((ws) => ws.map((w) => (w.kind === kind ? { ...w, z: ++zTop.current } : w)));

  // Scène Pixi : instance unique pour toute la vie du composant.
  const cbRef = useRef({ onHover: (_t: SceneTarget | null, _p: Pt) => {}, onSelect: (_t: SceneTarget, _p: Pt) => {}, onContext: (_t: SceneTarget, _p: Pt) => {} });
  cbRef.current = {
    onHover: (t, p) => setTip(t ? { target: t, at: p } : null),
    onSelect: (t, p) => {
      setMenu(null);
      if (t.kind === 'worker' && t.worker) { setSelected(t.worker); open(t.worker); }
      else if (t.kind === 'pc' && t.worker) open(t.worker, PC_TAB[t.worker]);
      else if (t.kind === 'error' && t.worker) { setSelected(t.worker); open(t.worker); }
      else if (t.kind === 'cabinet') open('archives');
      else if (t.kind === 'clock') open('schedule');
      else if (t.kind === 'board') open('journal');
      void p;
    },
    onContext: (t, p) => { setTip(null); setMenu({ target: t, at: p }); }
  };
  useEffect(() => {
    const host = hostRef.current!;
    const scene = new OfficeScene(host, {
      onHover: (t, p) => cbRef.current.onHover(t, p),
      onSelect: (t, p) => cbRef.current.onSelect(t, p),
      onContext: (t, p) => cbRef.current.onContext(t, p)
    });
    sceneRef.current = scene;
    void scene.init();
    return () => { scene.destroy(); sceneRef.current = null; };
  }, []);

  const boardLines = useMemo(() => [...engine.events].reverse().filter((e) => e.stage !== null && e.state !== 'RUNNING').slice(0, 5).map((e) => ({ text: `${fmtTime(e.timestamp).slice(0, 5)} ${ROLES[e.worker_id].code} ${e.message}`, level: e.level })), [engine.version]);
  useEffect(() => {
    sceneRef.current?.update({ snapshots: snaps, selected, reducedMotion: settings.reducedMotion, zoom: settings.zoom, linkDown: !engine.link.connected, boardLines, archives: engine.world.artifacts.length });
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (menu) setMenu(null); else if (tip) setTip(null); else if (wins.length) close(wins.reduce((a, b) => (a.z > b.z ? a : b)).kind); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const tipContent = (t: SceneTarget): ReactNode => {
    if ((t.kind === 'worker' || t.kind === 'pc' || t.kind === 'error') && t.worker) {
      const s = snaps[t.worker];
      const r = ROLES[t.worker];
      const job = engine.lastJob(t.worker);
      if (t.kind === 'pc') return (<><strong>PC — {r.service}</strong><div>{PC_INFO[t.worker]}</div><div>Indicateur : {stateLabel(s.state, s.mode)}{s.progress ? ` · ${s.progress.completed}/${s.progress.total ?? '?'} ${s.progress.unit}` : ''}</div><em>Clic : aperçu des données · clic droit : paramètres</em></>);
      if (t.kind === 'error') return (<><strong>Erreur — {r.title}</strong><div>{job?.result?.message ?? s.message}</div><div>{fmtDateTime(s.lastActivity)}</div><em>Clic : diagnostic · clic droit : copier la référence</em></>);
      const ratio = progressRatio(s.progress);
      return (<><strong>{r.code} {r.title}</strong><div><StateBadge snap={s} linkDown={!engine.link.connected} /></div>{s.stage && <div>Étape : <code>{s.stage}</code>{ratio !== null ? ` — ${Math.round(ratio * 100)} %` : s.progress ? ' — total inconnu' : ''}</div>}<div className="small">{s.message}</div><div className="small">Dernière activité : {fmtDateTime(s.lastActivity)}</div></>);
    }
    if (t.kind === 'cabinet') {
      const a = engine.world.artifacts;
      return (<><strong>Armoire d’archives</strong><div>{a.filter((x) => x.kind === 'rapport').length} rapport(s), {a.filter((x) => x.kind === 'sauvegarde').length} sauvegarde(s)</div></>);
    }
    if (t.kind === 'clock') {
      const next = engine.world.schedules.map((s) => ({ s, at: engine.nextRun(s) })).filter((x) => x.at).sort((a, b) => a.at!.localeCompare(b.at!))[0];
      return (<><strong>Horloge — {fmtTime(engine.clock.now().toISOString()).slice(0, 5)} Africa/Tunis</strong><div>Prochaine exécution : {next ? `${fmtDateTime(next.at)} — ${next.s.label}` : 'aucune'}</div></>);
    }
    if (t.kind === 'board') return (<><strong>Derniers événements</strong>{boardLines.slice(0, 4).map((l, i) => <div key={i} className="small">{l.text}</div>)}</>);
    return null;
  };

  const menuItems = (t: SceneTarget): Array<{ label: string; run(): void; disabled?: boolean }> => {
    if (t.kind === 'worker' && t.worker) {
      const w = t.worker;
      const active = engine.activeJob(w);
      return [
        { label: '▶ Démarrer la simulation', disabled: !!active || !engine.link.connected, run: () => { const r = engine.startJob(DEFAULT_ACTION[w]); notify(r.ok ? `${ROLES[w].title} : simulation lancée` : r.message); } },
        { label: 'Préparer / ouvrir la fenêtre', run: () => open(w) },
        { label: '❚❚ Pause (non supportée)', disabled: true, run: () => {} },
        { label: '⨯ Annuler', disabled: !active, run: () => active && engine.cancel(active.id) },
        { label: 'Historique (journal)', run: () => open('journal') }
      ];
    }
    if (t.kind === 'pc' && t.worker) return [{ label: 'Ouvrir les paramètres du module', run: () => open(t.worker!, SETTINGS_TAB[t.worker!]) }];
    if (t.kind === 'error' && t.worker) return [{ label: 'Copier la référence d’erreur', run: () => { const j = engine.lastJob(t.worker!); void navigator.clipboard?.writeText(`${j?.runId ?? ''} ${j?.id ?? ''}`); notify('Référence copiée'); } }];
    if (t.kind === 'cabinet') return [{ label: 'Ouvrir le dossier autorisé (04_Rapports)', run: () => notify('Démonstration : aucun accès disque. En production, ouverture d’un dossier de la liste autorisée.') }];
    if (t.kind === 'clock') return engine.world.schedules.map((s) => ({ label: `${s.enabled ? 'Désactiver' : 'Enclencher'} ${s.time} ${s.label}`, run: () => engine.setSchedule(s.id, !s.enabled) }));
    if (t.kind === 'board') return [{ label: 'Filtrer les erreurs', run: () => open('journal', 'errors') }];
    return [];
  };

  const renderWin = (w: Win) => {
    const props = { engine, tab: w.tab, notify };
    if (w.kind === 'archives' || w.kind === 'schedule' || w.kind === 'journal' || w.kind === 'settings') {
      return (
        <RvoWindow key={w.key} id={w.key} title={OBJ_TITLE[w.kind]} accent="#253751" z={w.z} index={w.n} onClose={() => close(w.kind)} onFocus={() => focus(w.kind)} width={w.kind === 'settings' ? 640 : 800}>
          {w.kind === 'archives' && <ArchivesData {...props} />}
          {w.kind === 'schedule' && <ScheduleData {...props} />}
          {w.kind === 'journal' && <JournalData {...props} />}
          {w.kind === 'settings' && <SettingsData {...props} settings={settings} setSettings={setSettings} />}
        </RvoWindow>
      );
    }
    const id = w.kind;
    const r = ROLES[id];
    const extra = id === 'kpi' ? <KpiControls {...props} /> : id === 'vibration' ? <VibrationControls {...props} /> : id === 'maximo' ? <MaximoControls {...props} /> : null;
    return (
      <RvoWindow key={w.key} id={w.key} title={`${r.code} ${r.title}`} subtitle={<><StateBadge snap={snaps[id]} linkDown={!engine.link.connected} /> <span className="small">{r.service} · mode simulation</span></>}
        accent={r.capHex} z={w.z} index={w.n} onClose={() => close(id)} onFocus={() => focus(id)} width={id === 'manager' ? 840 : 800}
        controls={<WorkerControls engine={engine} worker={id} notify={notify}>{extra}</WorkerControls>} journal={<WorkerJournal engine={engine} worker={id} />}>
        {id === 'kpi' && <KpiData {...props} />}
        {id === 'vibration' && <VibrationData {...props} />}
        {id === 'maximo' && <MaximoData {...props} />}
        {id === 'manager' && <ManagerData {...props} openWorker={(x, t) => open(x, t)} />}
        {id === 'assistant' && <AssistantData {...props} />}
      </RvoWindow>
    );
  };

  const decisions = engine.jobs.filter((j) => j.waiting && !STATE_INFO[j.state].terminal).length;
  const tipPos = tip ? { left: Math.min(tip.at.x + 16, window.innerWidth - 300), top: Math.min(tip.at.y + 16, window.innerHeight - 140) } : undefined;
  const menuPos = menu ? { left: Math.min(menu.at.x, window.innerWidth - 280), top: Math.min(menu.at.y, window.innerHeight - 220) } : undefined;

  return (
    <div className="rvo-app">
      <header className="rvo-top">
        <div className="rvo-brand"><span className="rvo-logo">RVO</span><div><strong>Reliability Virtual Office</strong><span>Bureau des Méthodes — Fiabilité</span></div></div>
        <div className="rvo-demo-badge" role="status">MODE DÉMONSTRATION · données fictives · aucune écriture réelle</div>
        <div className="rvo-top-right">
          <span className={engine.link.connected ? 'rvo-link ok' : 'rvo-link down'}>{engine.link.connected ? '● Service démo connecté' : `⌁ Liaison interrompue — dernier état ${fmtTime(engine.link.lastEventAt)}`}</span>
          <button className="rvo-btn small" onClick={() => open('manager', 'decisions')}>Décisions en attente : {decisions}</button>
          <button className="rvo-btn small" onClick={() => open('settings')}>Paramètres</button>
        </div>
      </header>
      <main className="rvo-stage">
        <div className="rvo-canvas" ref={hostRef} onPointerDown={(e) => { if (e.button === 0 && !tip) { setMenu(null); } }} />
        {tip && !menu && <div className="rvo-tooltip" style={tipPos} role="tooltip">{tipContent(tip.target)}</div>}
        {menu && (
          <div className="rvo-menu" style={menuPos} role="menu" onKeyDown={(e) => { if (e.key === 'Escape') setMenu(null); }}>
            {menuItems(menu.target).map((m, i) => (
              <button key={i} role="menuitem" autoFocus={i === 0} disabled={m.disabled} onClick={() => { m.run(); setMenu(null); }}>{m.label}</button>
            ))}
          </div>
        )}
        {wins.map(renderWin)}
        <div className="rvo-toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className="rvo-toast">{t.text}</div>)}</div>
      </main>
      <nav className="rvo-dock" aria-label="Postes du bureau (alternative clavier)">
        {ROLE_ORDER.map((id) => {
          const r = ROLES[id];
          const s = snaps[id];
          const ratio = progressRatio(s.progress);
          return (
            <button key={id} className={`rvo-dock-item ${selected === id ? 'sel' : ''}`} style={{ ['--cap' as string]: r.capHex }}
              aria-label={`${r.title} — ${stateLabel(s.state, s.mode)}. Entrée pour ouvrir, Maj+F10 pour le menu.`}
              onClick={() => { setSelected(id); open(id); }}
              onFocus={(e) => { const b = e.currentTarget.getBoundingClientRect(); setTip({ target: { kind: 'worker', worker: id }, at: { x: b.left, y: b.top - 150 } }); }}
              onBlur={() => setTip(null)}
              onKeyDown={(e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); setMenu({ target: { kind: 'worker', worker: id }, at: { x: b.left, y: b.top - 200 } }); } }}>
              <span className="cap" />
              <span className="name">{r.code} {r.title}</span>
              <span className={`st st-${engine.link.connected ? s.state : 'UNKNOWN'}`}>{engine.link.connected ? `${STATE_INFO[s.state].icon} ${stateLabel(s.state, s.mode)}` : '⌁ Liaison'}{ratio !== null && s.state === 'RUNNING' ? ` ${Math.round(ratio * 100)} %` : ''}</span>
            </button>
          );
        })}
        <span className="rvo-dock-sep" />
        <button className="rvo-dock-obj" onClick={() => open('archives')}>🗄 Armoire</button>
        <button className="rvo-dock-obj" onClick={() => open('schedule')}>🕘 Horloge</button>
        <button className="rvo-dock-obj" onClick={() => open('journal')}>📋 Tableau</button>
      </nav>
    </div>
  );
}

const PC_TAB: Record<WorkerId, string> = { kpi: 'preview', vibration: 'measures', maximo: 'file', manager: 'team', assistant: 'inbox' };
const SETTINGS_TAB: Record<WorkerId, string> = { kpi: 'mapping', vibration: 'thresholds', maximo: 'regles', manager: 'settings', assistant: 'report' };
const PC_INFO: Record<WorkerId, string> = {
  kpi: 'Source 01_KPI/Source → destination 01_KPI/Production (fictifs)',
  vibration: 'Source 02_Vibration/Visiteur_1…4 → classeur central (fictif)',
  maximo: 'Maximo (simulé) → revue locale, aucune écriture',
  manager: 'Coordination : courtier de commandes typées',
  assistant: 'Emails, agenda et échéances (jeu fictif, lecture seule)'
};
