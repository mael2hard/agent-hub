// Vérifie la cohérence du hub sans appeler l'API : agents, skills, outils, délégations.
// Usage : npm run check
import { agents } from "../server/core/agents.js";
import { skills } from "../server/core/skills.js";
import { toolsFor, apiToolDefs } from "../server/tools/index.js";

await Promise.all([agents.load(), skills.load()]);
const problems = [];

for (const agent of agents.list()) {
  for (const s of [...agent.skills, ...agent.preload]) if (!skills.get(s)) problems.push(`${agent.id} : skill introuvable « ${s} »`);
  for (const d of agent.delegates) if (!agents.get(d)) problems.push(`${agent.id} : agent délégué introuvable « ${d} »`);
  if (!["low", "medium", "high", "xhigh", "max"].includes(agent.effort)) problems.push(`${agent.id} : effort invalide « ${agent.effort} »`);
  if (!agent.instructions.trim()) problems.push(`${agent.id} : instructions vides`);
  try {
    const defs = apiToolDefs(toolsFor(agent));
    console.log(`✓ ${agent.id.padEnd(13)} ${defs.map((d) => d.name).join(", ")}`);
  } catch (err) {
    problems.push(`${agent.id} : ${err.message}`);
  }
}
for (const s of skills.list()) if (!s.description) problems.push(`skill ${s.name} : description manquante`);

console.log(`\n${agents.list().length} agents, ${skills.list().length} skills`);
if (problems.length) {
  console.error("\n✗ Problèmes :\n- " + problems.join("\n- "));
  process.exit(1);
}
console.log("✓ Configuration cohérente");
