import crypto from "node:crypto";
import { config, localBaseUrl } from "../config.js";

/**
 * Les fichiers d'un projet sont servis sous /preview/<clé>/<projectId>/…
 * La clé (HMAC du jeton du hub) est dans le CHEMIN : les ressources relatives (CSS, JS, images)
 * en héritent automatiquement, même depuis une page à origine isolée (sandbox) qui n'envoie pas de cookie.
 */
const secret = () => config.token || "agent-hub-open";

export const previewKey = (projectId) =>
  crypto.createHmac("sha256", secret()).update(projectId).digest("hex").slice(0, 20);

export const previewPath = (projectId) => `/preview/${previewKey(projectId)}/${projectId}/`;
export const previewUrl = (projectId) => `${localBaseUrl()}${previewPath(projectId)}`;

export function checkPreviewKey(key, projectId) {
  const expected = Buffer.from(previewKey(projectId));
  const given = Buffer.from(String(key));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
