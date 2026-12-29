import fs from "node:fs/promises";
import path from "node:path";
import * as store from "./store.js";
import { toTranscript } from "./transcript.js";
import { ZipWriter } from "./zip.js";
import { walk } from "../tools/workspace.js";

const MAX_FILE = 50 * 1024 * 1024;

/** Conversation → Markdown lisible (messages, outils utilisés, comptes rendus de sous-tâches). */
export function conversationMarkdown(conv, agentName) {
  const date = (ms) => new Date(ms).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
  const lines = [`# ${conv.title}`, "", `Agent : **${agentName}** · créée le ${date(conv.createdAt)} · mise à jour le ${date(conv.updatedAt)}`, ""];
  let speaker = "";
  for (const item of toTranscript(conv)) {
    const who = item.kind === "user" ? "Vous" : agentName;
    if (item.kind !== "notice" && who !== speaker) {
      lines.push(`## ${who}`, "");
      speaker = who;
    }
    if (item.kind === "user" || item.kind === "assistant") lines.push(item.text.trim(), "");
    else if (item.kind === "tool") {
      const status = item.ok === false ? "échec" : "ok";
      lines.push(`- \`${item.name}\` ${item.input ? `· ${oneLine(item.input)} ` : ""}→ ${status}${item.summary && item.name !== "delegate" ? ` : ${oneLine(item.summary).slice(0, 160)}` : ""}`);
      if (item.report) lines.push("", ...item.report.trim().split("\n").map((l) => `> ${l}`));
      lines.push("");
    } else if (item.kind === "notice") lines.push(`*${item.text}*`, "");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();

/** Nom de fichier sûr et lisible. */
export function slug(name, fallback = "export") {
  const s = String(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return s || fallback;
}

/** Archive ZIP d'un projet : fichiers du workspace + conversations en Markdown. */
export async function writeProjectZip(project, agentName, out) {
  const zip = new ZipWriter(out);
  const ws = store.workspaceDir(project.id);
  const root = slug(project.name, "projet");
  for (const f of await walk(ws)) {
    if (f.type !== "file" || f.size > MAX_FILE) continue;
    const data = await fs.readFile(path.join(ws, f.path)).catch(() => null);
    if (data) await zip.add(`${root}/${f.path}`, data, f.mtime);
  }
  const used = new Set();
  for (const meta of await store.listConversations(project.id)) {
    const conv = await store.getConversation(meta.id);
    if (!conv) continue;
    let name = `${slug(conv.title, "conversation")}`;
    for (let i = 2; used.has(name); i++) name = `${slug(conv.title, "conversation")}-${i}`;
    used.add(name);
    await zip.add(`${root}/_conversations/${name}.md`, Buffer.from(conversationMarkdown(conv, agentName(conv.agentId))), conv.updatedAt);
  }
  await zip.end();
}

/** Recherche plein texte (sans accents ni casse) dans les titres et messages d'un projet. */
export async function searchConversations(projectId, query, limit = 30) {
  const norm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = norm(query).trim();
  if (q.length < 2) return [];
  const results = [];
  for (const meta of await store.listConversations(projectId)) {
    const conv = await store.getConversation(meta.id);
    if (!conv) continue;
    let snippet = "";
    let hits = norm(conv.title).includes(q) ? 1 : 0;
    for (const text of messageTexts(conv)) {
      const i = norm(text).indexOf(q);
      if (i === -1) continue;
      hits++;
      // La normalisation peut changer la longueur du texte : on retrouve la position dans l'original.
      if (!snippet) snippet = excerpt(text, approxIndex(text, i), q.length);
    }
    if (hits) results.push({ ...meta, snippet, hits });
    if (results.length >= limit) break;
  }
  return results;
}

function* messageTexts(conv) {
  for (const m of conv.messages) {
    if (typeof m.content === "string") yield m.content;
    else for (const b of m.content) if (b.type === "text" && b.text) yield b.text;
  }
}

/** Convertit une position dans le texte normalisé en position dans le texte d'origine. */
function approxIndex(text, normIndex) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    if (n >= normIndex) return i;
    n += text[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").length;
  }
  return text.length;
}

function excerpt(text, at, len) {
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + len + 80);
  // Extrait en texte brut : on retire la mise en forme Markdown la plus visible.
  const plain = oneLine(text.slice(start, end)).replace(/\*\*|__|`+|^#+\s*|^>\s*/g, "").replace(/\s#+\s/g, " ");
  return (start > 0 ? "…" : "") + plain + (end < text.length ? "…" : "");
}
