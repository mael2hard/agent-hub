# Agent Hub

Un hébergeur auto-géré qui réunit vos agents IA au même endroit : un **Orchestrateur** qui répartit le travail, et six spécialistes (**Back-end**, **Front-end**, **Design 2D** avec générateur d'images, **Design 3D**, **Rédaction & SEO**, **Automatisation navigateur** via [agent-browser](https://github.com/vercel-labs/agent-browser)). Ils partagent un espace de fichiers par projet, et vous voyez le résultat en direct dans l'interface.

```
┌──────────────┬─────────────────────────────┬──────────────────────────────┐
│ Projets      │  Conversation (streaming)   │  Aperçu · Fichiers · Images  │
│ Conversations│  réflexion, outils, sous-   │  pages HTML / scènes 3D      │
│ (+ sous-     │  tâches déléguées en direct │  rendues en direct, isolées  │
│  tâches)     │                             │                              │
└──────────────┴─────────────────────────────┴──────────────────────────────┘
```

## Démarrage rapide

Prérequis : **Node.js 22+** et une clé API Anthropic.

```bash
npm install
```

```bash
npm i -g agent-browser && agent-browser install
```

```bash
cp .env.example .env    # puis renseignez ANTHROPIC_API_KEY
```

```bash
npm start
```

Ouvrez **http://127.0.0.1:4317**, choisissez un agent (ou l'Orchestrateur), décrivez la tâche.

### Essayer sans clé API : le mode démo

```bash
npm run demo
```

Le hub démarre avec une **fausse API Claude intégrée** : chaque agent suit un scénario écrit à l'avance (une landing page de torréfacteur, un logo, un vase 3D, une petite API…). Rien n'est facturé et aucune clé n'est nécessaire, mais tout le reste est réel : les fichiers sont écrits, l'aperçu se met à jour, agent-browser ouvre les pages et fait les captures. Idéal pour découvrir l'interface et vérifier qu'agent-browser fonctionne sur votre machine.

Les scénarios ne lisent pas votre demande : quel que soit le message, l'agent refait son exemple. Les données de démo sont rangées à part (`data-demo/`, `workspaces-demo/`) et ne se mélangent jamais à vos vrais projets. Arrêtez avec Ctrl+C, puis lancez `npm start` pour le vrai mode.

### Rechercher et exporter

- **Recherche** : le champ au-dessus des conversations cherche dans les titres et dans le texte des messages du projet, sans tenir compte des accents ni des majuscules (`brulerie` trouve « Brûlerie »).
- **Télécharger un projet** : le bouton ⤓ à côté du nom du projet produit un `.zip` avec tous les fichiers créés par les agents, plus chaque conversation en Markdown dans `_conversations/`.
- **Exporter une conversation** : le bouton ⤓ en haut de la conversation la télécharge en Markdown (messages, outils utilisés, comptes rendus des sous-tâches).

Avec Docker (agent-browser et Chromium inclus, terminal des agents activé dans le conteneur) :

```bash
docker compose up --build
```

## Les agents

| Agent | Rôle | Outils | Skills |
|---|---|---|---|
| **Orchestrateur** | Découpe le besoin, délègue, vérifie l'intégration, livre | fichiers, `delegate` | — |
| **Back-end** | APIs, données, auth, tests | fichiers, terminal* | `backend-engineering` |
| **Front-end** | Interfaces distinctives, accessibles, vérifiées dans le navigateur | fichiers, navigateur, images, terminal* | `frontend-design` (préchargé), `web-design-guidelines`, `react-best-practices`, `agent-browser` |
| **Design 2D** | Identité visuelle, logos SVG, illustrations, affiches | fichiers, images, navigateur | `canvas-design`, `algorithmic-art`, `frontend-design` |
| **Design 3D** | Scènes Three.js, configurateurs, export GLB | fichiers, images, navigateur | `threejs-scenes` |
| **Rédaction & SEO** | Textes de pages et articles, balises, audit de référencement | fichiers, navigateur | `copywriting` (préchargé), `seo-audit` |
| **Automatisation** | Navigation, extraction de données, formulaires, QA | fichiers, navigateur | `agent-browser` (préchargé), `dogfood` |

\* si `ENABLE_SHELL=true`.

Les skills viennent de l'écosystème [skills.sh](https://www.skills.sh/) (dépôts Anthropic, Vercel, agent-browser et marketingskills), complétés de deux skills écrits pour le hub là où l'écosystème n'avait rien d'assez solide. Détails, licences et mise à jour : [`skills/SOURCES.md`](skills/SOURCES.md).

### Comment ils travaillent

- **Boucle d'agent** : chaque message déclenche des appels à Claude (`claude-opus-5-5` par défaut, réflexion adaptative, streaming) et l'exécution des outils demandés, jusqu'à la réponse finale (40 tours maximum).
- **Skills à la demande** : chaque agent voit la liste de ses skills (nom + description) et charge le contenu complet avec `load_skill` au moment où il en a besoin. Les skills essentiels sont préchargés.
- **Délégation** : l'Orchestrateur confie des sous-tâches aux spécialistes (en parallèle si elles sont indépendantes). Chaque sous-tâche est une conversation à part, visible dans la barre latérale et en direct dans la conversation parente.
- **Auto-vérification** : les agents visuels ouvrent leurs pages dans un vrai Chrome (agent-browser), lisent la structure (`snapshot`), les erreurs JS (`errors`) et regardent des captures d'écran avant de conclure. Le générateur d'images renvoie l'image à l'agent pour qu'il la critique et la régénère si besoin.
- **Workspace partagé** : `workspaces/<projet>/`. Les pages sont servies sur `/preview/<clé>/<projet>/…` et affichées dans le panneau Aperçu, rechargé automatiquement à chaque écriture.
- **Le travail continue sans vous** : fermer l'onglet n'interrompt pas un agent. En revenant sur la conversation, vous rattrapez le direct.

## Génération d'images

| `IMAGE_PROVIDER` | Modèle | Clé | Remarques |
|---|---|---|---|
| `openai` | gpt-image-1 | `OPENAI_API_KEY` | Meilleure qualité, fonds transparents |
| `pollinations` | Flux | aucune | Gratuit, idéal pour prototyper |
| `auto` (défaut) | — | — | `openai` si une clé est présente, sinon `pollinations` |

Les images sont enregistrées dans `workspaces/<projet>/images/` avec leur prompt (`.json` à côté) et apparaissent dans l'onglet **Images**. Pour ajouter un fournisseur, il suffit d'une fonction dans `server/tools/images.js`.

## Ajouter un agent ou un skill

**Un agent = un fichier** `agents/<id>.md` :

```markdown
---
name: Traducteur
role: Traduit et adapte les contenus d'un site
glyph: TR
color: "#f59e0b"
order: 60
effort: high            # low | medium | high | xhigh | max
model: claude-opus-5-5  # optionnel
tools: [files, browser, generate_image]   # + run_command si besoin
skills: [mon-skill]     # chargés à la demande
preload: []             # injectés d'office dans le prompt
starters:
  - "Traduis index.html en anglais…"
---

Tes instructions (prompt système) en Markdown…
```

Pour que l'Orchestrateur puisse lui déléguer, ajoutez son id dans `delegates:` de `agents/orchestrator.md`.

**Un skill = un dossier** `skills/<nom>/SKILL.md` (format Agent Skills, compatible skills.sh), avec d'éventuels fichiers annexes que l'agent lit via `read_skill_file`.

Ensuite : `npm run check` pour valider, puis redémarrez le hub (ou `POST /api/reload`).

## Accès depuis le téléphone

L'interface s'adapte au téléphone, et on peut l'ajouter à l'écran d'accueil comme une application (Safari : Partager → « Sur l'écran d'accueil » ; Chrome : menu ⋮ → « Ajouter à l'écran d'accueil »). Dans tous les cas, **définissez d'abord un jeton** dans `.env`, long et aléatoire :

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Copiez le résultat dans `HUB_TOKEN=` : c'est le mot de passe que l'interface vous demandera une fois par appareil (30 jours).

**Option 1 : sur le même Wi-Fi (le plus simple).** Dans `.env`, mettez `HOST=0.0.0.0`, puis relancez le hub. Il affiche son adresse réseau au démarrage (`Sur le réseau (téléphone…) → http://192.168.x.x:4317`) : ouvrez-la sur le téléphone. Si rien ne s'affiche, autorisez Node.js dans le pare-feu de l'ordinateur. Le trafic n'est pas chiffré : à réserver à un réseau de confiance (pas un Wi-Fi public).

**Option 2 : de partout, en privé (recommandé).** Installez [Tailscale](https://tailscale.com/) sur l'ordinateur et sur le téléphone (gratuit pour un usage personnel), avec le même compte. Gardez `HOST=0.0.0.0` et ouvrez `http://<nom-de-l-ordinateur>:4317` sur le téléphone : le trafic est chiffré et seuls vos appareils y ont accès.

**Option 3 : une adresse HTTPS publique.** Avec [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), gardez `HOST=127.0.0.1` et lancez `cloudflared tunnel --url http://127.0.0.1:4317` : vous obtenez une adresse `https://….trycloudflare.com`. Elle est accessible à tout Internet, donc **`HUB_TOKEN` est indispensable**. Le hub reconnaît le HTTPS du tunnel (cookie `Secure`) et l'adresse réelle des visiteurs.

L'ordinateur doit rester allumé avec le hub lancé : les agents travaillent sur l'ordinateur, le téléphone n'est qu'un écran.

## Sécurité

- **Écoute locale par défaut** (`127.0.0.1`). Pour exposer le hub sur un réseau, définissez `HUB_TOKEN` (16 caractères ou plus) : l'interface demandera le jeton. Après 10 essais ratés, une adresse IP est bloquée pendant 15 minutes. Le cookie de session est `HttpOnly`, `SameSite=Strict`, et `Secure` dès que le hub est servi en HTTPS.
- **Proxys de confiance** : par défaut, seul un proxy ou tunnel tournant sur la même machine peut transmettre l'IP réelle et le HTTPS (`HUB_TRUST_PROXY=loopback`). Mettez `false` si vous n'en utilisez pas, ou l'adresse de votre reverse proxy s'il est ailleurs.
- **Workspace cloisonné** : les outils de fichiers refusent tout chemin hors du projet (`..`, chemins absolus, liens symboliques).
- **Aperçus isolés** : le code produit par les agents s'exécute dans une origine opaque (iframe `sandbox` + en-tête CSP `sandbox`). Il ne peut ni lire vos cookies ni appeler l'API du hub.
- **Terminal désactivé par défaut** : `run_command` exécute des commandes avec les droits du serveur. Activez `ENABLE_SHELL=true` uniquement dans un conteneur (c'est le cas du `docker-compose.yml`) ou une machine dédiée. Une page web visitée par un agent pourrait tenter de lui dicter des commandes (injection de prompt).
- **Navigation** : les agents traitent le contenu des pages comme des données, jamais comme des instructions. Vous pouvez restreindre les domaines avec `BROWSER_ALLOWED_DOMAINS`.
- **Refus du modèle** : si Claude décline une demande, le hub bascule automatiquement sur le modèle de repli recommandé (`fallbacks: "default"`) et vous l'indique.

## Architecture

```
agents/              un fichier .md par agent (frontmatter + instructions)
skills/              skills au format Agent Skills
server/
  index.js           API REST + flux SSE + aperçus + interface
  config.js          configuration (variables d'environnement)
  core/
    runner.js        boucle d'agent : streaming Claude, outils en parallèle, délégation
    runs.js          exécutions en cours (survivent à la fermeture de l'onglet, relecture du direct)
    agents.js        registre des agents
    skills.js        registre des skills (divulgation progressive)
    store.js         persistance JSON (data/), écritures atomiques
    transcript.js    historique API → affichage
    preview.js       URLs d'aperçu signées
    export.js        recherche, export Markdown et ZIP des projets
    zip.js           écriture d'archives ZIP en flux, sans dépendance
  tools/             fichiers, navigateur (agent-browser), images, terminal, skills, délégation
public/              interface (HTML/CSS/JS sans build)
test/                tests unitaires et démo de bout en bout (npm test)
data/                projets et conversations (créé au démarrage)
workspaces/          fichiers produits par les agents
```

L'historique de chaque conversation est conservé tel que renvoyé par l'API (y compris les blocs de réflexion), ce qui garde les conversations valides d'un tour à l'autre. Le prompt système est stable, ce qui permet la mise en cache des prompts : les tours suivants coûtent nettement moins cher.

## Tests

```bash
npm test
```

Les tests n'utilisent ni clé API ni réseau : ils vérifient la sécurité des chemins, les aperçus signés, la recherche, les exports, puis lancent le hub **en mode démo** dans un dossier temporaire et font travailler toute l'équipe (Orchestrateur → Design 2D → Front-end → Rédaction & SEO → Automatisation) avant de contrôler les fichiers produits. Sur GitHub, ils tournent automatiquement à chaque modification (onglet **Actions**), avec `npm run check`.

## Coûts

Chaque conversation affiche les jetons consommés en haut à droite. Les tâches orchestrées (plusieurs agents, vérifications dans le navigateur) consomment davantage. Pour réduire la facture, baissez `effort` (`medium`) sur les agents qui n'en ont pas besoin, ou choisissez un modèle plus léger (`model: claude-sonnet-5-6`) dans leur fichier.

## Dépannage

| Symptôme | Solution |
|---|---|
| Bandeau « Aucune clé API détectée » | Renseignez `ANTHROPIC_API_KEY` dans `.env` et redémarrez |
| « agent-browser n'est pas installé » | `npm i -g agent-browser && agent-browser install` (Linux : `--with-deps`) |
| Le navigateur ne démarre pas | `agent-browser doctor`, ou définissez `AGENT_BROWSER_EXECUTABLE_PATH` |
| Images en erreur | Vérifiez l'accès réseau au fournisseur, ou passez à `IMAGE_PROVIDER=openai` |
| Scène 3D noire | Ouvrez l'onglet dans un navigateur avec WebGL activé ; demandez à l'agent 3D de vérifier `errors` |
