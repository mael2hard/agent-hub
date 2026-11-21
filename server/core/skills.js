import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { parseFrontmatter } from "./frontmatter.js";

/**
 * Registre des skills (format Agent Skills : un dossier par skill contenant SKILL.md,
 * plus d'éventuels fichiers de référence / templates).
 *
 * Les agents voient la liste (nom + description) dans leur prompt système et chargent
 * le contenu complet à la demande via l'outil `load_skill` (divulgation progressive).
 */
class SkillRegistry {
  /** @type {Map<string, {name:string, description:string, dir:string, body:string, files:string[]}>} */
  skills = new Map();

  async load() {
    this.skills.clear();
    const entries = await fs.readdir(config.dirs.skills, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(config.dirs.skills, entry.name);
      const raw = await fs.readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => null);
      if (!raw) continue;
      const { data, body } = parseFrontmatter(raw);
      const files = (await listFiles(dir)).filter((f) => f !== "SKILL.md" && !/LICENSE/i.test(f));
      this.skills.set(entry.name, {
        name: entry.name,
        description: String(data.description || "").trim(),
        dir,
        body,
        files,
      });
    }
    return this;
  }

  get(name) {
    return this.skills.get(name);
  }

  list() {
    return [...this.skills.values()].map(({ name, description, files }) => ({ name, description, files }));
  }

  /** Lit un fichier annexe d'un skill, en refusant toute sortie du dossier du skill. */
  async readFile(name, relPath) {
    const skill = this.get(name);
    if (!skill) throw new Error(`Skill inconnu : ${name}`);
    const target = path.resolve(skill.dir, relPath);
    if (!target.startsWith(skill.dir + path.sep)) throw new Error("Chemin hors du skill refusé");
    return fs.readFile(target, "utf8");
  }
}

async function listFiles(dir, prefix = "") {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(path.join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out;
}

export const skills = new SkillRegistry();
