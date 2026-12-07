import { STATE_INFO, progressRatio, stateLabel, type WorkerSnapshot } from '@shared/rvo/contracts';
import type { Job } from '@shared/rvo/engine';
import { fmtTime } from '@shared/rvo/time';

export function StateBadge({ snap, linkDown }: { snap: WorkerSnapshot; linkDown?: boolean }) {
  if (linkDown) return <span className="rvo-state st-UNKNOWN">⌁ Liaison interrompue</span>;
  const info = STATE_INFO[snap.state];
  return <span className={`rvo-state st-${snap.state}`}><span aria-hidden="true">{info.icon}</span> {stateLabel(snap.state, snap.mode)}</span>;
}

export function Progress({ snap }: { snap: WorkerSnapshot }) {
  if (!snap.progress) return null;
  const r = progressRatio(snap.progress);
  return (
    <div className="rvo-progress" role="progressbar" aria-valuemin={0} aria-valuemax={snap.progress.total ?? undefined} aria-valuenow={r === null ? undefined : snap.progress.completed} aria-label={snap.stage ?? 'progression'}>
      <div className={r === null ? 'bar indeterminate' : 'bar'} style={r === null ? undefined : { width: `${r * 100}%` }} />
      <span>{r === null ? `${snap.progress.completed} ${snap.progress.unit} (total inconnu)` : `${snap.progress.completed}/${snap.progress.total} ${snap.progress.unit}`}</span>
    </div>
  );
}

export function JobJournal({ job }: { job: Job | null }) {
  if (!job) return <p className="rvo-muted">Aucune exécution pour ce poste.</p>;
  return (
    <>
      <p className="rvo-muted small">{job.id} · {job.runId} · origine {job.origin}</p>
      <ol className="rvo-log">
        {[...job.log].reverse().slice(0, 40).map((l, i) => (
          <li key={i} className={`lvl-${l.level}`}><time>{fmtTime(l.at)}</time> <code>{l.stage}</code> {l.message}</li>
        ))}
      </ol>
    </>
  );
}

export function Summary({ data }: { data: Record<string, string | number> | undefined }) {
  if (!data) return null;
  return (
    <dl className="rvo-summary">
      {Object.entries(data).map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}
    </dl>
  );
}

export function Fictif() {
  return <span className="rvo-fictif" title="Données de démonstration, sans lien avec l'usine">FICTIF</span>;
}
