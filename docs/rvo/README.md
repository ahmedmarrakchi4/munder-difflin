# Reliability Virtual Office (RVO) — mode démonstration

Bureau des Méthodes – Fiabilité. Cette branche ajoute au fork un **écran RVO autonome** : un bureau
virtuel isométrique vivant (pas un tableau de bord) où travaillent cinq employés — trois services
industriels, un manager orchestrateur et un assistant administratif. Ahmed reste le décideur.

> **Mode démonstration hors ligne.** Toutes les données sont **fictives** (préfixe `DEMO`, mention
> « fictif »). Aucun classeur Excel, aucune connexion Maximo, aucun email, aucun message Telegram
> réel : chaque écriture est simulée en mémoire. Le passage en production n'existe pas dans cette version.

![Bureau RVO](captures/bureau-etats.png)

## Lancer la démonstration

Prérequis : Node 20–24 (`package.json` → `engines`).

| Commande | Usage |
|---|---|
| `npm ci` | Installation (complète, avec les modules natifs upstream) |
| `npm run rvo:demo` | Démonstration dans le navigateur, serveur local `127.0.0.1:5199/rvo.html` |
| `npm run rvo:build` puis `npm run rvo:preview` | Version compilée hors ligne (`out/rvo-demo/`) |
| `npm run rvo:electron` | Fenêtre de bureau Electron sécurisée (entrée `src/main/rvo/index.ts`) |
| `npm run test:rvo` | Tests du moteur et des règles RVO |
| `npm run typecheck` | Vérification TypeScript (main, preload, renderer, partagé) |

Pour une démonstration sans compiler les modules natifs upstream : `npm ci --ignore-scripts` suffit
pour `rvo:demo`, `rvo:build` et `test:rvo`.

## Ce que l'on peut faire

| Cible | Survol / focus | Clic | Clic droit (ou Maj+F10 dans la barre du bas) |
|---|---|---|---|
| Employé | Nom, état, étape, progression, dernière activité | Fenêtre métier | Démarrer la simulation, préparer, pause (non supportée), annuler, historique |
| PC | Source/destination, indicateur | Aperçu des données | Paramètres du module |
| Icône d'erreur | Motif, heure | Diagnostic | Copier la référence |
| Armoire | Rapports et sauvegardes | Archives filtrables | Ouvrir le dossier autorisé |
| Horloge | Prochaine exécution (Africa/Tunis) | Planification | Activer / désactiver une règle |
| Tableau mural | Derniers événements | Journal global | Filtrer les erreurs |

La barre du bas est l'alternative clavier aux zones cliquables (Tab, Entrée, Échap).

### Scénarios prévus dans les données fictives

- **KPI** : 14 lignes source avec durée négative, classification inconnue, doublon, équipement hors
  référentiel, fin manquante, événement traversant minuit et un OT à deux événements. L'aperçu
  attend une validation humaine ; la publication est simulée ; le rejeu ne crée aucun doublon.
  Option « classeur verrouillé » pour voir un échec propre.
- **Vibration** : la fiche du visiteur 4 manque → attente ; import partiel seulement sur décision
  explicite, ou dépôt simulé de la fiche. Cellule vide = « manquante », alias inconnu en attente,
  seuils absents = « non évalué », tendances au clic.
- **Maximo** : connexion simulée, revue versionnée avec empreinte, exceptions (plafond, statut,
  groupe ambigu, coût nul). Confirmation explicite d'un lot ; le scénario « modification concurrente »
  montre la revalidation et le résultat partiel. **Aucune approbation réelle.** Le profil « configuration
  initiale (vide) » montre le blocage tant que les règles ne sont pas renseignées.
- **Manager** : demandes en français (« Actualise le KPI », « Bilan du jour »…), plan modifiable avant
  lancement, synthèse sourcée ; les demandes interdites (approuver, envoyer, supprimer, shell…) sont refusées.
- **Telegram (simulé)** : faux transport inspectable, appairage par code de 5 min, refus des groupes,
  comptes inconnus, messages transférés et mises à jour rejouées ; réponses génériques uniquement.
- **Assistant** : emails classés avec motif, email hostile traité comme donnée, conflit d'agenda,
  échéances « à confirmer », rappels J-7/J-3/J-1/J0, brouillon validé localement mais jamais envoyé.
- **Paramètres** : coupure de liaison simulée (états « Liaison interrompue », commandes critiques
  bloquées, resynchronisation par snapshot), mouvement réduit, zoom de confort.

## Organisation du code

```text
src/shared/rvo/            contrats et règles déterministes (aucune dépendance UI)
  contracts.ts             schéma d'événements v1, états, réduction des snapshots
  commands.ts              courtier : actions autorisées, interprétation sans IA, commandes Telegram
  kpi.ts vibration.ts maximo.ts admin.ts   règles métier (§5, §6, §7, §7B)
  telegram.ts              passerelle Telegram simulée
  engine.ts                moteur de démonstration : jobs, files, événements, consentements
  fixtures.ts              jeux de données FICTIFS
  iso.ts roles.ts time.ts  projection isométrique, cinq postes, fuseau Africa/Tunis
src/renderer/rvo.html      entrée renderer (CSP stricte)
src/renderer/src/rvo/      scène Pixi (office/), fenêtres métier (features/), UI commune (ui/)
src/main/rvo/index.ts      processus principal Electron RVO (fenêtre sandboxée, réseau bloqué)
src/preload/rvo.ts         pont réduit : aucune capacité système exposée
test/rvo-*.test.cjs        tests du moteur et des règles
vite.rvo.config.ts         démonstration navigateur autonome
```

## Limites de cette version

- Aucun service métier Python (FastAPI, xlwings, Maximo, Graph) : le moteur TypeScript en tient lieu
  et en fixe les contrats. Voir l'[ADR 0001](adr/0001-ecran-rvo-et-moteur-demo.md).
- Non testé sur Windows ni avec Excel réel ; pas d'installateur RVO. Les seuils, règles Maximo,
  mappings et alias sont fictifs et doivent être fournis et validés par le métier.
- Le « hash » de démonstration est une empreinte FNV non cryptographique ; la production utilisera SHA-256.
