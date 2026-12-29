import express from "express";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { execFile } from "node:child_process";
import { config, ROOT } from "./config.js";
import { agents } from "./core/agents.js";
import { skills } from "./core/skills.js";
import * as store from "./core/store.js";
import { startRun, stopRun, subscribe, isRunning } from "./core/runs.js";
import { toTranscript } from "./core/transcript.js";
import { previewPath, checkPreviewKey } from "./core/preview.js";
import { safePath, walk } from "./tools/workspace.js";
import { imageProvider } from "./tools/images.js";
import { closeBrowserSession } from "./tools/browser.js";
import { startMockApi } from "./demo/mock-api.js";
import { conversationMarkdown, writeProjectZip, searchConversations, slug } from "./core/export.js";

// Mode démo : la fausse API doit être prête avant le premier appel d'agent.
if (config.demo) {
  process.env.ANTHROPIC_BASE_URL = await startMockApi();
  process.env.ANTHROPIC_API_KEY = "demo";
  delete process.env.ANTHROPIC_AUTH_TOKEN;
}

await Promise.all([agents.load(), skills.load(), store.initStore()]);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", /^(false|0|no|off)$/i.test(config.trustProxy) ? false : config.trustProxy);
app.use(express.json({ limit: "2mb" }));

/* ---------------- Authentification (optionnelle) ---------------- */
const COOKIE = "hub_token";
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function readCookie(req, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || "");
  return m ? decodeURIComponent(m[1]) : "";
}
function authorized(req) {
  if (!config.token) return true;
  const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return safeEqual(bearer, config.token) || safeEqual(readCookie(req, COOKIE), config.token);
}

// Anti-force brute : 10 essais ratés par adresse IP et par quart d'heure.
const LOGIN_WINDOW_MS = 15 * 60_000, LOGIN_MAX_FAILS = 10;
const loginFails = new Map(); // ip -> { count, until }
function loginBlocked(ip) {
  const entry = loginFails.get(ip);
  if (entry && entry.until < Date.now()) loginFails.delete(ip);
  return (loginFails.get(ip)?.count || 0) >= LOGIN_MAX_FAILS;
}
function loginFailed(ip) {
  const entry = loginFails.get(ip) || { count: 0, until: Date.now() + LOGIN_WINDOW_MS };
  entry.count++;
  loginFails.set(ip, entry);
  if (loginFails.size > 10_000) loginFails.delete(loginFails.keys().next().value);
}

app.post("/api/login", (req, res) => {
  if (!config.token) return res.json({ ok: true });
  if (loginBlocked(req.ip)) return res.status(429).json({ error: "Trop d'essais. Réessayez dans un quart d'heure." });
  if (!safeEqual(req.body?.token || "", config.token)) {
    loginFailed(req.ip);
    return res.status(401).json({ error: "Jeton invalide" });
  }
  loginFails.delete(req.ip);
  // « Secure » dès que la page est servie en HTTPS (directement ou derrière un tunnel).
  const secure = req.secure ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(config.token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}`);
  res.json({ ok: true });
});

app.use("/api", (req, res, next) => (authorized(req) ? next() : res.status(401).json({ error: "auth_required" })));

/* ---------------- API ---------------- */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function projectOr404(req, res) {
  const project = store.isValidId(req.params.id) ? await store.getProject(req.params.id) : null;
  if (!project) res.status(404).json({ error: "Projet introuvable" });
  return project;
}
async function convOr404(req, res) {
  const conv = store.isValidId(req.params.id) ? await store.getConversation(req.params.id) : null;
  if (!conv) res.status(404).json({ error: "Conversation introuvable" });
  return conv;
}

let browserCheck;
const browserAvailable = () =>
  (browserCheck ??= new Promise((resolve) => execFile(config.browser.bin, ["--version"], (err, out) => resolve(err ? null : out.trim()))));

app.get("/api/status", h(async (_req, res) => {
  res.json({
    demo: config.demo,
    apiKey: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    model: config.defaultModel,
    imageProvider: imageProvider(),
    shell: config.shell.enabled,
    browser: await browserAvailable(),
    agents: agents.list().length,
    skills: skills.list().length,
  });
}));

app.get("/api/agents", (_req, res) => res.json(agents.publicList()));
app.get("/api/skills", (_req, res) => res.json(skills.list()));
app.post("/api/reload", h(async (_req, res) => {
  await Promise.all([agents.load(), skills.load()]);
  res.json({ agents: agents.list().length, skills: skills.list().length });
}));

app.get("/api/projects", h(async (_req, res) => {
  const projects = await store.listProjects();
  res.json(projects.map((p) => ({ ...p, preview: previewPath(p.id) })));
}));
app.post("/api/projects", h(async (req, res) => {
  const p = await store.createProject(String(req.body?.name || "Nouveau projet").trim());
  res.status(201).json({ ...p, preview: previewPath(p.id) });
}));
app.patch("/api/projects/:id", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  res.json(await store.renameProject(req.params.id, String(req.body?.name || "").trim() || "Projet"));
}));

app.get("/api/projects/:id/conversations", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  const list = await store.listConversations(req.params.id);
  res.json(list.map((c) => ({ ...c, running: isRunning(c.id) })));
}));

app.get("/api/projects/:id/files", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  res.json(await walk(store.workspaceDir(req.params.id)));
}));

app.get("/api/projects/:id/file", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  const file = await safePath(store.workspaceDir(req.params.id), String(req.query.path || ""));
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) return res.status(404).json({ error: "Fichier introuvable" });
  if (st.size > 1_000_000) return res.status(413).json({ error: "Fichier trop volumineux pour l'éditeur" });
  res.type("text/plain; charset=utf-8").send(await fs.readFile(file, "utf8"));
}));

app.get("/api/projects/:id/images", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  const dir = path.join(store.workspaceDir(req.params.id), "images");
  const files = (await fs.readdir(dir).catch(() => [])).filter((f) => /\.(png|jpe?g|webp|svg)$/i.test(f));
  const out = await Promise.all(files.map(async (f) => {
    const meta = JSON.parse(await fs.readFile(path.join(dir, f + ".json"), "utf8").catch(() => "{}"));
    const st = await fs.stat(path.join(dir, f));
    return { path: `images/${f}`, prompt: meta.prompt || "", provider: meta.provider || "", createdAt: meta.createdAt || st.mtimeMs };
  }));
  res.json(out.sort((a, b) => b.createdAt - a.createdAt));
}));

app.get("/api/projects/:id/search", h(async (req, res) => {
  if (!(await projectOr404(req, res))) return;
  const q = String(req.query.q || "").slice(0, 200);
  const results = await searchConversations(req.params.id, q);
  res.json(results.map((r) => ({ ...r, running: isRunning(r.id) })));
}));

/** Téléchargement : en-tête Content-Disposition compatible avec les noms accentués. */
function attachment(res, name) {
  const ext = path.extname(name);
  const utf8 = encodeURIComponent(name).replace(/['()*!]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  res.setHeader("Content-Disposition", `attachment; filename="${slug(path.basename(name, ext))}${ext}"; filename*=UTF-8''${utf8}`);
}
const agentName = (id) => agents.get(id)?.name || id;

app.get("/api/projects/:id/export.zip", h(async (req, res) => {
  const project = await projectOr404(req, res);
  if (!project) return;
  res.type("application/zip");
  attachment(res, `${project.name}.zip`);
  await writeProjectZip(project, agentName, res);
}));

app.get("/api/conversations/:id/export.md", h(async (req, res) => {
  const conv = await convOr404(req, res);
  if (!conv) return;
  res.type("text/markdown; charset=utf-8");
  attachment(res, `${conv.title}.md`);
  res.send(conversationMarkdown(conv, agentName(conv.agentId)));
}));

app.post("/api/conversations", h(async (req, res) => {
  const { projectId, agentId } = req.body || {};
  if (!store.isValidId(projectId) || !(await store.getProject(projectId))) return res.status(400).json({ error: "Projet invalide" });
  if (!agents.get(agentId)) return res.status(400).json({ error: "Agent invalide" });
  res.status(201).json(await store.createConversation({ projectId, agentId }));
}));

app.get("/api/conversations/:id", h(async (req, res) => {
  const conv = await convOr404(req, res);
  if (!conv) return;
  const { messages, ...meta } = conv;
  res.json({ ...meta, running: isRunning(conv.id), items: toTranscript(conv) });
}));

app.delete("/api/conversations/:id", h(async (req, res) => {
  const conv = await convOr404(req, res);
  if (!conv) return;
  stopRun(conv.id);
  const children = (await store.listConversations(conv.projectId)).filter((c) => c.parentId === conv.id);
  for (const c of [conv, ...children]) {
    await store.deleteConversation(c.id);
    closeBrowserSession(c.id).catch(() => {});
  }
  res.json({ ok: true });
}));

app.post("/api/conversations/:id/messages", h(async (req, res) => {
  const conv = await convOr404(req, res);
  if (!conv) return;
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "Message vide" });
  const project = await store.getProject(conv.projectId);
  startRun({ conv, project, text });
  res.status(202).json({ ok: true });
}));

app.post("/api/conversations/:id/stop", (req, res) => res.json({ stopped: stopRun(req.params.id) }));

/** Flux SSE du tour en cours (relecture + direct). */
app.get("/api/conversations/:id/stream", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const unsubscribe = subscribe(req.params.id, (ev) => {
    if (ev === null) return res.end();
    send(ev);
  });
  if (!unsubscribe) {
    send({ type: "idle" });
    return res.end();
  }
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  req.on("close", () => {
    clearInterval(ping);
    unsubscribe();
  });
});

/* ---------------- Aperçu isolé des workspaces ---------------- */
app.use("/preview/:key/:projectId", (req, res, next) => {
  const { key, projectId } = req.params;
  if (!store.isValidId(projectId) || !checkPreviewKey(key, projectId)) return res.status(404).send("Aperçu introuvable");
  // Le code produit par les agents s'exécute dans une origine opaque : il ne peut ni lire
  // les cookies du hub ni appeler son API. CORS ouvert pour que les modules ES relatifs se chargent.
  res.setHeader("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  express.static(store.workspaceDir(projectId), { dotfiles: "allow", index: ["index.html"] })(req, res, next);
});

/* ---------------- Interface ---------------- */
const vendor = (pkgFile) => path.join(ROOT, "node_modules", pkgFile);
app.get("/vendor/marked.js", (_req, res) => res.sendFile(vendor("marked/lib/marked.esm.js")));
app.get("/vendor/purify.js", (_req, res) => res.sendFile(vendor("dompurify/dist/purify.es.mjs")));
// Bibliothèques créatives servies localement aux pages d'aperçu (origine opaque → CORS ouvert).
const cors = (_req, res, next) => (res.setHeader("Access-Control-Allow-Origin", "*"), next());
app.use("/vendor/three", cors, express.static(vendor("three"), { maxAge: "7d" }));
app.get("/vendor/p5.min.js", cors, (_req, res) => res.sendFile(vendor("p5/lib/p5.min.js")));
app.use(express.static(config.dirs.public, { index: "index.html" }));

app.use((err, _req, res, _next) => {
  // Erreur au milieu d'une réponse déjà commencée (ex. téléchargement interrompu) : on coupe.
  if (res.headersSent) return res.destroy();
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Erreur interne" });
});

app.listen(config.port, config.host, () => {
  const url = `http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port}`;
  console.log(`\n  Agent Hub prêt → ${url}`);
  console.log(`  ${agents.list().length} agents · ${skills.list().length} skills · images : ${imageProvider()} · shell : ${config.shell.enabled ? "activé" : "désactivé"}`);
  if (config.demo) console.log("  ▶  MODE DÉMO : réponses simulées, aucun appel à l'API Claude, aucun coût.");
  else if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) console.log("  ⚠  ANTHROPIC_API_KEY absente : copiez .env.example vers .env et renseignez-la.");
  const exposed = config.host !== "127.0.0.1" && config.host !== "localhost";
  if (exposed) {
    // Dans Docker, les adresses du conteneur ne servent à rien : on n'affiche que celles de la machine.
    const inDocker = existsSync("/.dockerenv");
    const lan = inDocker ? [] : Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal);
    for (const i of lan) console.log(`  Sur le réseau (téléphone…) → http://${i.address}:${config.port}`);
    if (!config.token) console.log("  ⚠  Hub exposé sur le réseau sans HUB_TOKEN : définissez-en un.");
  }
  if (config.token && config.token.length < 16) console.log("  ⚠  HUB_TOKEN trop court : utilisez au moins 16 caractères aléatoires (voir README).");
  console.log("");
});
