# ADR 0001 — Écran RVO autonome dans le fork et moteur de démonstration TypeScript

- Statut : proposé (à valider par Ahmed)
- Date : 07/12/2026
- Contexte : cahier des charges RVO V3.0, §2 (fork ciblé), §2.3 (prototype obligatoire), §15 (phases 1–2).

## Contexte

Le fork Munder Difflin (commit `d1026619`, v0.6.0) est une application Electron + React + Pixi.js
dont la scène (`src/renderer/src/scene/office/OfficeFloor.tsx`, ~2 000 lignes) est fortement couplée
au Hive, aux terminaux (node-pty), aux cartes de tuiles LimeZu (exclues de la licence MIT) et aux
intégrations (Slack, tunnels, webhooks, télémétrie, mise à jour automatique). Le cahier des charges
demande de ne pas créer de seconde application, de ne pas introduire un second moteur graphique,
et prévoit, si le découplage est trop coûteux, « un nouvel écran React/Pixi dans le même fork avec adaptateur ».

## Décision

1. **Nouvel écran RVO dans le même fork** : `src/renderer/rvo.html` + `src/renderer/src/rvo/`,
   même pile React 18 + Pixi.js 8 (aucun nouveau moteur, aucune nouvelle dépendance).
2. **Entrée Electron distincte** `src/main/rvo/index.ts` et preload `src/preload/rvo.ts`, construites
   par la même configuration electron-vite. Elle n'importe rien du Hive : Slack, tunnels, webhooks,
   télémétrie, updater, terminaux et auto-embauche sont absents par construction. Fenêtre
   `sandbox` + `contextIsolation`, navigation et nouvelles fenêtres bloquées, permissions refusées,
   requêtes réseau non locales annulées.
3. **Décor et personnages originaux** dessinés en formes polygonales (aucun tileset, aucune carte,
   aucun sprite upstream).
4. **Moteur de démonstration TypeScript** (`src/shared/rvo/engine.ts`) qui joue le rôle du futur
   service métier : jobs typés, une file par poste (pas de double lancement), événements versionnés
   à ID monotone persistés avant publication, snapshot et resynchronisation, consentement Maximo lié
   à la version et à l'empreinte de la revue, revalidation avant action. Les règles (`kpi.ts`,
   `vibration.ts`, `maximo.ts`, `admin.ts`) sont pures et testées.
5. **Mode figé à « simulation »** : aucune branche de code ne mène à une écriture réelle.

## Conséquences

- La démonstration tourne hors ligne dans un navigateur ou dans Electron sans module natif.
- Le service Python (FastAPI, xlwings, adaptateurs Maximo/Graph, SQLite) reste à construire
  (phase 1 du §15) ; il devra respecter les contrats de `contracts.ts` (schéma d'événements v1,
  états, progression réelle) et remplacer le moteur de démonstration derrière la même interface.
- L'application upstream reste intacte et continue de se construire ; la séparation permet de retirer
  ultérieurement les modules upstream inutiles sans toucher à RVO.
- Les briques upstream potentiellement réutilisables (breaker, taskLedger, triggers) n'ont pas été
  branchées : leur audit reste à faire avant intégration.
