import { runAgent } from "./runner.js";
import Anthropic from "@anthropic-ai/sdk";

/**
 * Exécutions en cours, une par conversation racine.
 * Le travail continue côté serveur même si l'onglet est fermé ; l'interface peut se
 * (re)brancher à tout moment sur le flux et reçoit la relecture des événements du tour.
 */
const runs = new Map();

export const isRunning = (convId) => runs.has(convId);

export function startRun({ conv, project, text }) {
  if (runs.has(conv.id)) throw Object.assign(new Error("Un tour est déjà en cours pour cette conversation"), { status: 409 });
  const run = { controller: new AbortController(), events: [], listeners: new Set(), done: false };
  runs.set(conv.id, run);

  const emit = (ev) => {
    const event = { ...ev, t: Date.now() };
    // On ne garde pas les deltas en mémoire au-delà d'un certain volume.
    if (run.events.length < 20_000) run.events.push(event);
    for (const l of run.listeners) l(event);
  };

  (async () => {
    emit({ type: "run_start", convId: conv.id });
    try {
      await runAgent({ conv, project, userText: text, emit, signal: run.controller.signal });
      emit({ type: "done" });
    } catch (err) {
      if (run.controller.signal.aborted) emit({ type: "done", stopped: true });
      else emit({ type: "error", text: describeError(err) });
    } finally {
      run.done = true;
      runs.delete(conv.id);
      for (const l of run.listeners) l(null);
    }
  })();
  return run;
}

export function stopRun(convId) {
  const run = runs.get(convId);
  if (!run) return false;
  run.controller.abort();
  return true;
}

/** Branche un auditeur : relit les événements passés puis suit le direct. Renvoie la fonction de débranchement. */
export function subscribe(convId, listener) {
  const run = runs.get(convId);
  if (!run) return null;
  for (const ev of run.events) listener(ev);
  run.listeners.add(listener);
  return () => run.listeners.delete(listener);
}

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "Clé API Anthropic invalide ou absente. Renseignez ANTHROPIC_API_KEY dans le fichier .env puis redémarrez le hub.";
  if (err instanceof Anthropic.RateLimitError) return "Limite de débit atteinte côté API. Réessayez dans un instant.";
  if (err instanceof Anthropic.APIError) return `Erreur API (${err.status ?? "réseau"}) : ${err.message}`;
  if (/credentials|apiKey|authToken/i.test(String(err?.message))) return "Aucune clé API Anthropic trouvée. Renseignez ANTHROPIC_API_KEY dans le fichier .env puis redémarrez le hub.";
  return String(err?.message || err);
}
