import { execFile } from "node:child_process";
import { z } from "zod";
import { config } from "../config.js";

const MAX_OUT = 30_000;

/**
 * Exécute une commande dans le workspace du projet (installation de dépendances, tests, build…).
 * DÉSACTIVÉ par défaut : la commande tourne avec les droits du serveur. Activez ENABLE_SHELL=true
 * uniquement sur une machine ou un conteneur dédié (voir README, section Sécurité).
 */
export const shellTool = {
  name: "run_command",
  description:
    "Exécute une commande bash dans le dossier du workspace (ex. `npm install`, `npm test`, `node --check src/app.js`, `python -m pytest`). " +
    "Les processus longs (serveurs) doivent être lancés avec un timeout ou en arrière-plan ; la commande est tuée après le délai. Renvoie code de sortie, stdout et stderr.",
  schema: z.object({
    command: z.string().min(1),
    timeout_seconds: z.number().int().min(1).max(600).optional(),
  }),
  run({ command, timeout_seconds }, ctx) {
    if (!config.shell.enabled) {
      throw new Error("L'exécution de commandes est désactivée sur ce hub (ENABLE_SHELL=false). Décris à l'utilisateur les commandes à lancer.");
    }
    const timeout = timeout_seconds ? timeout_seconds * 1000 : config.shell.timeoutMs;
    return new Promise((resolve) => {
      execFile("bash", ["-lc", command], { cwd: ctx.workspace, timeout, maxBuffer: 8 * 1024 * 1024, signal: ctx.signal }, (err, stdout, stderr) => {
        const code = err ? (err.killed ? "tué (délai dépassé)" : err.code ?? 1) : 0;
        const clip = (s) => (s.length > MAX_OUT ? "…" + s.slice(-MAX_OUT) : s);
        resolve(`code de sortie : ${code}\n--- stdout ---\n${clip(stdout || "")}\n--- stderr ---\n${clip(stderr || "")}`);
      });
    });
  },
};
