// Pont IPC réduit du RVO : en mode démonstration, le renderer n'a besoin d'AUCUNE capacité
// système. Seules des métadonnées en lecture sont exposées ; aucun canal ipcRenderer n'est ouvert.
// Les futures commandes métier passeront par une liste blanche typée (cahier des charges §2.2).
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('rvoHost', Object.freeze({
  shell: 'electron',
  mode: 'simulation' as const,
  platform: process.platform
}));
