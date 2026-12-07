import { useEffect, useRef, useState } from 'react';
import { STATE_INFO, stateLabel, type WorkerId } from '@shared/rvo/contracts';
import { SUGGESTIONS, type ActionId } from '@shared/rvo/commands';
import { ROLES } from '@shared/rvo/roles';
import { fmtDateTime, fmtTime } from '@shared/rvo/time';
import { Tabs } from '../ui/Window';
import type { FeatureProps } from './common';

type Tab = 'chat' | 'team' | 'decisions' | 'briefs' | 'telegram' | 'settings';

export interface ManagerProps extends FeatureProps { openWorker(id: WorkerId, tab?: string): void }

function PlanCard({ engine, entryId, notify }: { engine: FeatureProps['engine']; entryId: number; notify(m: string): void }) {
  const entry = engine.world.manager.chat.find((c) => c.id === entryId)!;
  const [on, setOn] = useState<ActionId[]>(() => entry.plan!.map((s) => s.action));
  return (
    <div className="rvo-plan">
      {entry.plan!.map((s) => (
        <label key={s.action} className="rvo-check">
          <input type="checkbox" disabled={entry.planLaunched} checked={on.includes(s.action)} onChange={(e) => setOn(e.target.checked ? [...on, s.action] : on.filter((a) => a !== s.action))} />
          <span className="rvo-dot" style={{ background: ROLES[s.worker].capHex }} /> {ROLES[s.worker].title} — {s.label} <code>{s.action}</code>
        </label>
      ))}
      <button className="rvo-btn primary small" disabled={entry.planLaunched || on.length === 0} onClick={() => { const r = engine.launchPlan(entry.id, on); if (!r.ok) notify(r.message); }}>
        {entry.planLaunched ? 'Plan lancé' : 'Lancer le plan (simulation)'}
      </button>
    </div>
  );
}

export function ManagerData({ engine, tab: initial, notify, openWorker }: ManagerProps) {
  const [tab, setTab] = useState<Tab>((initial as Tab) ?? 'chat');
  const [text, setText] = useState('');
  const [tg, setTg] = useState('/status');
  const [code, setCode] = useState<string | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const w = engine.world.manager;
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }); }, [w.chat.length, tab]);
  const send = (t: string) => { if (!t.trim()) return; engine.askManager(t); setText(''); };
  const snaps = engine.snapshots();
  const decisions = engine.jobs.filter((j) => j.waiting && !STATE_INFO[j.state].terminal);
  const t = engine.telegram;
  return (
    <>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['chat', 'Conversation'], ['team', 'Collaborateurs'], ['decisions', `Décisions (${decisions.length})`], ['briefs', 'Synthèses'], ['telegram', 'Telegram (simulé)'], ['settings', 'Paramètres']]} />
      {tab === 'chat' && (
        <div className="rvo-pane rvo-chat-pane">
          <div className="rvo-chat" aria-live="polite">
            {w.chat.map((c) => (
              <div key={c.id} className={`rvo-bubble from-${c.from} k-${c.kind}`}>
                <div className="meta">{c.from === 'ahmed' ? 'Ahmed' : c.from === 'telegram' ? 'Ahmed via Telegram' : 'Reliability Manager'} · {fmtTime(c.at)} · {c.kind}</div>
                <div className="txt">{c.text}</div>
                {c.plan && <PlanCard engine={engine} entryId={c.id} notify={notify} />}
              </div>
            ))}
            <div ref={chatEnd} />
          </div>
          <div className="rvo-suggest">{SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
          <form className="rvo-chat-input" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Demande au manager (mode sans IA : mots-clés reconnus)" aria-label="Message au manager" />
            <button className="rvo-btn primary" type="submit">Envoyer</button>
          </form>
        </div>
      )}
      {tab === 'team' && (
        <div className="rvo-pane">
          <table className="rvo-table">
            <thead><tr><th>Collaborateur</th><th>Tâche</th><th>Priorité</th><th>État</th><th>Blocage</th><th>Prochaine exécution</th><th>Résultat vérifié</th></tr></thead>
            <tbody>{(['kpi', 'vibration', 'maximo', 'assistant'] as WorkerId[]).map((id) => {
              const j = engine.lastJob(id);
              const sched = engine.world.schedules.filter((s) => ACTION_WORKER[s.action] === id).map((s) => engine.nextRun(s)).filter(Boolean).sort()[0];
              return (
                <tr key={id} onClick={() => openWorker(id)} style={{ cursor: 'pointer' }}>
                  <td><span className="rvo-dot" style={{ background: ROLES[id].capHex }} /> {ROLES[id].title}</td>
                  <td>{j?.label ?? '—'}</td><td>{j?.priority ?? '—'}</td><td>{stateLabel(snaps[id].state, snaps[id].mode)}</td>
                  <td className="small">{j?.waiting?.message ?? (j?.result?.state === 'FAILED' ? j.result.message : '—')}</td>
                  <td>{sched ? fmtDateTime(sched) : '—'}</td>
                  <td className="small">{j?.result ? `${j.result.message}` : 'non disponible'}</td>
                </tr>
              );
            })}</tbody>
          </table>
          <p className="rvo-note">Le manager coordonne via le courtier de commandes : il ne possède aucun accès direct à Excel, Maximo ou la messagerie, et ne peut pas embaucher d’agent.</p>
        </div>
      )}
      {tab === 'decisions' && (
        <div className="rvo-pane">
          {decisions.length === 0 ? <p className="rvo-muted">Aucune décision en attente.</p> : (
            <ul className="rvo-list">{decisions.map((j) => (
              <li key={j.id}><span className="rvo-dot" style={{ background: ROLES[j.worker].capHex }} /> <strong>{ROLES[j.worker].title}</strong> — {j.waiting!.message} <button className="rvo-btn small" onClick={() => openWorker(j.worker, j.worker === 'maximo' ? 'revue' : undefined)}>Ouvrir la revue locale</button></li>
            ))}</ul>
          )}
          {engine.world.admin.drafts.filter((d) => d.state === 'brouillon').map((d) => (
            <p key={d.id} className="small">Brouillon à valider : « {d.subject} » <button className="rvo-btn small" onClick={() => openWorker('assistant', 'drafts')}>Ouvrir</button></p>
          ))}
        </div>
      )}
      {tab === 'briefs' && (
        <div className="rvo-pane">
          {w.briefs.length === 0 ? <p className="rvo-muted">Aucune synthèse. Demandez « Bilan du jour ».</p> : w.briefs.map((b) => (
            <div key={b.id} className="rvo-brief">
              <h4>{b.id} · {fmtDateTime(b.at)}</h4>
              <table className="rvo-table dense"><thead><tr><th>Collaborateur</th><th>Nature</th><th>Contenu</th><th>Source</th></tr></thead>
                <tbody>{b.lines.map((l) => (<tr key={l.worker}><td>{ROLES[l.worker].title}</td><td><span className={`rvo-verdict b-${l.status.replace(' ', '-')}`}>{l.status === 'fait' ? 'fait vérifié' : l.status}</span></td><td>{l.text}</td><td className="small"><code>{l.source}</code></td></tr>))}</tbody>
              </table>
            </div>
          ))}
          <p className="rvo-note">Distinction : « fait vérifié » = résultat d’un job terminé ; « en attente » = décision humaine ; « indisponible » = aucune donnée. Pas de suggestion IA (mode sans IA).</p>
        </div>
      )}
      {tab === 'telegram' && (
        <div className="rvo-pane rvo-tg">
          <div className="rvo-row">
            <label className="rvo-check"><input type="checkbox" checked={t.enabled} onChange={(e) => engine.setTelegramEnabled(e.target.checked)} /> Connecteur activé (faux transport — aucun appel réseau)</label>
            <span className="small">Appairage : {t.pairedUser ? `utilisateur ${t.pairedUser} / chat privé ${t.pairedChat}` : 'aucun'}</span>
          </div>
          <div className="rvo-row">
            <button className="rvo-btn small" disabled={!t.enabled} onClick={() => setCode(engine.createPairingCode())}>Créer un code d’appairage (5 min)</button>
            {code && <span className="small">Code : <code>{code}</code> — à saisir « /start {code} » depuis le téléphone simulé</span>}
            <button className="rvo-btn small ghost" disabled={!t.pairedUser} onClick={() => engine.telegram.revoke()}>Révoquer</button>
          </div>
          <form className="rvo-chat-input" onSubmit={(e) => { e.preventDefault(); const d = engine.telegramIncoming(tg); notify(d.rejected ? `Telegram : refusé — ${d.rejected}` : `Telegram : ${d.reply ?? 'ok'}`); }}>
            <input value={tg} onChange={(e) => setTg(e.target.value)} aria-label="Message du téléphone simulé" />
            <button className="rvo-btn" type="submit">Simuler un message entrant</button>
            <button className="rvo-btn ghost" type="button" onClick={() => engine.telegramIncoming(tg, { chatType: 'group' })}>…depuis un groupe</button>
            <button className="rvo-btn ghost" type="button" onClick={() => engine.telegramIncoming(tg, { fromId: 999 })}>…compte inconnu</button>
          </form>
          <ol className="rvo-log">{t.log.slice(0, 30).map((l, i) => (<li key={i} className={`lvl-${l.direction === 'rejected' ? 'error' : 'info'}`}><time>{fmtTime(l.at)}</time> <code>{l.direction}</code> {l.text} <span className="small">— {l.detail}</span></li>))}</ol>
          <p className="rvo-note">MVP : aucune approbation Maximo, publication Excel, modification de réunion ni envoi d’email depuis Telegram. Messages sortants génériques uniquement.</p>
        </div>
      )}
      {tab === 'settings' && (
        <div className="rvo-pane">
          <table className="rvo-table"><tbody>
            <tr><th>IA</th><td>Désactivée (mode sans IA : commandes et mots-clés fixes). Aucun fournisseur configuré.</td></tr>
            <tr><th>Briefing / bilan</th><td>07:00 / 17:00 Africa/Tunis (modifiables dans l’horloge)</td></tr>
            <tr><th>Heures silencieuses</th><td>20:00 – 06:30 (proposition, non appliquée en démonstration)</td></tr>
            <tr><th>Catégories téléphone</th><td>Revue à consulter, erreur, bilan — génériques uniquement</td></tr>
            <tr><th>Sourdine Telegram</th><td>{t.muted ? 'active' : 'inactive'}</td></tr>
          </tbody></table>
        </div>
      )}
    </>
  );
}

const ACTION_WORKER: Record<string, WorkerId> = { 'kpi.preview': 'kpi', 'vibration.prepare': 'vibration', 'maximo.review': 'maximo', 'admin.sync': 'assistant', 'admin.list_deadlines': 'assistant', 'manager.daily_brief': 'manager' };
