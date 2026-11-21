import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";

/**
 * Pont vers la CLI agent-browser (https://github.com/vercel-labs/agent-browser).
 * Chaque conversation a sa propre session de navigateur (`--session hub-<id>`), donc
 * cookies, onglets et refs @eN sont isolés entre agents.
 * Le mode d'emploi complet est le skill `agent-browser` (préchargé chez l'agent Automatisation).
 */
const COMMANDS = [
  "open", "snapshot", "click", "dblclick", "fill", "type", "press", "select", "check", "uncheck",
  "hover", "focus", "scroll", "scrollintoview", "drag", "upload", "wait", "get", "read", "find",
  "eval", "back", "forward", "reload", "tab", "frame", "dialog", "screenshot", "set", "is", "console", "errors", "state", "close",
];
const MAX_OUT = 40_000;

export function runAgentBrowser(args, { timeoutMs = config.browser.timeoutMs, signal } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      config.browser.bin,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal, env: browserEnv() },
      (err, stdout, stderr) => {
        const out = `${stdout || ""}${stderr ? `\n${stderr}` : ""}`.trim();
        if (err && err.code === "ENOENT") {
          resolve({ ok: false, out: "agent-browser n'est pas installé. Lancez : npm i -g agent-browser && agent-browser install" });
        } else resolve({ ok: !err, out: out || (err ? String(err.message) : "✓") });
      },
    );
    child.stdin?.end();
  });
}

function browserEnv() {
  const env = { ...process.env };
  if (config.browser.executablePath) env.AGENT_BROWSER_EXECUTABLE_PATH = config.browser.executablePath;
  return env;
}

export const sessionName = (convId) => `hub-${convId}`;

function globalFlags(ctx) {
  const flags = ["--session", sessionName(ctx.conv.id)];
  if (config.browser.executablePath) flags.push("--executable-path", config.browser.executablePath);
  if (config.browser.allowedDomains) flags.push("--allowed-domains", config.browser.allowedDomains);
  return flags;
}

export const browserTool = {
  name: "browser",
  description: [
    "Pilote un vrai navigateur Chrome via la CLI agent-browser (une session isolée par conversation).",
    "Boucle de base : open <url> → snapshot -i (refs @eN) → click/fill @eN → re-snapshot après chaque changement de page.",
    "Préfère snapshot à screenshot ; screenshot renvoie l'image pour une vérification visuelle (rendu, canvas, 3D).",
    "Les fichiers du workspace sont visibles via l'URL d'aperçu du projet donnée dans tes instructions (Contexte d'exécution).",
    "Exemples : {command:'open', args:['https://example.com']} · {command:'snapshot', args:['-i']} · {command:'fill', args:['@e3','bonjour']} · {command:'wait', args:['--text','Succès']}",
  ].join("\n"),
  schema: z.object({
    command: z.enum(COMMANDS).describe("Sous-commande agent-browser"),
    args: z.array(z.string()).default([]).describe("Arguments de la sous-commande, un élément par argument (pas de guillemets shell)"),
  }),
  async run({ command, args }, ctx) {
    const finalArgs = [...args];

    if (command === "screenshot") {
      const dir = path.join(ctx.workspace, ".screens");
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `shot-${Date.now()}.png`);
      const flags = finalArgs.filter((a) => a.startsWith("--"));
      const res = await runAgentBrowser([...globalFlags(ctx), "screenshot", ...flags, file], { signal: ctx.signal });
      if (!res.ok) throw new Error(res.out);
      const data = (await fs.readFile(file)).toString("base64");
      return [
        { type: "text", text: `Capture enregistrée : .screens/${path.basename(file)}` },
        { type: "image", source: { type: "base64", media_type: "image/png", data } },
      ];
    }

    const res = await runAgentBrowser([...globalFlags(ctx), command, ...finalArgs], { signal: ctx.signal });
    const out = res.out.length > MAX_OUT ? res.out.slice(0, MAX_OUT) + "\n…[sortie tronquée]" : res.out;
    if (!res.ok) throw new Error(out);
    return out;
  },
};

/** Ferme la session navigateur d'une conversation (appelé à la suppression). */
export async function closeBrowserSession(convId) {
  await runAgentBrowser(["--session", sessionName(convId), "close"], { timeoutMs: 15_000 });
}
