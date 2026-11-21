import { z } from "zod";
import { workspaceTools } from "./workspace.js";
import { browserTool } from "./browser.js";
import { imageTool } from "./images.js";
import { shellTool } from "./shell.js";
import { skillTools } from "./skills.js";
import { agents } from "../core/agents.js";
import { config } from "../config.js";

const delegateTool = {
  name: "delegate",
  description:
    "Confie une sous-tâche à un agent spécialiste du hub. Il travaille dans le même workspace et te renvoie son compte rendu final. " +
    "Donne-lui un brief autonome et complet : objectif, contraintes, fichiers concernés, critères de réussite. Tu peux lancer plusieurs délégations en parallèle si elles sont indépendantes.",
  schema: z.object({
    agent: z.string().describe("Identifiant de l'agent spécialiste"),
    task: z.string().min(10).describe("Brief complet et autonome"),
  }),
  async run({ agent, task }, ctx) {
    if (!ctx.agent.delegates.includes(agent)) {
      throw new Error(`Délégation vers « ${agent} » non autorisée. Agents disponibles : ${ctx.agent.delegates.join(", ")}`);
    }
    if (!agents.get(agent)) throw new Error(`Agent inconnu : ${agent}`);
    return ctx.runSubAgent(agent, task);
  },
};

/** Tous les outils connus, par nom. Un agent n'obtient que ceux listés dans son champ `tools`. */
const ALL = Object.fromEntries(
  [...workspaceTools, browserTool, imageTool, shellTool, ...skillTools, delegateTool].map((t) => [t.name, t]),
);

/** Groupes pratiques utilisables dans le frontmatter des agents. */
const GROUPS = {
  files: ["list_files", "read_file", "write_file", "edit_file"],
  skills: ["load_skill", "read_skill_file"],
};

export function toolsFor(agent) {
  const names = new Set();
  for (const n of agent.tools) for (const x of GROUPS[n] || [n]) names.add(x);
  if (agent.skills.length || agent.preload.length) GROUPS.skills.forEach((x) => names.add(x));
  if (agent.delegates.length) names.add("delegate");
  // Inutile de proposer un outil que le hub refusera : le prompt système indique déjà que le terminal est désactivé.
  if (!config.shell.enabled) names.delete("run_command");
  return [...names].map((n) => {
    const t = ALL[n];
    if (!t) throw new Error(`Outil inconnu « ${n} » dans l'agent ${agent.id}`);
    return t;
  });
}

/** Définitions envoyées à l'API Claude (schéma JSON dérivé du schéma zod, unique source de vérité). */
export function apiToolDefs(tools) {
  return tools.map((t) => {
    const { $schema, ...input_schema } = z.toJSONSchema(t.schema, { io: "input" });
    return { name: t.name, description: t.description, input_schema, eager_input_streaming: true };
  });
}
