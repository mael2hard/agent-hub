import { marked } from "/vendor/marked.js";
import DOMPurify from "/vendor/purify.js";

/* ==========================================================================
   État
   ========================================================================== */
const state = {
  status: null,
  agents: [],
  agentsById: new Map(),
  projects: [],
  projectId: null,
  convs: [],
  conv: null, // conversation ouverte (métadonnées + items)
  draftAgentId: "orchestrator", // agent choisi sur l'écran d'accueil
  stream: null,
  files: [],
  previewPath: "",
  freshFiles: new Set(),
  openFile: "",
  search: "", // recherche en cours dans les conversations
  results: null, // résultats de recherche (null = pas de recherche)
};

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "html") node.innerHTML = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
};
const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  svg.setAttribute("aria-hidden", "true");
  return svg;
};

marked.setOptions({ gfm: true, breaks: false });
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});
const md = (text) => DOMPurify.sanitize(marked.parse(text || ""));

const project = () => state.projects.find((p) => p.id === state.projectId);
const agentOf = (id) => state.agentsById.get(id) || { id, name: id, glyph: "??", color: "#888", role: "" };
const glyph = (agent, cls = "") => el("span", { class: `glyph ${cls}`, style: { "--c": agent.color }, "aria-hidden": "true" }, agent.glyph);

/* ==========================================================================
   API
   ========================================================================== */
async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401) {
    await login();
    return api(path, { method, body });
  }
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data?.error || `Erreur ${res.status}`);
  return data;
}

function login() {
  const dialog = $("#login");
  return new Promise((resolve) => {
    $("#login-error").hidden = true;
    dialog.showModal();
    $("#login-form").onsubmit = async (e) => {
      e.preventDefault();
      const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: $("#login-token").value }) });
      if (res.ok) {
        dialog.close();
        resolve();
      } else {
        const data = await res.json().catch(() => ({}));
        $("#login-error").textContent = data.error || "Jeton invalide.";
        $("#login-error").hidden = false;
      }
    };
  });
}

/* ==========================================================================
   Démarrage
   ========================================================================== */
async function boot() {
  const [status, agents, projects] = await Promise.all([api("/api/status"), api("/api/agents"), api("/api/projects")]);
  state.status = status;
  state.agents = agents;
  state.agentsById = new Map(agents.map((a) => [a.id, a]));
  state.projects = projects;
  state.draftAgentId = agents[0]?.id || "";

  const saved = safeStorage("get", "hub.project");
  state.projectId = projects.some((p) => p.id === saved) ? saved : projects[0]?.id;
  renderStatus();
  renderProjects();
  bindUi();
  await loadConversations();
  await refreshWorkspace();

  const fromHash = location.hash.slice(1);
  if (/^cnv_[a-f0-9]{12}$/.test(fromHash)) await openConversation(fromHash).catch(() => showWelcome());
  else showWelcome();
}

function safeStorage(op, key, value) {
  try {
    return op === "get" ? localStorage.getItem(key) : localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

function renderStatus() {
  const s = state.status;
  const row = (label, value, on) => el("div", { class: "row" }, el("span", {}, label), el("span", { class: on ? "on" : "off" }, value));
  $("#status-line").replaceChildren(
    row("Modèle", s.demo ? "démo (simulé)" : s.model, true),
    row("Navigateur", s.browser ? "agent-browser" : "non installé", Boolean(s.browser)),
    row("Images", s.imageProvider, true),
    row("Terminal", s.shell ? "activé" : "désactivé", s.shell),
  );
  const banner = $("#banner");
  if (s.demo) {
    banner.innerHTML = "<strong>Mode démo</strong> : les agents suivent des scénarios simulés, sans appel à l'API Claude ni coût. Les fichiers, l'aperçu et le navigateur sont réels. Pour le vrai mode, lancez <code>npm start</code> avec votre clé.";
    banner.hidden = false;
  } else if (!s.apiKey) {
    banner.innerHTML = "Aucune clé API détectée. Copiez <code>.env.example</code> vers <code>.env</code>, renseignez <code>ANTHROPIC_API_KEY</code>, puis redémarrez le hub.";
    banner.hidden = false;
  }
}

/* ==========================================================================
   Projets et conversations
   ========================================================================== */
function renderProjects() {
  $("#project-export").href = `/api/projects/${state.projectId}/export.zip`;
  const select = $("#project-select");
  select.replaceChildren(...state.projects.map((p) => el("option", { value: p.id, selected: p.id === state.projectId }, p.name)));
}

async function switchProject(id) {
  state.projectId = id;
  safeStorage("set", "hub.project", id);
  $("#project-export").href = `/api/projects/${id}/export.zip`;
  clearSearch();
  state.previewPath = "";
  state.openFile = "";
  closeStream();
  await loadConversations();
  await refreshWorkspace();
  showWelcome();
}

async function loadConversations() {
  state.convs = await api(`/api/projects/${state.projectId}/conversations`);
  if (state.results) onSearchInput(); // garde les résultats de recherche à jour
  else renderConversations();
}

function renderConversations() {
  const list = $("#conv-list");
  if (state.results) return renderSearchResults(list);
  const roots = state.convs.filter((c) => !c.parentId || !state.convs.some((p) => p.id === c.parentId));
  const children = (id) => state.convs.filter((c) => c.parentId === id).sort((a, b) => a.createdAt - b.createdAt);
  const item = (c, child = false) => {
    const a = agentOf(c.agentId);
    return el(
      "button",
      { class: `conv${child ? " child" : ""}`, "aria-current": String(state.conv?.id === c.id), title: `${a.name} — ${c.title}`, onclick: () => openConversation(c.id) },
      glyph(a),
      el("span", { class: "conv-title" }, c.title),
      c.running ? el("span", { class: "dot-run", "aria-label": "en cours" }) : null,
    );
  };
  if (roots.length === 0) {
    list.replaceChildren(el("p", { class: "conv-empty" }, "Aucune conversation dans ce projet."));
    return;
  }
  list.replaceChildren(el("p", { class: "conv-group-title" }, "Conversations"), ...roots.flatMap((c) => [item(c), ...children(c.id).map((k) => item(k, true))]));
}

/* Recherche plein texte (titres et messages) dans le projet courant. */
let searchTimer, searchSeq = 0;
function onSearchInput() {
  clearTimeout(searchTimer);
  const q = $("#conv-search").value.trim();
  state.search = q;
  if (q.length < 2) {
    state.results = null;
    renderConversations();
    return;
  }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    const results = await api(`/api/projects/${state.projectId}/search?q=${encodeURIComponent(q)}`).catch(() => []);
    if (seq !== searchSeq || state.search !== q) return; // réponse périmée
    state.results = results;
    renderConversations();
  }, 200);
}

function clearSearch() {
  $("#conv-search").value = "";
  state.search = "";
  state.results = null;
}

/** Surligne la requête dans un texte, sans tenir compte des accents ni de la casse. */
function highlight(text, query) {
  const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = fold(query);
  const map = []; // position dans le texte replié → position dans l'original
  let folded = "";
  for (let i = 0; i < text.length; i++) {
    const f = fold(text[i]);
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
  }
  const out = [];
  let from = 0, idx;
  while (q && (idx = folded.indexOf(q, from)) !== -1) {
    const start = map[idx], end = (map[idx + q.length - 1] ?? text.length - 1) + 1;
    const prev = out.length ? out.at(-1).end : 0;
    if (start > prev) out.push({ text: text.slice(prev, start), end: start });
    out.push({ text: text.slice(start, end), end, hit: true });
    from = idx + q.length;
  }
  const last = out.length ? out.at(-1).end : 0;
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.map((p) => (p.hit ? el("mark", {}, p.text) : p.text));
}

function renderSearchResults(list) {
  const results = state.results;
  if (results.length === 0) {
    list.replaceChildren(el("p", { class: "conv-empty" }, `Aucun résultat pour « ${state.search} ».`));
    return;
  }
  list.replaceChildren(
    el("p", { class: "conv-group-title" }, results.length > 1 ? `${results.length} résultats` : "1 résultat"),
    ...results.map((r) => {
      const a = agentOf(r.agentId);
      return el(
        "button",
        { class: "conv result", "aria-current": String(state.conv?.id === r.id), title: `${a.name} — ${r.title}`, onclick: () => openConversation(r.id) },
        glyph(a),
        el("span", { class: "conv-title" }, el("span", { class: "title-text" }, highlight(r.title, state.search)), r.snippet ? el("span", { class: "conv-snippet" }, highlight(r.snippet, state.search)) : null),
        r.running ? el("span", { class: "dot-run", "aria-label": "en cours" }) : null,
      );
    }),
  );
}

/* ==========================================================================
   Écran d'accueil : choix de l'agent
   ========================================================================== */
function showWelcome() {
  closeStream();
  state.conv = null;
  history.replaceState(null, "", location.pathname);
  renderConversations();
  renderTopbar();
  $("#conv-delete").hidden = true;
  $("#conv-export").hidden = true;
  $("#usage").textContent = "";

  const selected = agentOf(state.draftAgentId);
  const cards = state.agents.map((a) =>
    el(
      "button",
      {
        class: "agent-card",
        style: { "--c": a.color },
        "aria-pressed": String(a.id === state.draftAgentId),
        onclick: () => {
          state.draftAgentId = a.id;
          showWelcome();
          $("#input").focus();
        },
      },
      glyph(a, "lg"),
      el("span", { class: "title" }, a.name),
      el("span", { class: "role" }, a.role),
      el("span", { class: "meta" }, ...[...a.tools.filter((t) => t !== "files"), ...a.preload, ...a.skills].slice(0, 5).map((t) => el("span", { class: "chip" }, t))),
    ),
  );
  const starters = (selected.starters || []).map((s) =>
    el("button", { class: "starter", onclick: () => { $("#input").value = s; autosize(); $("#input").focus(); } }, icon("arrow"), el("span", {}, s)),
  );

  $("#thread").replaceChildren(
    el(
      "div",
      { class: "welcome" },
      el("h1", {}, "Votre équipe d'agents, prête à construire."),
      el("p", {}, "Choisissez un spécialiste, ou confiez le projet entier à l'Orchestrateur qui répartira le travail. Tous les agents d'un projet partagent le même espace de fichiers, visible à droite."),
      el("div", { class: "agents", role: "group", "aria-label": "Agents" }, cards),
      starters.length ? el("div", { class: "starters" }, el("p", { class: "eyebrow" }, `Idées pour ${selected.name}`), ...starters) : null,
    ),
  );
  $("#input").placeholder = `Message pour ${selected.name}…`;
  setRunning(false);
}

function renderTopbar() {
  const box = $("#topbar-agent");
  if (!state.conv) {
    box.replaceChildren(el("div", { class: "stack" }, el("span", { class: "name" }, project()?.name || "Agent Hub"), el("span", { class: "sub" }, "Nouvelle conversation")));
    return;
  }
  const a = agentOf(state.conv.agentId);
  const parent = state.conv.parentId ? state.convs.find((c) => c.id === state.conv.parentId) : null;
  box.replaceChildren(
    glyph(a),
    el(
      "div",
      { class: "stack" },
      el("span", { class: "name" }, a.name),
      el("span", { class: "sub" }, parent ? `Sous-tâche de « ${parent.title} »` : state.conv.title),
    ),
  );
}

/* ==========================================================================
   Conversation
   ========================================================================== */
async function openConversation(id) {
  closeStream();
  const conv = await api(`/api/conversations/${id}`);
  if (conv.projectId !== state.projectId) {
    state.projectId = conv.projectId;
    renderProjects();
    await loadConversations();
    await refreshWorkspace();
  }
  state.conv = conv;
  history.replaceState(null, "", `#${id}`);
  renderConversations();
  renderTopbar();
  renderUsage();
  $("#conv-delete").hidden = false;
  showExport(id);
  $("#input").placeholder = `Message pour ${agentOf(conv.agentId).name}…`;
  renderTranscript();
  document.querySelector(".app").classList.remove("sidebar-open");
  if (conv.running) attachStream(id);
  else setRunning(false);
}

function showExport(convId) {
  const a = $("#conv-export");
  a.href = `/api/conversations/${convId}/export.md`;
  a.hidden = false;
}

function renderUsage() {
  const u = state.conv?.usage;
  if (!u || u.input + u.cacheRead + u.output === 0) return ($("#usage").textContent = "");
  const k = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k` : String(n));
  $("#usage").textContent = `${k(u.input + u.cacheRead)} entrée · ${k(u.output)} sortie`;
  $("#usage").title = `Jetons d'entrée : ${u.input} (dont lus en cache : ${u.cacheRead}) — jetons de sortie : ${u.output}`;
}

/** Rendu de la transcription canonique (recalculée par le serveur à partir de l'historique API). */
function renderTranscript() {
  const thread = $("#thread");
  thread.replaceChildren();
  const agent = agentOf(state.conv.agentId);
  let turn = null;
  for (const item of state.conv.items) {
    if (item.kind === "user") {
      turn = null;
      thread.append(userBubble(item.text));
      continue;
    }
    if (!turn) {
      turn = newTurn(agent);
      thread.append(turn.root);
    }
    turn.body.append(renderItem(item));
  }
  if (state.conv.items.length === 0) thread.append(el("div", { class: "empty-state" }, el("p", { class: "empty-title" }, `${agent.name} est prêt.`), el("p", {}, agent.role)));
  scrollToEnd(true);
}

function renderItem(item) {
  switch (item.kind) {
    case "assistant":
      return el("div", { class: "md", html: md(item.text) });
    case "thinking":
      return thinkingBlock(item.text);
    case "notice":
      return el("p", { class: "notice" }, icon("alert"), item.text);
    case "tool":
      return item.name === "delegate" ? delegateCard(item) : toolChip(item);
    default:
      return el("div");
  }
}

const userBubble = (text) => el("div", { class: "msg msg-user" }, el("div", { class: "bubble" }, text));
function newTurn(agent) {
  const body = el("div", { class: "turn-body" });
  return { root: el("div", { class: "msg turn" }, glyph(agent), body), body };
}
function thinkingBlock(text = "") {
  const content = el("div", { class: "md", html: md(text) });
  return el("details", { class: "thinking" }, el("summary", {}, icon("chev"), "Réflexion"), content);
}

const TOOL_LABELS = {
  list_files: "Explore les fichiers",
  read_file: "Lit",
  write_file: "Écrit",
  edit_file: "Modifie",
  browser: "Navigateur",
  generate_image: "Génère une image",
  run_command: "Terminal",
  load_skill: "Charge le skill",
  read_skill_file: "Consulte le skill",
  delegate: "Délègue",
};

function toolChip(item) {
  const stateEl = el("span", { class: "tool-state" });
  const node = el("div", { class: "tool" }, el("div", { class: "tool-head" }, stateEl, el("span", { class: "tool-name" }, TOOL_LABELS[item.name] || item.name), el("span", { class: "tool-input", title: item.input || "" }, item.input || "")));
  node._state = stateEl;
  updateToolChip(node, item);
  return node;
}

function updateToolChip(node, { ok, summary, image, input, name }) {
  if (input !== undefined) $(".tool-input", node).textContent = input;
  node.classList.toggle("ok", ok === true);
  node.classList.toggle("err", ok === false);
  node._state.replaceChildren(ok === true ? icon("check") : ok === false ? icon("alert") : el("span", { class: "spinner", "aria-label": "en cours" }));
  $(".tool-detail", node)?.remove();
  $(".tool-image", node)?.remove();
  if (ok === false && summary) node.append(el("div", { class: "tool-detail" }, summary));
  if (image) node.append(workspaceImage(image, name === "browser" ? "Capture du navigateur" : "Image générée"));
  if (ok && (name === "write_file" || name === "edit_file")) {
    const path = $(".tool-input", node).textContent;
    $(".tool-head", node).append(el("button", { class: "tool-link", onclick: () => showFile(path) }, "Voir"));
  }
}

function workspaceImage(path, alt) {
  const src = `${project().preview}${encodePath(path)}`;
  return el("img", { class: "tool-image", src, alt, loading: "lazy", onclick: () => lightbox(src, alt) });
}

function delegateCard(item) {
  const [agentId, ...rest] = (item.input || "").split(" — ");
  const a = agentOf(agentId);
  const card = el(
    "div",
    { class: "delegate", style: { "--c": a.color } },
    el(
      "div",
      { class: "delegate-head" },
      glyph(a),
      el("span", { class: "who" }, a.name),
      el("span", { class: "task", title: rest.join(" — ") }, rest.join(" — ")),
      item.subConvId ? el("button", { class: "tool-link", onclick: () => openConversation(item.subConvId) }, "Ouvrir") : null,
    ),
  );
  if (item.report) card.append(el("div", { class: "delegate-body" }, el("details", {}, el("summary", { class: "status-text" }, "Compte rendu"), el("div", { class: "md", html: md(item.report) }))));
  else if (item.ok === false) card.append(el("div", { class: "delegate-body" }, el("p", { class: "notice error" }, icon("alert"), item.summary || "Échec de la délégation")));
  return card;
}

/* ==========================================================================
   Direct : rendu incrémental d'un tour en cours (flux SSE)
   ========================================================================== */
class LiveTurn {
  constructor(body) {
    this.body = body;
    this.tools = new Map();
    this.subs = new Map();
    this.textNode = null;
    this.textRaw = "";
    this.thinkNode = null;
    this.thinkRaw = "";
    this.status = null;
    this.frame = 0;
  }

  handle(ev) {
    if (ev.sub) return this.subTurn(ev.sub).handle({ ...ev, sub: undefined });
    switch (ev.type) {
      case "thinking_start":
        this.thinkRaw = "";
        this.thinkNode = thinkingBlock("");
        this.thinkNode.open = true;
        this.body.append(this.thinkNode);
        this.textNode = null;
        break;
      case "thinking":
        if (!this.thinkNode) this.handle({ type: "thinking_start" });
        this.thinkRaw += ev.text;
        this.schedule();
        break;
      case "text_start":
        if (this.thinkNode) this.thinkNode.open = false;
        this.thinkNode = null;
        this.textRaw = "";
        this.textNode = el("div", { class: "md cursor" });
        this.body.append(this.textNode);
        break;
      case "text":
        if (!this.textNode) this.handle({ type: "text_start" });
        this.textRaw += ev.text;
        this.schedule();
        break;
      case "tool_pending":
        this.endText();
        if (ev.name === "delegate") break; // la carte de délégation tient lieu d'indicateur
        this.tools.set(ev.id, toolChip({ name: ev.name, input: "préparation…" }));
        this.body.append(this.tools.get(ev.id));
        break;
      case "tool_start":
      case "tool_end": {
        if (ev.name === "delegate") break;
        let node = this.tools.get(ev.id);
        if (!node) {
          node = toolChip({ name: ev.name, input: ev.input });
          this.tools.set(ev.id, node);
          this.body.append(node);
        }
        const shot = ev.name === "browser" && /Capture enregistrée : (\S+)/.exec(ev.summary || "");
        if (shot) node._image = shot[1];
        updateToolChip(node, { name: ev.name, input: ev.input, ok: ev.type === "tool_end" ? ev.ok : undefined, summary: ev.summary, image: node._image });
        break;
      }
      case "image":
        // Rattache l'image à la dernière puce « Génère une image » en cours.
        for (const node of [...this.tools.values()].reverse()) {
          if ($(".tool-name", node).textContent === TOOL_LABELS.generate_image && !node._image) {
            node._image = ev.path;
            break;
          }
        }
        break;
      case "status":
        this.setStatus(ev.text);
        break;
      case "notice":
        this.body.append(el("p", { class: `notice ${ev.level || ""}` }, icon("alert"), ev.text));
        break;
      case "error":
        this.endText();
        this.body.append(el("p", { class: "notice error" }, icon("alert"), ev.text));
        break;
      case "delegate_start":
        this.endText();
        this.subTurn({ convId: ev.convId, agentId: ev.agentId }, ev.task);
        break;
      case "delegate_end": {
        const sub = this.subs.get(ev.convId);
        if (sub) {
          sub.endText();
          sub.card.classList.add(ev.ok ? "done" : "failed");
          sub.setStatus(ev.ok ? "Terminé" : "Échec");
        }
        break;
      }
    }
    if (ev.type !== "status") this.setStatus(null);
    scrollToEnd();
  }

  subTurn({ convId, agentId }, task = "") {
    let sub = this.subs.get(convId);
    if (sub) return sub;
    const a = agentOf(agentId);
    const body = el("div", { class: "delegate-body" });
    const card = el(
      "div",
      { class: "delegate", style: { "--c": a.color } },
      el("div", { class: "delegate-head" }, glyph(a), el("span", { class: "who" }, a.name), el("span", { class: "task", title: task }, task), el("button", { class: "tool-link", onclick: () => openConversation(convId) }, "Ouvrir")),
      body,
    );
    this.body.append(card);
    sub = new LiveTurn(body);
    sub.card = card;
    this.subs.set(convId, sub);
    return sub;
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.textNode) this.textNode.innerHTML = md(this.textRaw);
      if (this.thinkNode) $(".md", this.thinkNode).innerHTML = md(this.thinkRaw);
      scrollToEnd();
    });
  }

  endText() {
    if (this.textNode) {
      this.textNode.innerHTML = md(this.textRaw);
      this.textNode.classList.remove("cursor");
    }
    if (this.thinkNode) this.thinkNode.open = false;
    this.textNode = null;
    this.thinkNode = null;
  }

  setStatus(text) {
    if (!text) return this.status?.remove(), (this.status = null);
    if (!this.status) this.status = el("p", { class: "status-text" });
    this.status.textContent = text;
    this.body.append(this.status);
  }
}

function attachStream(convId) {
  closeStream();
  setRunning(true);
  const agent = agentOf(state.conv.agentId);
  const turn = newTurn(agent);
  $("#thread").append(turn.root);
  const live = new LiveTurn(turn.body);
  live.setStatus("L'agent travaille…");

  const es = new EventSource(`/api/conversations/${convId}/stream`);
  state.stream = es;
  es.onmessage = async (msg) => {
    const ev = JSON.parse(msg.data);
    if (ev.type === "run_start") return;
    if (ev.type === "file_changed") return onFileChanged(ev.path);
    if (ev.type === "idle" || ev.type === "done" || ev.type === "error") {
      if (ev.type === "error") live.handle(ev);
      es.close();
      state.stream = null;
      setRunning(false);
      await loadConversations();
      if (state.conv?.id === convId) {
        const fresh = await api(`/api/conversations/${convId}`);
        const errorNode = ev.type === "error" ? el("p", { class: "notice error" }, icon("alert"), ev.text) : null;
        state.conv = fresh;
        renderUsage();
        renderTranscript();
        if (errorNode) $("#thread").append(errorNode), scrollToEnd(true);
      }
      refreshWorkspace();
      return;
    }
    live.handle(ev);
  };
  es.onerror = () => {
    // Connexion perdue : EventSource réessaie seul ; si le serveur a fermé le flux, on recharge.
    if (es.readyState === EventSource.CLOSED) {
      state.stream = null;
      setRunning(false);
      openConversation(convId);
    }
  };
}

function closeStream() {
  state.stream?.close();
  state.stream = null;
}

function setRunning(running) {
  $("#send").hidden = running;
  $("#stop").hidden = !running;
  $("#input").disabled = false;
}

async function send(text) {
  text = text.trim();
  if (!text || state.stream) return;
  try {
    if (!state.conv) {
      const conv = await api("/api/conversations", { method: "POST", body: { projectId: state.projectId, agentId: state.draftAgentId } });
      state.conv = { ...conv, items: [], running: false };
      history.replaceState(null, "", `#${conv.id}`);
      $("#thread").replaceChildren();
      renderTopbar();
      $("#conv-delete").hidden = false;
      showExport(conv.id);
    }
    $("#input").value = "";
    autosize();
    $(".empty-state", $("#thread"))?.remove();
    $("#thread").append(userBubble(text));
    await api(`/api/conversations/${state.conv.id}/messages`, { method: "POST", body: { text } });
    attachStream(state.conv.id);
    loadConversations();
  } catch (err) {
    $("#thread").append(el("p", { class: "notice error" }, icon("alert"), err.message));
    setRunning(false);
  }
}

let stickToBottom = true;
function scrollToEnd(force = false) {
  const t = $("#thread");
  if (force || stickToBottom) t.scrollTop = t.scrollHeight;
}

/* ==========================================================================
   Espace de travail : fichiers, aperçu, images
   ========================================================================== */
const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

let refreshTimer;
function onFileChanged(path) {
  state.freshFiles.add(path);
  if (/\.html?$/i.test(path)) state.previewPath = path;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refreshWorkspace({ reloadPreview: true }), 500);
}

async function refreshWorkspace({ reloadPreview = false } = {}) {
  if (!state.projectId) return;
  const [files, images] = await Promise.all([api(`/api/projects/${state.projectId}/files`), api(`/api/projects/${state.projectId}/images`)]);
  state.files = files;
  renderTree();
  renderGallery(images);
  renderPreviewSelect(reloadPreview);
  if (state.openFile && state.freshFiles.has(state.openFile)) showFile(state.openFile, { keepTab: true });
}

function renderTree() {
  const tree = $("#tree");
  if (state.files.length === 0) return tree.replaceChildren(el("p", { class: "conv-empty" }, "Workspace vide."));
  tree.replaceChildren(
    ...state.files.map((f) => {
      const depth = f.path.split("/").length - 1;
      const name = f.path.split("/").pop();
      if (f.type === "dir") return el("div", { class: "tree-item dir", style: { paddingLeft: `${6 + depth * 14}px` } }, icon("folder"), name);
      return el(
        "button",
        { class: `tree-item${state.freshFiles.has(f.path) ? " fresh" : ""}`, style: { paddingLeft: `${6 + depth * 14}px` }, "aria-current": String(state.openFile === f.path), title: f.path, onclick: () => showFile(f.path, { keepTab: true }) },
        icon(/\.(png|jpe?g|webp|gif|svg)$/i.test(name) ? "image" : "file"),
        name,
      );
    }),
  );
}

async function showFile(path, { keepTab = false } = {}) {
  state.openFile = path;
  if (!keepTab) selectTab("files");
  openPanelOnMobile();
  renderTree();
  const viewer = $("#viewer");
  const url = `${project().preview}${encodePath(path)}`;
  const head = el(
    "div",
    { class: "viewer-head" },
    el("span", { title: path }, path),
    /\.html?$/i.test(path) ? el("button", { class: "btn", onclick: () => { state.previewPath = path; renderPreviewSelect(true); selectTab("preview"); } }, "Aperçu") : null,
    el("a", { class: "icon-btn", href: url, target: "_blank", rel: "noopener", "aria-label": "Ouvrir le fichier" }, icon("external")),
  );
  if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path)) {
    viewer.replaceChildren(head, el("img", { src: `${url}?v=${Date.now()}`, alt: path }));
    return;
  }
  try {
    const text = await api(`/api/projects/${state.projectId}/file?path=${encodeURIComponent(path)}`);
    const code = el("pre", { class: "code" });
    for (const line of String(text).split("\n")) code.append(el("span", { class: "ln" }, line || " "));
    viewer.replaceChildren(head, code);
  } catch (err) {
    viewer.replaceChildren(head, el("div", { class: "empty-state" }, el("p", {}, err.message)));
  }
}

function renderPreviewSelect(reload) {
  const pages = state.files.filter((f) => f.type === "file" && /\.html?$/i.test(f.path) && !f.path.startsWith(".")).map((f) => f.path);
  if (!pages.includes(state.previewPath)) state.previewPath = pages.includes("index.html") ? "index.html" : pages[0] || "";
  const select = $("#preview-path");
  select.replaceChildren(...pages.map((p) => el("option", { value: p, selected: p === state.previewPath }, p)));
  $("#preview-empty").hidden = Boolean(state.previewPath);
  const frame = $("#preview-frame");
  if (!state.previewPath) {
    frame.removeAttribute("src");
    return;
  }
  const url = `${project().preview}${encodePath(state.previewPath)}`;
  $("#preview-open").href = url;
  if (reload || frame.dataset.path !== state.previewPath || frame.dataset.project !== state.projectId) {
    frame.dataset.path = state.previewPath;
    frame.dataset.project = state.projectId;
    frame.src = `${url}?v=${Date.now()}`;
  }
}

function renderGallery(images) {
  const g = $("#gallery");
  if (images.length === 0) {
    g.replaceChildren(el("div", { class: "empty-state", style: { gridColumn: "1 / -1" } }, el("p", { class: "empty-title" }, "Aucune image générée"), el("p", {}, "Demandez un visuel à l'agent Design 2D ou Front-end.")));
    return;
  }
  g.replaceChildren(
    ...images.map((img) => {
      const src = `${project().preview}${encodePath(img.path)}`;
      return el("figure", { class: "shot" }, el("button", { onclick: () => lightbox(src, img.prompt), "aria-label": "Agrandir" }, el("img", { src, alt: img.prompt, loading: "lazy" })), el("figcaption", { title: img.prompt }, img.prompt));
    }),
  );
}

function lightbox(src, alt) {
  const d = el("dialog", { class: "lightbox", onclick: () => d.close(), onclose: () => d.remove() }, el("img", { src, alt }));
  document.body.append(d);
  d.showModal();
}

function selectTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
  document.querySelectorAll(".tabpanel").forEach((p) => (p.hidden = p.dataset.panel !== name));
}

function openPanelOnMobile() {
  const app = $(".app");
  app.classList.remove("panel-hidden");
  if (matchMedia("(max-width: 900px)").matches) app.classList.add("panel-open");
}

/* ==========================================================================
   Interactions
   ========================================================================== */
function autosize() {
  const t = $("#input");
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, innerHeight * 0.4)}px`;
}

function bindUi() {
  $("#project-select").onchange = (e) => switchProject(e.target.value);
  $("#project-new").onclick = async () => {
    const name = prompt("Nom du nouveau projet :", "Nouveau projet");
    if (!name) return;
    const p = await api("/api/projects", { method: "POST", body: { name } });
    state.projects.push(p);
    renderProjects();
    await switchProject(p.id);
  };
  $("#conv-search").addEventListener("input", onSearchInput);
  $("#conv-search").addEventListener("keydown", (e) => {
    if (e.key === "Escape") clearSearch(), renderConversations();
  });
  $("#conv-new").onclick = () => {
    showWelcome();
    $(".app").classList.remove("sidebar-open");
    $("#input").focus();
  };
  $("#conv-delete").onclick = async () => {
    if (!state.conv || !confirm("Supprimer cette conversation (et ses sous-tâches) ? Les fichiers du projet sont conservés.")) return;
    await api(`/api/conversations/${state.conv.id}`, { method: "DELETE" });
    await loadConversations();
    showWelcome();
  };

  $("#composer").onsubmit = (e) => {
    e.preventDefault();
    send($("#input").value);
  };
  $("#input").addEventListener("input", autosize);
  $("#input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send($("#input").value);
    }
  });
  $("#stop").onclick = () => state.conv && api(`/api/conversations/${state.conv.id}/stop`, { method: "POST" });

  $("#thread").addEventListener("scroll", () => {
    const t = $("#thread");
    stickToBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 80;
  });

  document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => selectTab(t.dataset.tab)));
  $("#preview-path").onchange = (e) => {
    state.previewPath = e.target.value;
    renderPreviewSelect(true);
  };
  $("#preview-reload").onclick = () => renderPreviewSelect(true);

  const app = $(".app");
  if (safeStorage("get", "hub.panel") === "hidden") app.classList.add("panel-hidden");
  $("#toggle-panel").onclick = () => {
    if (matchMedia("(max-width: 900px)").matches) return app.classList.toggle("panel-open"), app.classList.remove("panel-hidden");
    app.classList.toggle("panel-hidden");
    safeStorage("set", "hub.panel", app.classList.contains("panel-hidden") ? "hidden" : "shown");
  };
  $("#panel-close").onclick = () => app.classList.remove("panel-open");
  $("#toggle-sidebar").onclick = () => app.classList.toggle("sidebar-open");
  $("#main").addEventListener("click", (e) => {
    if (app.classList.contains("sidebar-open") && !e.target.closest("#toggle-sidebar")) app.classList.remove("sidebar-open");
  });
}

boot().catch((err) => {
  $("#thread").replaceChildren(el("div", { class: "empty-state" }, el("p", { class: "empty-title" }, "Impossible de joindre le hub"), el("p", {}, err.message)));
});
