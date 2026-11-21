import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const MAX_READ = 200_000;
const IGNORED = new Set(["node_modules", ".git", ".venv", "__pycache__", ".next", "dist", ".screens"]);

/** Résout un chemin relatif au workspace en refusant toute évasion (.., chemins absolus, liens). */
export async function safePath(workspace, rel) {
  const clean = String(rel || ".").replace(/^\/+/, "");
  const target = path.resolve(workspace, clean);
  if (target !== workspace && !target.startsWith(workspace + path.sep)) {
    throw new Error(`Chemin hors du workspace refusé : ${rel}`);
  }
  // Vérifie aussi le chemin réel du parent existant le plus proche (protection contre les liens symboliques).
  let probe = target;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      const realWs = await fs.realpath(workspace);
      if (real !== realWs && !real.startsWith(realWs + path.sep)) throw new Error(`Lien hors du workspace refusé : ${rel}`);
      break;
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return target;
}

export async function walk(dir, base = dir, depth = 0, out = []) {
  if (depth > 8 || out.length > 2000) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (IGNORED.has(e.name)) continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join("/");
    if (e.isDirectory()) {
      out.push({ path: rel, type: "dir" });
      await walk(full, base, depth + 1, out);
    } else if (e.isFile()) {
      const st = await fs.stat(full);
      out.push({ path: rel, type: "file", size: st.size, mtime: st.mtimeMs });
    }
  }
  return out;
}

export const workspaceTools = [
  {
    name: "list_files",
    description:
      "Liste les fichiers du workspace partagé du projet (tous les agents du projet y travaillent). Utilise-le avant de modifier un projet existant.",
    schema: z.object({
      path: z.string().optional().describe("Sous-dossier relatif (par défaut : racine)"),
    }),
    async run({ path: rel }, ctx) {
      const dir = await safePath(ctx.workspace, rel || ".");
      const items = await walk(dir, ctx.workspace);
      if (items.length === 0) return "(workspace vide)";
      return items.map((i) => (i.type === "dir" ? `${i.path}/` : `${i.path}  (${i.size} o)`)).join("\n");
    },
  },
  {
    name: "read_file",
    description: "Lit un fichier texte du workspace.",
    schema: z.object({ path: z.string().describe("Chemin relatif au workspace") }),
    async run({ path: rel }, ctx) {
      const file = await safePath(ctx.workspace, rel);
      const text = await fs.readFile(file, "utf8");
      return text.length > MAX_READ ? text.slice(0, MAX_READ) + `\n…[tronqué, ${text.length} caractères au total]` : text;
    },
  },
  {
    name: "write_file",
    description:
      "Crée ou remplace entièrement un fichier du workspace (les dossiers parents sont créés). Pour une petite modification d'un fichier existant, préfère edit_file.",
    schema: z.object({
      path: z.string().describe("Chemin relatif au workspace, ex. src/server.js"),
      content: z.string().describe("Contenu complet du fichier"),
    }),
    async run({ path: rel, content }, ctx) {
      const file = await safePath(ctx.workspace, rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
      ctx.emit({ type: "file_changed", path: rel });
      return `Fichier écrit : ${rel} (${Buffer.byteLength(content)} o)`;
    },
  },
  {
    name: "edit_file",
    description:
      "Remplace une portion exacte d'un fichier existant. old_text doit apparaître exactement une fois (inclure assez de contexte).",
    schema: z.object({
      path: z.string(),
      old_text: z.string().min(1),
      new_text: z.string(),
    }),
    async run({ path: rel, old_text, new_text }, ctx) {
      const file = await safePath(ctx.workspace, rel);
      const text = await fs.readFile(file, "utf8");
      const count = text.split(old_text).length - 1;
      if (count !== 1) throw new Error(`old_text trouvé ${count} fois dans ${rel} (il faut exactement 1)`);
      await fs.writeFile(file, text.replace(old_text, () => new_text));
      ctx.emit({ type: "file_changed", path: rel });
      return `Fichier modifié : ${rel}`;
    },
  },
];
