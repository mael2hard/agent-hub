import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../config.js";

/**
 * Persistance simple en fichiers JSON (aucune base de données à installer).
 *   data/projects.json             -> liste des projets
 *   data/conversations/<id>.json   -> une conversation (messages API conservés tels quels)
 *   workspaces/<projectId>/        -> fichiers produits par les agents du projet
 */
const convDir = () => path.join(config.dirs.data, "conversations");
const projectsFile = () => path.join(config.dirs.data, "projects.json");

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
const ID_RE = /^[a-z]+_[a-f0-9]{12}$/;
export const isValidId = (id) => typeof id === "string" && ID_RE.test(id);

// Écritures atomiques et sérialisées par fichier.
const queues = new Map();
function writeJson(file, value) {
  const prev = queues.get(file) || Promise.resolve();
  const next = prev.then(async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await fs.rename(tmp, file);
  });
  queues.set(file, next.catch(() => {}));
  return next;
}
async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

export async function initStore() {
  await fs.mkdir(convDir(), { recursive: true });
  await fs.mkdir(config.dirs.workspaces, { recursive: true });
  if ((await listProjects()).length === 0) await createProject("Mon premier projet");
}

/* ---------- Projets ---------- */

export const listProjects = () => readJson(projectsFile(), []);

export async function createProject(name) {
  const projects = await listProjects();
  const project = { id: newId("prj"), name: String(name).slice(0, 80) || "Projet", createdAt: Date.now() };
  projects.push(project);
  await writeJson(projectsFile(), projects);
  await fs.mkdir(workspaceDir(project.id), { recursive: true });
  return project;
}

export async function renameProject(id, name) {
  const projects = await listProjects();
  const p = projects.find((x) => x.id === id);
  if (!p) return null;
  p.name = String(name).slice(0, 80);
  await writeJson(projectsFile(), projects);
  return p;
}

export async function getProject(id) {
  return (await listProjects()).find((p) => p.id === id) || null;
}

export function workspaceDir(projectId) {
  if (!isValidId(projectId)) throw new Error("Identifiant de projet invalide");
  return path.join(config.dirs.workspaces, projectId);
}

/* ---------- Conversations ---------- */

const convFile = (id) => {
  if (!isValidId(id)) throw new Error("Identifiant de conversation invalide");
  return path.join(convDir(), `${id}.json`);
};

export async function createConversation({ projectId, agentId, title, parentId = null }) {
  const now = Date.now();
  const conv = {
    id: newId("cnv"),
    projectId,
    agentId,
    parentId,
    title: title || "Nouvelle conversation",
    createdAt: now,
    updatedAt: now,
    usage: { input: 0, output: 0, cacheRead: 0 },
    messages: [],
  };
  await writeJson(convFile(conv.id), conv);
  return conv;
}

export const getConversation = (id) => readJson(convFile(id), null);

export async function saveConversation(conv) {
  conv.updatedAt = Date.now();
  await writeJson(convFile(conv.id), conv);
}

export async function deleteConversation(id) {
  await fs.rm(convFile(id), { force: true });
}

export async function listConversations(projectId) {
  const files = await fs.readdir(convDir()).catch(() => []);
  const out = [];
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    const c = await readJson(path.join(convDir(), f), null);
    if (!c || c.projectId !== projectId) continue;
    out.push({
      id: c.id,
      agentId: c.agentId,
      parentId: c.parentId,
      title: c.title,
      updatedAt: c.updatedAt,
      createdAt: c.createdAt,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
