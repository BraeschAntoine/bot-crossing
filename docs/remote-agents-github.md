# Agents distants (GitHub Actions) dans Bot Crossing : design à implémenter

> Note de passation. Rien n'est codé. Ce document décrit ce qui a été pensé (2026-12-08) pour
> que Bot Crossing montre, à côté des sessions Claude Code locales, les agents Claude qui
> tournent **à distance** dans GitHub Actions — typiquement le workflow `auto-issues.yml` de
> `solo-app`, qui traite une issue quand on lui met le label `auto`.

## Objectif

Quand je travaille sur un dépôt en local (par ex. `solo`) et que quelqu'un ouvre une issue
traitée par l'agent GitHub, **un bot de plus apparaît dans la zone de ce dépôt** :

| État du run GitHub | Ce que fait le bot |
| --- | --- |
| `queued` / `in_progress` / `waiting` / `requested` / `pending` | travaille (`running: true`) |
| `completed` + `success` (une PR draft m'attend) | s'arrête, badge `…` « à toi de jouer » (`unread: true`) |
| `completed` + `failure` / `cancelled` / `timed_out` | erreur, badge `!` (`hasError: true`) |
| `completed` + `skipped` (label ≠ `auto`) | ignoré, pas de bot |

Titre du bot = titre de l'issue (`run.display_title`). **Open** ouvre la page du run sur GitHub.

## Ça marche sur quels dépôts ?

Sur **tout dépôt qui remplit les deux conditions** :

1. un workflow de `.github/workflows/` utilise `anthropics/claude-code-action` (n'importe lequel,
   pas seulement `auto-issues.yml` : la détection se fait sur le contenu du fichier) ;
2. le dépôt a un **checkout local sur la machine où tourne Bot Crossing**, avec au moins un
   thread local récent (c'est ce qui crée sa zone sur la carte), et son remote `origin` pointe
   vers `github.com/<owner>/<repo>`.

Pour un dépôt sans checkout local, prévoir une liste explicite
`BOT_CROSSING_GITHUB_REPOS=owner/repo,owner/autre` : sa zone porte alors le nom du dépôt.

## Où ça se branche dans le code (état du fork au 2026-12-08)

- **Contrat des sources d'agents** : `server/harnesses/README.md`. Un module par source, déclaré
  dans `server/harnesses/index.mjs` avec `{ id, name, detect, scanThreads, openThread, newSession }`.
  La zone d'un thread est déterminée par son champ `project` (nom du dossier) et `projectPath`.
- **Scanner** : `server/scan.mjs`, `scanThreads()`. Il appelle chaque harness détecté, applique
  `placeWorktrees` puis `disambiguateProjects`, et trie le tout.
- **Ouverture d'une URL web** : `server/api.mjs`, `present()`. Si le résultat d'`openThread` a un
  champ `web`, l'URL s'ouvre dans le navigateur via `openInBrowser` (gère WSL : `wslview` puis
  `explorer.exe`, sinon l'opener de l'OS). Le chemin existe déjà, il suffit de renvoyer
  `{ ok: true, web: url }`.
- **Badges** : `…` (`BADGE.yourTurn`) pour un thread en attente sans question, `?` réservé à
  `thread.asking` (AskUserQuestion). Voir `src/agents/indicators.js` et `_badgeFor` dans
  `src/game/colony.js`. Un run terminé avec succès aura donc naturellement le `…`.

## Design proposé

### 1. Un nouveau harness `server/harnesses/github-actions.mjs`

- `id: 'github-actions'`, `name: 'GitHub Actions'`, et un drapeau **`remote: true`**.
- `detect()` : vrai s'il y a un token GitHub et que ce n'est pas désactivé
  (`BOT_CROSSING_GITHUB=0` pour couper).
  - Token : `GH_TOKEN` ou `GITHUB_TOKEN`, sinon `gh auth token` lancé **une fois** puis mis en
    cache (succès comme échec) ~10 min. Le README dit que le scan ne lance pas de sous-process :
    d'où le cache.
- `scanThreads({ localThreads })` : voir § 2 et § 3.
- `openThread(ref)` : `{ ok: true, web: ref.url }`, seulement si `ref.url` commence par
  `https://github.com/` ; sinon `{ ok: false, error }`.
- `newSession()` : `{ ok: false, error: 'Un agent distant se lance depuis GitHub (label sur une issue)' }`.

### 2. Petit changement dans `server/scan.mjs` : deux passes

Les harness distants ont besoin de savoir quels dépôts existent en local. Donc :

1. scanner d'abord les harness **locaux** (`!h.remote`), puis `placeWorktrees` sur leur résultat ;
2. appeler ensuite les harness **distants** avec `scanThreads({ localThreads })` ;
3. concaténer, puis `disambiguateProjects` et tri, comme aujourd'hui.

(C'est une petite entorse au principe « un harness = un fichier, rien d'autre à toucher », à
signaler dans le README des harness.)

### 3. Trouver les dépôts GitHub des zones locales

- Pour chaque `projectPath` absolu distinct des threads locaux : lire `<projectPath>/.git/config`
  (si `.git` est un dossier), trouver l'URL du remote `origin`, en extraire `owner/repo` pour
  `github.com` (formes `https://github.com/o/r(.git)` et `git@github.com:o/r(.git)`).
- Mémoire `owner/repo` (en minuscules) → `{ project, projectPath }`. Si plusieurs checkouts
  pointent vers le même dépôt, garder celui du thread le plus récent.
- Cache par chemin pour toute la vie du process (un checkout ne change pas de remote).
- Plafonner à ~15 dépôts.

### 4. Appels GitHub (REST, `fetch` natif, `Authorization: Bearer <token>`, timeout 8 s)

Par dépôt :

1. `GET /repos/{o}/{r}/actions/workflows` → liste des workflows (cache 1 h).
2. Pour chaque workflow `active` : `GET /repos/{o}/{r}/contents/{path}` → décoder le base64, garder
   ceux qui contiennent `anthropics/claude-code-action` (cache 1 h, clé = `path` + `sha`).
3. Pour chaque workflow Claude : `GET /repos/{o}/{r}/actions/workflows/{id}/runs?per_page=10`
   (rafraîchi au plus toutes les **60 s** par dépôt).

Vérifié sur `solo-app` : pour un run déclenché par `issues`, `display_title` est bien le titre de
l'issue, et les runs « label ≠ auto » sortent en `conclusion: skipped`.

**Ne jamais bloquer le scan** : `scanThreads` renvoie le dernier résultat en cache tout de suite
et relance le rafraîchissement en tâche de fond s'il est périmé (le premier scan renvoie `[]`, le
poll suivant a les données). Une erreur réseau ou un 403/404 garde l'ancien cache et logue une
ligne, sans planter.

### 5. Run → Thread

| Champ | Valeur |
| --- | --- |
| `id` | `github:<owner>/<repo>:<run.id>` (unique entre harness) |
| `title` | `run.display_title` |
| `preview` | `"<workflow.name> · #<run.run_number>"` |
| `project` / `projectPath` | ceux du checkout local trouvé au § 3 |
| `gitBranch` | `run.head_branch` |
| `model` | `'claude-code-action'` |
| `createdAt` | `run.run_started_at` (ms) |
| `lastActivityAt` | `run.updated_at` (ms) |
| `lastFocusedAt` | `0` |
| `running` | statut non terminé (voir tableau du haut) |
| `unread` | `completed` + `success` **et** fini il y a moins de 3 jours |
| `hasError` | `failure` / `cancelled` / `timed_out` |
| `sizeBytes` | durée du run en secondes × ~4000 (la barre d'avancement de la carte) |
| `source` | `'github-actions'` |
| `canOpen` | `true` |
| `ref` | `{ url: run.html_url }` |

Ne garder que les runs des **7 derniers jours**. Après 3 jours sans activité, le bot dort et
la zone peut se replier, comme pour les threads locaux. Un run traité se range avec **V**
(« Viewed »), qui est géré côté colonie, rien à faire dans le harness.

### 6. Tests (`test/github-actions.test.mjs`)

Rendre le module testable avec une fabrique `createGithubHarness({ fetchJson, token, now })`
(l'export par défaut utilise les vraies dépendances), puis tester :

- le parsing des URL de remote (https, ssh, avec et sans `.git`, autres hôtes ignorés) ;
- la détection d'un workflow Claude à partir du contenu du fichier ;
- le mapping statut/conclusion → `running` / `unread` / `hasError`, et l'exclusion de `skipped` ;
- la projection dans la bonne zone (projectPath local) à partir d'un faux `.git/config` ;
- qu'une erreur réseau garde le cache précédent ;
- `openThread` refuse une URL qui n'est pas `https://github.com/…`.

Suivre le style de `test/asking.test.mjs` (faux home, `withEnv`, rien qui touche le vrai réseau).

### 7. Doc

- README principal : une ligne « GitHub Actions (agents distants) » dans le tableau des harness,
  et une note dans **Keeping it local** : c'est la seule partie de Bot Crossing qui parle au
  réseau (l'API GitHub, avec ton propre token, uniquement pour tes dépôts locaux), et
  `BOT_CROSSING_GITHUB=0` la coupe.
- README des harness : le drapeau `remote` et la deuxième passe de `scan.mjs`.

## Idées pour plus tard

- Lier le run à sa PR (`GET /repos/{o}/{r}/pulls?head=<owner>:auto/issue-<n>-…`) pour ouvrir
  directement la PR une fois le run fini, et afficher les confettis quand elle est mergée
  (`prState: 'MERGED'`).
- Pendant un run, afficher l'étape en cours (`GET .../runs/{id}/jobs`) dans l'aperçu.
- Même principe pour d'autres agents distants (Claude Code sur le web, etc.) s'ils exposent un
  état interrogeable.
