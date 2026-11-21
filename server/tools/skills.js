import { z } from "zod";
import { skills } from "../core/skills.js";

/** Outils de divulgation progressive des skills : l'agent charge le savoir-faire seulement quand il en a besoin. */
export const skillTools = [
  {
    name: "load_skill",
    description:
      "Charge les instructions complètes d'un skill de ta liste « Skills disponibles ». Fais-le AVANT d'attaquer une tâche que ce skill couvre, puis suis-le.",
    schema: z.object({ name: z.string() }),
    async run({ name }, ctx) {
      if (!ctx.agent.skills.includes(name) && !ctx.agent.preload.includes(name)) {
        throw new Error(`Le skill « ${name} » n'est pas attribué à cet agent. Skills disponibles : ${ctx.agent.skills.join(", ")}`);
      }
      const skill = skills.get(name);
      if (!skill) throw new Error(`Skill introuvable : ${name}`);
      const files = skill.files.length ? `\n\n---\nFichiers annexes (lisibles avec read_skill_file) :\n${skill.files.map((f) => `- ${f}`).join("\n")}` : "";
      return `# Skill : ${name}\n\n${skill.body}${files}`;
    },
  },
  {
    name: "read_skill_file",
    description: "Lit un fichier annexe d'un skill (référence, template), par ex. references/command.md ou templates/viewer.html.",
    schema: z.object({ name: z.string(), path: z.string() }),
    async run({ name, path }, ctx) {
      if (!ctx.agent.skills.includes(name) && !ctx.agent.preload.includes(name)) throw new Error(`Skill non attribué : ${name}`);
      return skills.readFile(name, path);
    },
  },
];
