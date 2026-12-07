import type { ReactNode } from 'react';
import type { WorkerId } from '@shared/rvo/contracts';
import { STATE_INFO } from '@shared/rvo/contracts';
import { ACTIONS, type ActionId } from '@shared/rvo/commands';
import { ROLES } from '@shared/rvo/roles';
import type { DemoEngine } from '@shared/rvo/engine';
import { JobJournal, Progress, StateBadge, Summary } from '../ui/bits';

export interface FeatureProps { engine: DemoEngine; tab?: string; notify(msg: string): void }

export const DEFAULT_ACTION: Record<WorkerId, ActionId> = {
  kpi: 'kpi.preview', vibration: 'vibration.prepare', maximo: 'maximo.review', assistant: 'admin.sync', manager: 'manager.daily_brief'
};

/** Panneau de contrôle commun : lancement simulation, annulation, acquittement. */
export function WorkerControls({ engine, worker, notify, children }: { engine: DemoEngine; worker: WorkerId; notify(m: string): void; children?: ReactNode }) {
  const snap = engine.snapshots()[worker];
  const active = engine.activeJob(worker);
  const last = engine.lastJob(worker);
  const linkDown = !engine.link.connected;
  const action = DEFAULT_ACTION[worker];
  return (
    <div className="rvo-controls">
      <StateBadge snap={snap} linkDown={linkDown} />
      <p className="rvo-msg">{snap.message}</p>
      <Progress snap={snap} />
      <button className="rvo-btn primary" disabled={!!active || linkDown} onClick={() => {
        const r = engine.startJob(action);
        notify(r.ok ? `${ROLES[worker].title} : ${ACTIONS[action].label} (simulation)` : r.message);
      }}>▶ Démarrer la simulation</button>
      {children}
      <button className="rvo-btn" disabled={!active || active.cancelRequested} onClick={() => active && engine.cancel(active.id)}>⨯ Annuler (coopératif)</button>
      <button className="rvo-btn" disabled title="Pause non proposée : aucune étape de la démonstration ne peut être suspendue sans risque">❚❚ Pause (non supportée)</button>
      {last && STATE_INFO[last.state].terminal && snap.state !== 'IDLE' && (
        <button className="rvo-btn ghost" onClick={() => engine.acknowledge(worker)}>Acquitter → Disponible</button>
      )}
      {last?.result && <Summary data={last.result.summary} />}
    </div>
  );
}

export function WorkerJournal({ engine, worker }: { engine: DemoEngine; worker: WorkerId }) {
  return <JobJournal job={engine.lastJob(worker)} />;
}
