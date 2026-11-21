import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { parseFrontmatter } from "./frontmatter.js";

/**
 * Un agent = un fichier `agents/<id>.md` :
 *   - en-tête YAML : name, role, color, model, effort, tools, skills, preload, delegates, starters
 *   - corps Markdown : les instructions (prompt système) de l'agent
 *
 * Ajouter un agent = déposer un fichier ; aucun code à modifier.
 */
class AgentRegistry {
  /** @type {Map<string, any>} */
  agents = new Map();

  async load() {
    this.agents.clear();
    const files = (await fs.readdir(config.dirs.agents).catch(() => [])).filter((f) => f.endsWith(".md")).sort();
    for (const file of files) {
      const id = path.basename(file, ".md");
      const { data, body } = parseFrontmatter(await fs.readFile(path.join(config.dirs.agents, file), "utf8"));
      this.agents.set(id, {
        id,
        name: data.name || id,
        role: data.role || "",
        color: data.color || "#8b8bff",
        glyph: data.glyph || (data.name || id).slice(0, 2).toUpperCase(),
        model: data.model || config.defaultModel,
        effort: data.effort || "high",
        order: Number(data.order ?? 100),
        tools: arr(data.tools),
        skills: arr(data.skills),
        preload: arr(data.preload),
        delegates: arr(data.delegates),
        starters: arr(data.starters),
        instructions: body,
      });
    }
    return this;
  }

  get(id) {
    return this.agents.get(id);
  }

  list() {
    return [...this.agents.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  /** Version publique (sans le prompt complet) pour l'interface. */
  publicList() {
    return this.list().map(({ instructions, ...rest }) => rest);
  }
}

const arr = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);

export const agents = new AgentRegistry();
