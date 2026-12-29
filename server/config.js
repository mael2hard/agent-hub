import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..");

const bool = (v, d = false) => (v === undefined || v === "" ? d : /^(1|true|yes|on)$/i.test(v));
const DEMO = process.argv.includes("--demo") || bool(process.env.HUB_DEMO, false);
// La démo a ses propres dossiers : elle ne touche jamais à vos vrais projets.
const suffix = DEMO ? "-demo" : "";
// HUB_DATA_DIR regroupe données et workspaces dans un autre dossier (utilisé par les tests).
const dataRoot = process.env.HUB_DATA_DIR ? path.resolve(process.env.HUB_DATA_DIR) : "";

export const config = {
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 4317),
  /** Jeton optionnel : s'il est défini, toutes les routes /api et /preview l'exigent. */
  token: process.env.HUB_TOKEN || "",
  /**
   * Proxys de confiance pour X-Forwarded-For / -Proto (réglage « trust proxy » d'Express).
   * « loopback » par défaut : un tunnel (Cloudflare, Tailscale Funnel…) ou un reverse proxy local
   * transmet l'IP réelle du visiteur et le HTTPS. Mettre « false » pour ne faire confiance à personne.
   */
  trustProxy: process.env.HUB_TRUST_PROXY || "loopback",

  /** Mode démo : fausse API intégrée, aucune clé requise (npm run demo, ou HUB_DEMO=true). */
  demo: DEMO,

  /** Modèle par défaut des agents (surchargeable agent par agent). */
  defaultModel: process.env.HUB_MODEL || "claude-opus-5-5",
  maxTurns: Number(process.env.HUB_MAX_TURNS || 40),

  dirs: {
    agents: path.join(ROOT, "agents"),
    skills: path.join(ROOT, "skills"),
    data: dataRoot ? path.join(dataRoot, "data") : path.join(ROOT, `data${suffix}`),
    workspaces: dataRoot
      ? path.join(dataRoot, "workspaces")
      : path.resolve((!DEMO && process.env.HUB_WORKSPACES) || path.join(ROOT, `workspaces${suffix}`)),
    public: path.join(ROOT, "public"),
  },

  shell: {
    /** Exécution de commandes dans le workspace : désactivée par défaut (voir README). */
    enabled: bool(process.env.ENABLE_SHELL, false),
    timeoutMs: Number(process.env.SHELL_TIMEOUT_MS || 120_000),
  },

  browser: {
    bin: process.env.AGENT_BROWSER_BIN || "agent-browser",
    executablePath: process.env.AGENT_BROWSER_EXECUTABLE_PATH || "",
    allowedDomains: process.env.BROWSER_ALLOWED_DOMAINS || "",
    timeoutMs: Number(process.env.BROWSER_TIMEOUT_MS || 60_000),
  },

  images: {
    /** auto | openai | pollinations */
    provider: (process.env.IMAGE_PROVIDER || "auto").toLowerCase(),
    openaiKey: process.env.OPENAI_API_KEY || "",
    openaiModel: process.env.OPENAI_IMAGE_MODEL || "gpt-image-1",
  },
};

/** URL publique (vue depuis la machine hôte) du serveur, utilisée par l'agent navigateur. */
export function localBaseUrl() {
  const host = config.host === "0.0.0.0" ? "127.0.0.1" : config.host;
  return `http://${host}:${config.port}`;
}
