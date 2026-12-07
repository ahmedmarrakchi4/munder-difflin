import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoEngine } from '@shared/rvo/engine';
import { EngineContext } from './useEngine';
import { RvoApp } from './RvoApp';
import './rvo.css';

// Point d'entrée du Reliability Virtual Office. Le moteur de démonstration tourne dans la page,
// hors ligne : aucun réseau, aucun disque, aucune donnée réelle.
const engine = new DemoEngine();
(window as unknown as { __rvo?: DemoEngine }).__rvo = engine; // inspection en démonstration

const root = document.getElementById('root');
if (!root) throw new Error('No root element');
createRoot(root).render(
  <StrictMode>
    <EngineContext.Provider value={engine}>
      <RvoApp />
    </EngineContext.Provider>
  </StrictMode>
);
