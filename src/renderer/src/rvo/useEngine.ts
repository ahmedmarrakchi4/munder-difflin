import { createContext, useContext, useSyncExternalStore } from 'react';
import type { DemoEngine } from '@shared/rvo/engine';

export const EngineContext = createContext<DemoEngine | null>(null);

/** Abonne le composant aux changements du moteur (équivalent snapshot REST + flux WebSocket). */
export function useEngine(): DemoEngine {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('EngineContext manquant');
  useSyncExternalStore(engine.subscribe, engine.getVersion);
  return engine;
}
