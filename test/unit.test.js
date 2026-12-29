// Tests unitaires : sécurité des chemins, aperçus signés, ZIP, recherche, export, démo.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Writable } from "node:stream";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "agent-hub-unit-"));
process.env.HUB_DATA_DIR = tmp; // avant tout import qui lit la configuration

const { safePath } = await import("../server/tools/workspace.js");
const { parseFrontmatter } = await import("../server/core/frontmatter.js");
const { previewKey, checkPreviewKey } = await import("../server/core/preview.js");
const { ZipWriter } = await import("../server/core/zip.js");
const store = await import("../server/core/store.js");
const { conversationMarkdown, searchConversations, slug } = await import("../server/core/export.js");
const { scenarioFor } = await import("../server/demo/scenarios.js");
const { agents } = await import("../server/core/agents.js");

before(() => store.initStore());
after(() => fs.rm(tmp, { recursive: true, force: true }));

test("safePath refuse toute sortie du workspace", async () => {
  const ws = path.join(tmp, "ws");
  await fs.mkdir(path.join(ws, "src"), { recursive: true });
  assert.equal(await safePath(ws, "src/app.js"), path.join(ws, "src/app.js"));
  assert.equal(await safePath(ws, "/src/app.js"), path.join(ws, "src/app.js"), "un / initial reste dans le workspace");
  await assert.rejects(safePath(ws, "../secret.txt"), /hors du workspace/);
  await assert.rejects(safePath(ws, "src/../../etc/passwd"), /hors du workspace/);
  await fs.symlink(os.tmpdir(), path.join(ws, "lien"));
  await assert.rejects(safePath(ws, "lien/fichier.txt"), /Lien hors du workspace/);
});

test("frontmatter : en-tête YAML et corps", () => {
  const { data, body } = parseFrontmatter("---\nname: Test\ntools: [files]\n---\n\nCorps **markdown**\n");
  assert.deepEqual(data, { name: "Test", tools: ["files"] });
  assert.equal(body, "Corps **markdown**");
  assert.deepEqual(parseFrontmatter("pas d'en-tête").data, {});
});

test("clé d'aperçu : propre à chaque projet, comparée sans fuite", () => {
  const a = previewKey("prj_aaaaaaaaaaaa");
  assert.equal(a.length, 20);
  assert.notEqual(a, previewKey("prj_bbbbbbbbbbbb"));
  assert.ok(checkPreviewKey(a, "prj_aaaaaaaaaaaa"));
  assert.ok(!checkPreviewKey(a, "prj_bbbbbbbbbbbb"));
  assert.ok(!checkPreviewKey("court", "prj_aaaaaaaaaaaa"));
});

test("ZipWriter produit une archive valide (noms accentués, fichiers compressés ou stockés)", async (t) => {
  const chunks = [];
  const sink = new Writable({ write: (c, _e, cb) => (chunks.push(c), cb()) });
  const zip = new ZipWriter(sink);
  await zip.add("projet/index.html", Buffer.from("<h1>Bonjour</h1>\n".repeat(200)));
  await zip.add("projet/données/café.txt", Buffer.from("é"));
  await zip.add("projet/aléatoire.bin", Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 7919) % 256)));
  await zip.end();
  const file = path.join(tmp, "test.zip");
  await fs.writeFile(file, Buffer.concat(chunks));

  let python = true;
  try {
    execFileSync("python3", ["--version"]);
  } catch {
    python = false;
  }
  if (!python) return t.skip("python3 absent : vérification externe de l'archive ignorée");
  const out = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('\\n'.join(z.namelist()));print(z.read('projet/données/café.txt').decode())", file], { encoding: "utf8" });
  assert.deepEqual(out.trim().split("\n"), ["projet/index.html", "projet/données/café.txt", "projet/aléatoire.bin", "é"]);
});

test("slug : noms de fichiers sûrs", () => {
  assert.equal(slug("Brûlerie Nord — Landing page !"), "brulerie-nord-landing-page");
  assert.equal(slug("../../etc/passwd"), "etc-passwd");
  assert.equal(slug("***", "projet"), "projet");
});

test("recherche : sans accents ni casse, avec extrait", async () => {
  const project = await store.createProject("Recherche");
  const conv = await store.createConversation({ projectId: project.id, agentId: "frontend", title: "Landing page" });
  conv.messages = [
    { role: "user", content: [{ type: "text", text: "Crée la page du torréfacteur." }] },
    { role: "assistant", content: [{ type: "text", text: "Voici la page de la Brûlerie Nord, avec un hero et trois cafés." }] },
  ];
  await store.saveConversation(conv);
  await store.createConversation({ projectId: project.id, agentId: "backend", title: "API" });

  const hits = await searchConversations(project.id, "BRULERIE");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, conv.id);
  assert.match(hits[0].snippet, /Brûlerie Nord/);
  assert.equal((await searchConversations(project.id, "landing")).length, 1, "le titre compte aussi");
  assert.equal((await searchConversations(project.id, "x")).length, 0, "requête trop courte");
  assert.equal((await searchConversations(project.id, "introuvable")).length, 0);
});

test("export Markdown d'une conversation", () => {
  const conv = {
    title: "Logo",
    createdAt: Date.UTC(2026, 0, 1),
    updatedAt: Date.UTC(2026, 0, 2),
    messages: [
      { role: "user", content: [{ type: "text", text: "Fais un logo." }] },
      { role: "assistant", content: [{ type: "text", text: "Je m'y mets." }, { type: "tool_use", id: "t1", name: "write_file", input: { path: "logo.svg", content: "<svg/>" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Fichier écrit : logo.svg (6 o)" }] },
      { role: "assistant", content: [{ type: "text", text: "Logo livré." }] },
    ],
  };
  const md = conversationMarkdown(conv, "Design 2D");
  assert.match(md, /^# Logo/);
  assert.match(md, /## Vous\n\nFais un logo\./);
  assert.match(md, /## Design 2D\n\nJe m'y mets\./);
  assert.match(md, /`write_file` · logo\.svg → ok/);
  assert.match(md, /Logo livré\./);
});

test("mode démo : chaque agent a un scénario", async () => {
  await agents.load();
  for (const agent of agents.list()) {
    const reply = scenarioFor({ system: `Tu es l'agent « ${agent.name} ».\nAperçu web du workspace : http://x/preview/k/p/<chemin>`, messages: [{ role: "user", content: "test" }] });
    assert.ok(reply.blocks.length > 0, agent.id);
    assert.ok(!/n'a pas de scénario/.test(JSON.stringify(reply.blocks)), `${agent.name} retombe sur le scénario générique`);
  }
});
