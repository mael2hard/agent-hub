import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

/**
 * Scénarios du mode démo. Chaque agent suit un script fixe, étape par étape :
 * l'étape = nombre de réponses déjà données depuis le dernier message de l'utilisateur.
 * Les outils, eux, s'exécutent pour de vrai (fichiers écrits, navigateur piloté, captures).
 */
const T = (text) => ({ type: "text", text });
const THINK = (text) => ({ type: "thinking", text });
const TOOL = (name, input) => ({ type: "tool_use", name, input });
const turn = (blocks) => ({ blocks, stop: blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn" });

const DEMO_NOTE = "> **Mode démo** : réponse simulée, aucun appel à l'API Claude. Les fichiers, l'aperçu et le navigateur sont réels.";

export function scenarioFor(request) {
  const system = typeof request.system === "string" ? request.system : (request.system || []).map((b) => b.text).join("\n");
  const agentName = /Tu es l'agent « ([^»]+) »/.exec(system)?.[1]?.trim() || "";
  const preview = /Aperçu web du workspace : (\S+?)<chemin>/.exec(system)?.[1] || "";
  const { step, userText } = progress(request.messages);
  const script = SCRIPTS[agentName] || genericScript;
  return turn(script({ step, userText, preview, delegated: system.includes("mandaté par l'agent Orchestrateur") }));
}

function progress(messages) {
  let lastUser = 0;
  messages.forEach((m, i) => {
    const blocks = typeof m.content === "string" ? [{ type: "text" }] : m.content;
    if (m.role === "user" && blocks.some((b) => b.type === "text")) lastUser = i;
  });
  const step = messages.slice(lastUser).filter((m) => m.role === "assistant").length;
  const content = messages[lastUser]?.content;
  const userText = typeof content === "string" ? content : (content || []).filter((b) => b.type === "text").map((b) => b.text).join(" ");
  return { step, userText: userText.slice(0, 160) };
}

const quote = (s) => (s ? `Vous avez demandé : « ${s} ». ` : "");

/* ------------------------------------------------------------------ */

const SCRIPTS = {
  Orchestrateur: ({ step, userText }) => {
    if (step === 0)
      return [
        THINK("Le besoin couvre l'identité visuelle et une page web. Je commence par le design pour que le Front-end parte d'une charte claire, puis je fais tester le résultat."),
        T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, je réalise toujours le même exemple : **une landing page pour « Brûlerie Nord », torréfacteur de café**.\n\nPlan :\n1. **Design 2D** : logo et charte\n2. **Front-end** : page responsive\n3. **Rédaction & SEO** : relecture et balises\n4. **Automatisation** : test dans le navigateur`),
        TOOL("delegate", { agent: "design-2d", task: "Crée le logo SVG et la charte (palette, typographies) de « Brûlerie Nord », torréfacteur artisanal. Livrables dans design/." }),
      ];
    if (step === 1)
      return [
        T("La charte est prête. Je passe la main au Front-end."),
        TOOL("delegate", { agent: "frontend", task: "Intègre la landing page de « Brûlerie Nord » (index.html, styles.css, app.js) en suivant design/brand.md, puis vérifie-la dans le navigateur." }),
      ];
    if (step === 2)
      return [
        T("La page est intégrée. Je fais relire les textes et le référencement."),
        TOOL("delegate", { agent: "writer", task: "Audite le SEO de index.html (titre, méta-description, titres, données structurées) et corrige les balises sans toucher à la mise en page. Rapport dans seo/audit.md." }),
      ];
    if (step === 3)
      return [
        T("Textes et balises validés. Dernière étape : un test indépendant."),
        TOOL("delegate", { agent: "browser", task: "Teste index.html : structure, erreurs JavaScript, bouton d'appel à l'action. Rapport dans qa/rapport.md." }),
      ];
    return [
      T(
        "## Livré\n\n| Étape | Agent | Résultat |\n|---|---|---|\n| Identité visuelle | Design 2D | `design/logo.svg`, `design/brand.md`, planche `design/index.html` |\n| Landing page | Front-end | `index.html`, `styles.css`, `app.js` |\n| Textes et SEO | Rédaction & SEO | balises de `index.html`, `seo/audit.md` |\n| Recette | Automatisation | `qa/rapport.md` |\n\nOuvrez l'onglet **Aperçu** à droite pour voir la page, et **Fichiers** pour le code. Chaque sous-tâche est aussi consultable dans la barre latérale.\n\n*Avec une vraie clé API, l'Orchestrateur adapte ce plan à votre demande au lieu de suivre ce scénario.*",
      ),
    ];
  },

  "Design 2D": ({ step, userText, preview, delegated }) => {
    if (step === 0)
      return [
        ...(delegated ? [] : [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, je crée l'identité de **« Brûlerie Nord »**, torréfacteur de café.`)]),
        THINK("Direction : chaleur du torréfacteur, rigueur nordique. Un grain de café stylisé dans un cercle, palette brun torréfié + crème + accent cuivre."),
        TOOL("write_file", { path: "design/logo.svg", content: LOGO_SVG }),
        TOOL("write_file", { path: "design/brand.md", content: BRAND_MD }),
        TOOL("write_file", { path: "design/index.html", content: BOARD_HTML }),
      ];
    if (step === 1) return [TOOL("browser", { command: "open", args: [`${preview}design/index.html`] })];
    if (step === 2) return [TOOL("browser", { command: "screenshot", args: [] })];
    return [T("Identité livrée :\n- `design/logo.svg` : grain stylisé, lisible dès 24 px\n- `design/brand.md` : palette (brun torréfié `#2b1d14`, crème `#f4ecdf`, cuivre `#c0723a`), typographies Fraunces + Inter\n- `design/index.html` : planche de présentation, vérifiée à la capture")];
  },

  "Front-end": ({ step, userText, preview, delegated }) => {
    if (step === 0)
      return [
        ...(delegated ? [] : [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, j'intègre la landing page de **« Brûlerie Nord »**.`)]),
        TOOL("list_files", {}),
        TOOL("load_skill", { name: "web-design-guidelines" }),
      ];
    if (step === 1)
      return [
        THINK("Je pars de la charte : fond crème, titres en Fraunces, accent cuivre. Hero éditorial, trois cafés en vedette, bloc abonnement."),
        TOOL("write_file", { path: "index.html", content: LANDING_HTML }),
        TOOL("write_file", { path: "styles.css", content: LANDING_CSS }),
        TOOL("write_file", { path: "app.js", content: LANDING_JS }),
      ];
    if (step === 2) return [T("Vérification dans le navigateur, en bureau puis en mobile."), TOOL("browser", { command: "open", args: [`${preview}index.html`] })];
    if (step === 3) return [TOOL("browser", { command: "snapshot", args: ["-i"] }), TOOL("browser", { command: "errors", args: [] })];
    if (step === 4) return [TOOL("browser", { command: "set", args: ["viewport", "1440", "900"] })];
    if (step === 5) return [TOOL("browser", { command: "screenshot", args: [] })];
    if (step === 6) return [TOOL("browser", { command: "set", args: ["viewport", "390", "844"] })];
    if (step === 7) return [TOOL("browser", { command: "screenshot", args: [] })];
    return [T("Page livrée et vérifiée :\n- `index.html` : hero, cafés du moment, abonnement, pied de page\n- `styles.css` : charte appliquée, mise en page fluide de 360 à 1440 px, focus visibles, `prefers-reduced-motion` respecté\n- `app.js` : sélection du café et formulaire d'abonnement\n\nAucune erreur JavaScript, rendu contrôlé en bureau et en mobile.")];
  },

  "Rédaction & SEO": ({ step, userText, preview, delegated }) => {
    if (step === 0)
      return [
        ...(delegated ? [] : [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, j'audite et je corrige le référencement de \`index.html\` (la landing page de « Brûlerie Nord »).`)]),
        TOOL("load_skill", { name: "seo-audit" }),
        TOOL("read_file", { path: "index.html" }),
      ];
    if (step === 1)
      return [
        THINK("Le titre ne contient ni « café de spécialité » ni la ville, la méta-description est courte (89 caractères) et il manque les données structurées d'un commerce local. Je corrige les balises, pas la mise en page."),
        TOOL("edit_file", { path: "index.html", old_text: SEO_OLD_HEAD, new_text: SEO_NEW_HEAD }),
        TOOL("write_file", { path: "seo/audit.md", content: SEO_AUDIT_MD }),
      ];
    if (step === 2) return [T("Je vérifie les balises dans la page rendue."), TOOL("browser", { command: "open", args: [`${preview}index.html`] })];
    if (step === 3)
      return [
        TOOL("browser", { command: "get", args: ["title"] }),
        TOOL("browser", { command: "eval", args: ["document.querySelector('meta[name=description]').content.length + ' caractères, ' + document.querySelectorAll('h1').length + ' h1, JSON-LD : ' + document.querySelectorAll('script[type=\"application/ld+json\"]').length"] }),
      ];
    return [T("Référencement corrigé dans `index.html` :\n- titre : « Café de spécialité torréfié à Lille | Brûlerie Nord » (51 caractères)\n- méta-description de 150 caractères avec l'offre et l'appel à l'action\n- balises Open Graph pour le partage\n- données structurées `CafeOrCoffeeShop`\n\nAudit complet et plan d'action : `seo/audit.md`. À fournir : adresse exacte, horaires et téléphone (`[À FOURNIR]` dans le rapport).")];
  },

  "Design 3D": ({ step, userText, preview }) => {
    if (step === 0)
      return [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, je modélise **un vase en céramique** avec choix de couleurs et export GLB.`), TOOL("load_skill", { name: "threejs-scenes" })];
    if (step === 1) return [TOOL("write_file", { path: "3d/vase/index.html", content: readTemplate() })];
    if (step === 2) return [TOOL("browser", { command: "open", args: [`${preview}3d/vase/index.html`] })];
    if (step === 3) return [TOOL("browser", { command: "wait", args: ["--fn", "window.__sceneReady === true"] })];
    if (step === 4) return [TOOL("browser", { command: "screenshot", args: [] })];
    return [T("Scène livrée : `3d/vase/index.html`.\n- Vase modélisé par révolution, laque PBR avec vernis\n- Éclairage studio, ombre portée douce\n- 4 coloris, rotation à la souris, bouton **Exporter GLB**\n\nSélectionnez `3d/vase/index.html` dans l'onglet Aperçu pour l'essayer.")];
  },

  "Back-end": ({ step, userText }) => {
    if (step === 0)
      return [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, je crée **une petite API de réservations** (Node.js + Express).`), TOOL("load_skill", { name: "backend-engineering" })];
    if (step === 1)
      return [
        THINK("Contrat d'abord : ressources /api/reservations, validation zod, erreurs au format unique."),
        TOOL("write_file", { path: "api/API.md", content: API_MD }),
        TOOL("write_file", { path: "api/package.json", content: API_PKG }),
        TOOL("write_file", { path: "api/src/app.js", content: API_APP }),
        TOOL("write_file", { path: "api/src/server.js", content: API_SERVER }),
        TOOL("write_file", { path: "api/tests/app.test.js", content: API_TEST }),
      ];
    return [T("API livrée dans `api/` : contrat (`API.md`), app Express validée par zod, tests `node --test`.\n\nPour la lancer :\n```bash\ncd workspaces/<projet>/api && npm install && npm test && npm start\n```\n(le terminal des agents est désactivé : je ne lance pas les commandes moi-même)")];
  },

  Automatisation: ({ step, userText, preview, delegated }) => {
    if (step === 0)
      return [
        ...(delegated ? [] : [T(`${DEMO_NOTE}\n\n${quote(userText)}En démo, je teste la page d'accueil du projet (\`index.html\`).`)]),
        TOOL("browser", { command: "open", args: [`${preview}index.html`] }),
      ];
    if (step === 1) return [TOOL("browser", { command: "snapshot", args: ["-i"] }), TOOL("browser", { command: "errors", args: [] })];
    if (step === 2) return [TOOL("browser", { command: "get", args: ["title"] })];
    if (step === 3) return [TOOL("write_file", { path: "qa/rapport.md", content: QA_MD })];
    return [T("Recette terminée, rapport dans `qa/rapport.md`. Si `index.html` n'existe pas encore, demandez d'abord la page au Front-end (ou à l'Orchestrateur).")];
  },
};

function genericScript({ step, userText }) {
  if (step === 0) return [T(`${DEMO_NOTE}\n\n${quote(userText)}Cet agent n'a pas de scénario de démonstration. Avec une vraie clé API, il traitera votre demande normalement.`), TOOL("list_files", {})];
  return [T("Voilà le contenu actuel du workspace. Fin de la démonstration pour cet agent.")];
}

function readTemplate() {
  return fs.readFileSync(path.join(config.dirs.skills, "threejs-scenes/templates/scene.html"), "utf8").replace("<title>Scène 3D</title>", "<title>Vase — Brûlerie Nord</title>");
}

/* ------------------------------ Contenus ------------------------------ */

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Brûlerie Nord">
  <circle cx="60" cy="60" r="56" fill="#2b1d14"/>
  <circle cx="60" cy="60" r="49" fill="none" stroke="#c0723a" stroke-width="1.5"/>
  <g transform="rotate(-28 60 60)">
    <ellipse cx="60" cy="60" rx="19" ry="28" fill="#f4ecdf"/>
    <path d="M60 33c-8 9-8 18 0 27s8 18 0 27" fill="none" stroke="#2b1d14" stroke-width="4" stroke-linecap="round"/>
  </g>
</svg>
`;

const BRAND_MD = `# Brûlerie Nord — charte

**Intention** : la chaleur du torréfacteur, la rigueur nordique. Sobre, artisanal, généreux.

## Palette
| Rôle | Couleur |
|---|---|
| Brun torréfié (texte, fonds sombres) | \`#2b1d14\` |
| Crème (fond principal) | \`#f4ecdf\` |
| Cuivre (accent, boutons) | \`#c0723a\` |
| Sauge (secondaire) | \`#7d8b6a\` |

## Typographies (Google Fonts)
- Titres : **Fraunces** 600, légèrement serré
- Texte : **Inter** 400/500

## Logo
\`design/logo.svg\` — grain de café incliné dans un sceau. Zone de protection : 1/4 du diamètre. Taille minimale : 24 px.
`;

const BOARD_HTML = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brûlerie Nord — planche</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>
  body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;background:#f4ecdf;color:#2b1d14;padding:48px 24px}
  main{max-width:960px;margin:auto;display:grid;gap:40px}
  h1{font:600 clamp(32px,6vw,56px)/1 Fraunces,Georgia,serif;margin:0;letter-spacing:-.02em}
  .row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px}
  .sw{border-radius:14px;padding:80px 16px 16px;font-size:14px}
  .logos{display:flex;gap:32px;align-items:center;flex-wrap:wrap}
  .logos img:first-child{width:160px}.logos img:nth-child(2){width:64px}.logos img:last-child{width:24px}
  .type p{margin:0}.serif{font:600 40px/1.1 Fraunces,Georgia,serif}
</style></head>
<body><main>
  <h1>Brûlerie Nord</h1>
  <section class="logos" aria-label="Logo à trois tailles"><img src="logo.svg" alt="Logo Brûlerie Nord"><img src="logo.svg" alt=""><img src="logo.svg" alt=""></section>
  <section class="row" aria-label="Palette">
    <div class="sw" style="background:#2b1d14;color:#f4ecdf">Brun torréfié<br>#2b1d14</div>
    <div class="sw" style="background:#f4ecdf;box-shadow:inset 0 0 0 1px #2b1d1433">Crème<br>#f4ecdf</div>
    <div class="sw" style="background:#c0723a;color:#fff">Cuivre<br>#c0723a</div>
    <div class="sw" style="background:#7d8b6a;color:#fff">Sauge<br>#7d8b6a</div>
  </section>
  <section class="type"><p class="serif">Torréfié lentement, ici.</p><p>Inter pour le texte courant, lisible et neutre.</p></section>
</main></body></html>
`;

const LANDING_HTML = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Brûlerie Nord — café torréfié à la main</title>
  <meta name="description" content="Torréfacteur artisanal : cafés de spécialité torréfiés chaque semaine, livrés chez vous.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <a class="skip" href="#contenu">Aller au contenu</a>
  <header class="top">
    <a class="brand" href="#" aria-label="Brûlerie Nord, accueil">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="#2b1d14"/><g transform="rotate(-28 60 60)"><ellipse cx="60" cy="60" rx="19" ry="28" fill="#f4ecdf"/><path d="M60 33c-8 9-8 18 0 27s8 18 0 27" fill="none" stroke="#2b1d14" stroke-width="4" stroke-linecap="round"/></g></svg>
      Brûlerie Nord
    </a>
    <nav aria-label="Navigation principale"><a href="#cafes">Nos cafés</a><a href="#abonnement">Abonnement</a></nav>
  </header>

  <main id="contenu">
    <section class="hero">
      <p class="eyebrow">Torréfié chaque mardi, à Lille</p>
      <h1>Le café, <em>lentement</em>.</h1>
      <p class="lead">Des grains de petits producteurs, torréfiés en petites séries pour révéler ce qu'ils ont de meilleur. Livrés moins de 7 jours après la torréfaction.</p>
      <a class="cta" href="#abonnement">Recevoir mon premier café</a>
    </section>

    <section id="cafes" class="cafes" aria-labelledby="cafes-titre">
      <h2 id="cafes-titre">Les cafés du moment</h2>
      <div class="cards">
        <article class="card"><span class="origin">Éthiopie · Guji</span><h3>Fleur de jasmin</h3><p>Agrumes, bergamote, finale de thé noir.</p><button type="button" data-cafe="Fleur de jasmin">Choisir — 14 €</button></article>
        <article class="card"><span class="origin">Colombie · Huila</span><h3>Panela</h3><p>Sucre de canne, pomme cuite, corps rond.</p><button type="button" data-cafe="Panela">Choisir — 12 €</button></article>
        <article class="card"><span class="origin">Brésil · Cerrado</span><h3>Noisette du matin</h3><p>Chocolat au lait, noisette grillée.</p><button type="button" data-cafe="Noisette du matin">Choisir — 11 €</button></article>
      </div>
    </section>

    <section id="abonnement" class="sub" aria-labelledby="sub-titre">
      <h2 id="sub-titre">Un café différent chaque mois</h2>
      <p>250 g fraîchement torréfiés, sans engagement. <span id="choix" aria-live="polite"></span></p>
      <form id="form" novalidate>
        <label for="email">Votre e-mail</label>
        <div class="field"><input id="email" type="email" autocomplete="email" placeholder="vous@exemple.fr" required><button type="submit">Je m'abonne</button></div>
        <p class="msg" id="msg" role="status"></p>
      </form>
    </section>
  </main>

  <footer class="foot">© Brûlerie Nord — page de démonstration générée par Agent Hub</footer>
  <script src="app.js" type="module"></script>
</body>
</html>
`;

const LANDING_CSS = `:root{--ink:#2b1d14;--cream:#f4ecdf;--copper:#c0723a;--sage:#7d8b6a;--paper:#fbf7f0}
*{box-sizing:border-box}
body{margin:0;font:17px/1.6 Inter,system-ui,sans-serif;color:var(--ink);background:var(--cream)}
a{color:inherit}
:focus-visible{outline:3px solid var(--copper);outline-offset:3px}
.skip{position:absolute;left:-999px}.skip:focus{left:16px;top:16px;background:var(--paper);padding:8px 12px;z-index:2}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:20px clamp(16px,5vw,64px);flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;font:600 20px Fraunces,Georgia,serif;text-decoration:none}
.brand svg{width:36px;height:36px}
nav{display:flex;gap:24px}nav a{text-decoration:none;font-weight:500}nav a:hover{color:var(--copper)}
.hero{padding:clamp(48px,10vw,128px) clamp(16px,5vw,64px);max-width:1100px}
.eyebrow{text-transform:uppercase;letter-spacing:.12em;font-size:13px;font-weight:600;color:var(--sage);margin:0 0 16px}
h1{font:600 clamp(48px,11vw,128px)/.95 Fraunces,Georgia,serif;letter-spacing:-.03em;margin:0 0 24px}
h1 em{color:var(--copper)}
.lead{max-width:52ch;font-size:clamp(17px,2vw,20px);margin:0 0 32px}
.cta,button{display:inline-block;background:var(--ink);color:var(--cream);border:0;border-radius:999px;padding:14px 24px;font:600 16px Inter,sans-serif;text-decoration:none;cursor:pointer;transition:background .2s}
.cta:hover,button:hover{background:var(--copper)}
h2{font:600 clamp(30px,5vw,48px)/1.05 Fraunces,Georgia,serif;letter-spacing:-.02em;margin:0 0 32px}
.cafes{padding:64px clamp(16px,5vw,64px);background:var(--paper)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px}
.card{background:var(--cream);border-radius:20px;padding:28px;display:flex;flex-direction:column;gap:8px}
.card h3{font:600 26px Fraunces,Georgia,serif;margin:0}
.card p{margin:0 0 16px;flex:1}
.card button{align-self:flex-start}
.card button[aria-pressed="true"]{background:var(--copper)}
.origin{font-size:13px;font-weight:600;color:var(--sage);text-transform:uppercase;letter-spacing:.08em}
.sub{padding:80px clamp(16px,5vw,64px);background:var(--ink);color:var(--cream)}
.sub h2{color:var(--cream)}
label{display:block;font-weight:600;margin:24px 0 8px}
.field{display:flex;gap:8px;flex-wrap:wrap;max-width:520px}
input{flex:1;min-width:0;min-width:200px;border:0;border-radius:999px;padding:14px 20px;font:16px Inter,sans-serif}
.sub button{background:var(--copper)}.sub button:hover{background:#d8854a}
.msg{min-height:1.6em;margin:12px 0 0}
.foot{padding:32px clamp(16px,5vw,64px);font-size:14px;color:#2b1d14b3}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const LANDING_JS = `const choix = document.getElementById("choix");
document.querySelectorAll("[data-cafe]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-cafe]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    btn.setAttribute("aria-pressed", "true");
    choix.textContent = \`Premier envoi : « \${btn.dataset.cafe} ».\`;
    document.getElementById("abonnement").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
});

document.getElementById("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = document.getElementById("email");
  const msg = document.getElementById("msg");
  msg.textContent = email.checkValidity() ? "Merci ! Votre premier café part mardi prochain." : "Indiquez une adresse e-mail valide.";
  if (!email.checkValidity()) email.focus();
});
`;

const API_MD = `# API Réservations

| Méthode | Route | Corps | Réponse |
|---|---|---|---|
| GET | \`/api/reservations\` | — | 200 \`Reservation[]\` |
| POST | \`/api/reservations\` | \`{ name, date, guests }\` | 201 \`Reservation\` · 400 si invalide |
| DELETE | \`/api/reservations/:id\` | — | 204 · 404 si absente |
| GET | \`/health\` | — | 200 \`{ ok: true }\` |

\`Reservation = { id: uuid, name: string(1-80), date: ISO 8601, guests: 1-12, createdAt }\`

Erreurs : \`{ "error": { "code": "VALIDATION_FAILED" | "NOT_FOUND", "message": "…" } }\`
`;

const API_PKG = `{
  "name": "reservations-api",
  "type": "module",
  "scripts": { "start": "node src/server.js", "test": "node --test" },
  "dependencies": { "express": "^5.1.0", "zod": "^4.1.0" }
}
`;

const API_APP = `import express from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const Reservation = z.object({
  name: z.string().trim().min(1).max(80),
  date: z.iso.datetime(),
  guests: z.number().int().min(1).max(12),
}).strict();

export function createApp() {
  const app = express();
  const store = new Map();
  app.use(express.json({ limit: "10kb" }));

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/reservations", (_req, res) => res.json([...store.values()]));

  app.post("/api/reservations", (req, res) => {
    const parsed = Reservation.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: { code: "VALIDATION_FAILED", message: parsed.error.message } });
    const item = { id: randomUUID(), ...parsed.data, createdAt: new Date().toISOString() };
    store.set(item.id, item);
    res.status(201).json(item);
  });

  app.delete("/api/reservations/:id", (req, res) => {
    if (!store.delete(req.params.id)) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Réservation introuvable" } });
    res.status(204).end();
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Erreur interne" } });
  });
  return app;
}
`;

const API_SERVER = `import { createApp } from "./app.js";

const port = Number(process.env.PORT || 3000);
const server = createApp().listen(port, () => console.log(\`API sur http://localhost:\${port}\`));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
`;

const API_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";

async function withServer(fn) {
  const server = createApp().listen(0);
  const base = \`http://127.0.0.1:\${server.address().port}\`;
  try { await fn(base); } finally { server.close(); }
}

test("crée puis liste une réservation", () => withServer(async (base) => {
  const res = await fetch(\`\${base}/api/reservations\`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Alice", date: "2026-12-24T19:30:00Z", guests: 4 }) });
  assert.equal(res.status, 201);
  const list = await (await fetch(\`\${base}/api/reservations\`)).json();
  assert.equal(list.length, 1);
}));

test("refuse une entrée invalide", () => withServer(async (base) => {
  const res = await fetch(\`\${base}/api/reservations\`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "", guests: 40 }) });
  assert.equal(res.status, 400);
}));

test("404 sur une réservation absente", () => withServer(async (base) => {
  const res = await fetch(\`\${base}/api/reservations/inconnue\`, { method: "DELETE" });
  assert.equal(res.status, 404);
}));
`;

const SEO_OLD_HEAD = `  <title>Brûlerie Nord — café torréfié à la main</title>
  <meta name="description" content="Torréfacteur artisanal : cafés de spécialité torréfiés chaque semaine, livrés chez vous.">`;

const SEO_NEW_HEAD = `  <title>Café de spécialité torréfié à Lille | Brûlerie Nord</title>
  <meta name="description" content="Cafés de spécialité de petits producteurs, torréfiés chaque mardi à Lille et livrés en moins de 7 jours. Abonnement sans engagement dès 11 € par mois.">
  <meta property="og:title" content="Brûlerie Nord, café de spécialité torréfié à Lille">
  <meta property="og:description" content="Torréfié chaque mardi, livré en moins de 7 jours. Abonnement sans engagement.">
  <meta property="og:type" content="website">
  <script type="application/ld+json">
  {"@context":"https://schema.org","@type":"CafeOrCoffeeShop","name":"Brûlerie Nord","description":"Torréfacteur de cafés de spécialité à Lille","address":{"@type":"PostalAddress","addressLocality":"Lille","addressCountry":"FR"},"priceRange":"11 € – 14 €"}
  </script>`;

const SEO_AUDIT_MD = `# Audit SEO — index.html

## Synthèse
Page saine techniquement (un seul \`h1\`, hiérarchie de titres correcte, langue déclarée, page légère). Le principal manque était le ciblage : ni « café de spécialité » ni « Lille » dans le titre, alors que ce sont les requêtes des clients.

## Corrections appliquées
| Problème | Impact | Correctif |
|---|---|---|
| Titre sans requête cible ni ville | Élevé | « Café de spécialité torréfié à Lille \\| Brûlerie Nord » (51 caractères) |
| Méta-description courte (89 caractères), sans appel à l'action | Moyen | 150 caractères : offre, délai, prix d'entrée, sans engagement |
| Pas de données structurées | Moyen | JSON-LD \`CafeOrCoffeeShop\` (nom, ville, gamme de prix) |
| Pas de balises de partage | Faible | Open Graph : titre, description, type |

## Plan d'action
1. **À fournir** : adresse exacte, horaires et téléphone pour compléter le JSON-LD et créer la fiche Google Business Profile. [À FOURNIR : adresse, horaires, téléphone]
2. Ajouter une image de partage \`og:image\` (1200 × 630) quand une photo des cafés existe.
3. Créer une page par café (origine, notes, méthode d'extraction conseillée) : contenu utile et requêtes de longue traîne.
4. Une fois en ligne : déclarer le site dans Google Search Console et envoyer un \`sitemap.xml\`.

*Rapport produit en mode démo par l'agent Rédaction & SEO.*
`;

const QA_MD = `# Rapport de recette — index.html

| Vérification | Résultat |
|---|---|
| Page chargée, titre présent | ✅ |
| Structure : titres, navigation, formulaire étiqueté | ✅ |
| Erreurs JavaScript | ✅ aucune |
| Lien d'évitement « Aller au contenu » | ✅ |

## Remarques
- Le formulaire d'abonnement est une démonstration : il n'envoie rien à un serveur.

*Rapport produit en mode démo par l'agent Automatisation.*
`;
