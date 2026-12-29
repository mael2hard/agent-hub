// Test de bout en bout : lance le hub en mode démo (fausse API, aucune clé),
// fait travailler toute l'équipe via l'Orchestrateur et vérifie le résultat.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "jeton-de-test-0123456789abcdef";
let server, base, dataDir, cookie = "";

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });

async function api(p, { method = "GET", body, auth = true } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(auth && cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
const json = async (p, opts) => {
  const res = await api(p, opts);
  assert.ok(res.ok, `${opts?.method || "GET"} ${p} → ${res.status}`);
  return res.json();
};

/** Lit le flux SSE jusqu'à la fin du tour ; renvoie les événements reçus. */
async function waitForRun(convId, timeoutMs = 90_000) {
  const res = await api(`/api/conversations/${convId}/stream`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i;
    while ((i = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      const ev = JSON.parse(line.slice(6));
      events.push(ev);
      if (!ev.sub && ["done", "error", "idle"].includes(ev.type)) {
        await reader.cancel();
        return events;
      }
    }
  }
  throw new Error("Le tour ne s'est pas terminé à temps");
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hub-e2e-"));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["server/index.js", "--demo"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", HUB_TOKEN: TOKEN, HUB_DATA_DIR: dataDir, ENABLE_SHELL: "false", IMAGE_PROVIDER: "pollinations" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    if (log.includes("Agent Hub prêt")) return;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Le serveur n'a pas démarré :\n${log}`);
});

after(async () => {
  server?.kill();
  await fs.rm(dataDir, { recursive: true, force: true });
});

test("authentification : jeton exigé, cookie posé à la connexion", async () => {
  assert.equal((await api("/api/status", { auth: false })).status, 401);
  assert.equal((await api("/api/login", { method: "POST", body: { token: "mauvais" }, auth: false })).status, 401);
  const res = await api("/api/login", { method: "POST", body: { token: TOKEN }, auth: false });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(setCookie, /Secure/, "pas de Secure en HTTP simple");
  cookie = setCookie.split(";")[0];
  // Derrière un tunnel HTTPS local (Cloudflare, Tailscale…), le cookie devient « Secure ».
  const viaTunnel = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-proto": "https" }, body: JSON.stringify({ token: TOKEN }) });
  assert.match(viaTunnel.headers.get("set-cookie"), /; Secure/);
  const status = await json("/api/status");
  assert.equal(status.demo, true);
  assert.equal(status.agents, 7);
});

test("l'Orchestrateur fait travailler toute l'équipe (démo)", async () => {
  const [project] = await json("/api/projects");
  const conv = await json("/api/conversations", { method: "POST", body: { projectId: project.id, agentId: "orchestrator" } });
  assert.equal((await api(`/api/conversations/${conv.id}/messages`, { method: "POST", body: { text: "Fais-moi une landing page" } })).status, 202);

  const events = await waitForRun(conv.id);
  assert.equal(events.at(-1).type, "done", JSON.stringify(events.at(-1)));
  const delegated = new Set(events.filter((e) => e.type === "tool_start" && e.name === "delegate" && !e.sub).map((e) => e.input));
  assert.ok(delegated.size >= 4, `délégations : ${[...delegated].join(" | ")}`);

  // Les fichiers produits par les quatre spécialistes sont là.
  const files = (await json(`/api/projects/${project.id}/files`)).map((f) => f.path);
  for (const f of ["design/logo.svg", "design/brand.md", "index.html", "styles.css", "app.js", "seo/audit.md", "qa/rapport.md"]) assert.ok(files.includes(f), `${f} manquant`);

  // L'agent Rédaction & SEO a bien corrigé les balises de la page du Front-end.
  const html = await (await api(`/api/projects/${project.id}/file?path=index.html`)).text();
  assert.match(html, /<title>Café de spécialité torréfié à Lille \| Brûlerie Nord<\/title>/);
  assert.match(html, /application\/ld\+json/);

  // Les sous-tâches sont des conversations à part, rattachées à la conversation parente.
  const convs = await json(`/api/projects/${project.id}/conversations`);
  const children = convs.filter((c) => c.parentId === conv.id).map((c) => c.agentId).sort();
  assert.deepEqual(children, ["browser", "design-2d", "frontend", "writer"]);

  // Aperçu isolé : servi avec la clé, refusé sans.
  const page = await fetch(base + project.preview + "index.html");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /sandbox/);
  assert.equal((await fetch(`${base}/preview/mauvaisecle0000000000/${project.id}/index.html`)).status, 404);
});

test("recherche dans les conversations", async () => {
  const [project] = await json("/api/projects");
  const results = await json(`/api/projects/${project.id}/search?q=${encodeURIComponent("brulerie")}`);
  assert.ok(results.length >= 2, `${results.length} résultat(s)`);
  assert.ok(results.every((r) => r.snippet || r.title));
  assert.deepEqual(await json(`/api/projects/${project.id}/search?q=zzzintrouvable`), []);
});

test("export : projet en .zip et conversation en .md", async (t) => {
  const [project] = await json("/api/projects");
  const res = await api(`/api/projects/${project.id}/export.zip`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.match(res.headers.get("content-disposition"), /attachment; filename="mon-premier-projet\.zip"; filename\*=UTF-8''Mon%20premier%20projet\.zip/);
  const zipFile = path.join(dataDir, "export.zip");
  await fs.writeFile(zipFile, Buffer.from(await res.arrayBuffer()));

  const convs = await json(`/api/projects/${project.id}/conversations`);
  const root = convs.find((c) => !c.parentId);
  const md = await api(`/api/conversations/${root.id}/export.md`);
  assert.equal(md.status, 200);
  const text = await md.text();
  assert.match(text, /Agent : \*\*Orchestrateur\*\*/);
  assert.match(text, /`delegate`/);

  try {
    execFileSync("python3", ["--version"]);
  } catch {
    return t.skip("python3 absent : contenu de l'archive non vérifié");
  }
  const names = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('\\n'.join(z.namelist()))", zipFile], { encoding: "utf8" }).trim().split("\n");
  assert.ok(names.includes("mon-premier-projet/index.html"));
  assert.ok(names.includes("mon-premier-projet/seo/audit.md"));
  assert.ok(names.filter((n) => n.startsWith("mon-premier-projet/_conversations/")).length >= 5, names.join(", "));
});

test("connexion : blocage après 10 essais ratés", async () => {
  // En dernier : ce test bloque l'adresse 127.0.0.1 pour un quart d'heure.
  let last;
  for (let i = 0; i < 11; i++) last = await api("/api/login", { method: "POST", body: { token: `faux-${i}` }, auth: false });
  assert.equal(last.status, 429);
  assert.equal((await api("/api/login", { method: "POST", body: { token: TOKEN }, auth: false })).status, 429, "même le bon jeton attend la fin du blocage");
  assert.equal((await api("/api/status")).status, 200, "une session déjà ouverte n'est pas coupée");
});
