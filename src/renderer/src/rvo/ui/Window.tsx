import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface WindowProps {
  id: string;
  title: string;
  subtitle?: ReactNode;
  accent: string;
  z: number;
  index: number;
  onClose(): void;
  onFocus(): void;
  controls?: ReactNode;
  journal?: ReactNode;
  children: ReactNode;
  width?: number;
}

/**
 * Fenêtre métier : en-tête (rôle et état), zone de données, panneau de contrôle, journal
 * contextuel. Déplaçable, redimensionnable, refermable ; la fermeture n'interrompt pas le
 * traitement (l'état vit dans le moteur).
 */
export function RvoWindow(p: WindowProps) {
  // Fenêtre ancrée à droite par défaut : le bureau reste visible à gauche.
  const [pos, setPos] = useState(() => ({ x: Math.max(8, window.innerWidth - (p.width ?? 820) - 16 - (p.index % 4) * 28), y: 56 + (p.index % 4) * 26 }));
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, e.clientX - drag.current.dx)), y: Math.max(0, Math.min(window.innerHeight - 60, e.clientY - drag.current.dy)) });
    };
    const up = () => { drag.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);

  return (
    <div
      ref={ref}
      className="rvo-window"
      role="dialog"
      aria-label={p.title}
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y, zIndex: p.z, width: p.width ?? 820, ['--accent' as string]: p.accent }}
      onPointerDown={p.onFocus}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); } }}
    >
      <header
        className="rvo-window-head"
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button')) return; drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}
      >
        <span className="rvo-window-cap" aria-hidden="true" />
        <div className="rvo-window-titles">
          <strong>{p.title}</strong>
          {p.subtitle && <span className="rvo-window-sub">{p.subtitle}</span>}
        </div>
        <button className="rvo-icon-btn" onClick={p.onClose} aria-label={`Fermer ${p.title}`} title="Fermer (Échap) — le traitement continue">✕</button>
      </header>
      <div className="rvo-window-body">
        <section className="rvo-window-data">{p.children}</section>
        {(p.controls || p.journal) && (
          <aside className="rvo-window-side">
            {p.controls && <div className="rvo-window-controls"><h4>Contrôles</h4>{p.controls}</div>}
            {p.journal && <div className="rvo-window-journal"><h4>Journal</h4>{p.journal}</div>}
          </aside>
        )}
      </div>
    </div>
  );
}

export function Tabs<T extends string>(p: { tabs: Array<[T, string]>; value: T; onChange(v: T): void }) {
  return (
    <div className="rvo-tabs" role="tablist">
      {p.tabs.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={p.value === id} className={p.value === id ? 'on' : ''} onClick={() => p.onChange(id)}>{label}</button>
      ))}
    </div>
  );
}
