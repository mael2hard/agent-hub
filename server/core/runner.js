import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { previewUrl } from "./preview.js";
import { agents } from "./agents.js";
import { skills } from "./skills.js";
import { createConversation, saveConversation, workspaceDir } from "./store.js";
import { toolsFor, apiToolDefs } from "../tools/index.js";
import { imageProvider } from "../tools/images.js";

let client;
const anthropic = () => (client ??= new Anthropic());

const MAX_DEPTH = 1; // un orchestrateur peut déléguer, un spécialiste ne re-délègue pas

/* ------------------------------------------------------------------ */
/* Prompt système : stable d'un tour à l'autre pour profiter du cache. */
/* ------------------------------------------------------------------ */
function buildSystem(agent, project, depth) {
  const parts = [agent.instructions];

  const previewBase = previewUrl(project.id);
  parts.push(
    [
      "# Contexte d'exécution",
      `Tu es l'agent « ${agent.name} » d'Agent Hub, une plateforme qui réunit plusieurs agents spécialisés autour d'un même projet.`,
      `Projet : « ${project.name} ». Tous les agents de ce projet partagent le même workspace (dossier de fichiers) : relis l'existant avant de le modifier.`,
      `Aperçu web du workspace : ${previewBase}<chemin> (ex. ${previewBase}index.html). L'utilisateur voit ces fichiers dans le panneau Aperçu du hub.`,
      `Exécution de commandes : ${config.shell.enabled ? "activée (outil run_command, dans le workspace)" : "désactivée sur ce hub — n'essaie pas de lancer de commandes ; indique-les à l'utilisateur"}.`,
      `Générateur d'images : fournisseur « ${imageProvider()} ».`,
      "Bibliothèques servies localement par le hub (fonctionnent hors ligne, à préférer aux CDN) : Three.js r170 via l'import map `{\"three\": \"/vendor/three/build/three.module.js\", \"three/addons/\": \"/vendor/three/examples/jsm/\"}` et p5.js 1.11 via `<script src=\"/vendor/p5.min.js\">`.",
      depth > 0
        ? "Tu as été mandaté par l'agent Orchestrateur : réalise la tâche de bout en bout sans poser de question, puis termine par un compte rendu concis (ce qui a été fait, fichiers créés/modifiés, points d'attention)."
        : "Réponds en français, de façon claire et structurée. Termine chaque tâche par un court récapitulatif des fichiers créés ou modifiés.",
    ].join("\n"),
  );

  const preload = agent.preload.map((n) => skills.get(n)).filter(Boolean);
  for (const s of preload) parts.push(`# Skill préchargé : ${s.name}\n\n${s.body}`);

  const available = agent.skills.map((n) => skills.get(n)).filter(Boolean);
  if (available.length) {
    parts.push(
      "# Skills disponibles\nCharge un skill avec `load_skill` avant une tâche qu'il couvre.\n" +
        available.map((s) => `- **${s.name}** : ${s.description}`).join("\n"),
    );
  }

  if (depth < MAX_DEPTH && agent.delegates.length) {
    const team = agent.delegates
      .map((id) => agents.get(id))
      .filter(Boolean)
      .map((a) => `- \`${a.id}\` — ${a.name} : ${a.role}`);
    parts.push(`# Équipe disponible (outil delegate)\n${team.join("\n")}`);
  }
  return parts.join("\n\n");
}

/* ------------------------------------------------------------------ */
/* Boucle d'agent                                                       */
/* ------------------------------------------------------------------ */

/**
 * Exécute un tour utilisateur complet : appels modèle en streaming + exécution des outils,
 * jusqu'à la réponse finale. Les événements sont transmis à `emit` (relayés en SSE à l'interface).
 */
export async function runAgent({ conv, project, userText, emit, signal, depth = 0, rootConvId = conv.id }) {
  const agent = agents.get(conv.agentId);
  if (!agent) throw new Error(`Agent introuvable : ${conv.agentId}`);

  let tools = toolsFor(agent);
  if (depth >= MAX_DEPTH) tools = tools.filter((t) => t.name !== "delegate");
  const toolDefs = apiToolDefs(tools);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const system = buildSystem(agent, project, depth);
  const workspace = workspaceDir(project.id);

  appendUser(conv, [{ type: "text", text: userText }]);
  if (conv.messages.length === 1) conv.title = userText.replace(/\s+/g, " ").slice(0, 70);
  await saveConversation(conv);

  const ctx = {
    agent,
    conv,
    project,
    workspace,
    signal,
    rootConvId,
    emit,
    runSubAgent: (agentId, task) => runSubAgent({ parent: conv, project, agentId, task, emit, signal, depth, rootConvId }),
  };

  let lastText = "";
  for (let turn = 0; turn < config.maxTurns; turn++) {
    const message = await streamTurn({ agent, system, toolDefs, conv, emit, signal });
    conv.messages.push({ role: "assistant", content: message.content });
    addUsage(conv, message.usage);
    await saveConversation(conv);

    const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    if (text) lastText = text;

    if (message.stop_reason === "refusal") {
      emit({ type: "notice", level: "warn", text: "Le modèle a décliné cette demande (refus de sécurité). Reformulez la demande." });
      break;
    }
    if (message.stop_reason === "pause_turn") continue;

    const toolUses = message.content.filter((b) => b.type === "tool_use");
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      // Une entrée d'outil tronquée peut paraître valide : on ne l'exécute jamais.
      appendUser(conv, toolUses.map((t) => errorResult(t.id, "Entrée tronquée (max_tokens). Découpe le travail en fichiers plus petits.")));
      await saveConversation(conv);
      continue;
    }

    // Outils exécutés en parallèle ; tous les résultats repartent dans UN seul message utilisateur.
    const results = await Promise.all(toolUses.map((use) => executeTool(use, byName, ctx)));
    appendUser(conv, results);
    await saveConversation(conv);
    if (signal?.aborted) break;
  }
  return lastText;
}

async function streamTurn({ agent, system, toolDefs, conv, emit, signal }) {
  for (let attempt = 0; ; attempt++) {
    const stream = anthropic().beta.messages.stream(
      {
        model: agent.model,
        max_tokens: 64000,
        system,
        tools: toolDefs,
        messages: conv.messages,
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: agent.effort },
        cache_control: { type: "ephemeral" },
        // Repli automatique côté serveur si le modèle décline (routage par catégorie de refus).
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { signal },
    );

    try {
      for await (const ev of stream) {
        if (ev.type === "content_block_start") {
          const b = ev.content_block;
          if (b.type === "thinking") emit({ type: "thinking_start" });
          else if (b.type === "text") emit({ type: "text_start" });
          else if (b.type === "tool_use") emit({ type: "tool_pending", id: b.id, name: b.name });
          else if (b.type === "fallback") emit({ type: "notice", level: "info", text: `Relais automatique : ${b.from?.model} → ${b.to?.model}` });
        } else if (ev.type === "content_block_delta") {
          if (ev.delta.type === "text_delta") emit({ type: "text", text: ev.delta.text });
          else if (ev.delta.type === "thinking_delta") emit({ type: "thinking", text: ev.delta.thinking });
        }
      }
      return await stream.finalMessage();
    } catch (err) {
      // Erreurs API (auth, quota, 4xx/5xx déjà retentées par le SDK) et annulation : on remonte.
      if (err instanceof Anthropic.APIError || signal?.aborted || attempt >= 2) throw err;
      // JSON d'outil illisible ou connexion coupée en plein flux : on relance le tour.
      emit({ type: "notice", level: "info", text: "Flux interrompu, nouvelle tentative…" });
    }
  }
}

async function executeTool(use, byName, ctx) {
  const tool = byName.get(use.name);
  if (!tool) return errorResult(use.id, `Outil inconnu : ${use.name}`);

  // Avec eager_input_streaming, l'API ne valide plus l'entrée : on la valide nous-mêmes.
  const parsed = tool.schema.safeParse(use.input ?? {});
  if (!parsed.success) {
    ctx.emit({ type: "tool_end", id: use.id, name: use.name, ok: false, summary: "entrée invalide" });
    return errorResult(use.id, `Entrée invalide pour ${use.name} : ${parsed.error.message}`);
  }

  ctx.emit({ type: "tool_start", id: use.id, name: use.name, input: summarizeInput(use.name, parsed.data) });
  const started = Date.now();
  try {
    if (ctx.signal?.aborted) throw new Error("Interrompu par l'utilisateur");
    const out = await tool.run(parsed.data, ctx);
    const content = typeof out === "string" ? out : out;
    ctx.emit({ type: "tool_end", id: use.id, name: use.name, ok: true, ms: Date.now() - started, summary: summarizeOutput(content) });
    return { type: "tool_result", tool_use_id: use.id, content };
  } catch (err) {
    const msg = ctx.signal?.aborted ? "Interrompu par l'utilisateur" : String(err?.message || err);
    ctx.emit({ type: "tool_end", id: use.id, name: use.name, ok: false, ms: Date.now() - started, summary: msg.slice(0, 300) });
    return errorResult(use.id, msg);
  }
}

async function runSubAgent({ parent, project, agentId, task, emit, signal, depth, rootConvId }) {
  const sub = await createConversation({ projectId: project.id, agentId, parentId: parent.id, title: task.slice(0, 70) });
  const subAgent = agents.get(agentId);
  const tag = { convId: sub.id, agentId, agentName: subAgent.name };
  emit({ type: "delegate_start", ...tag, task });
  const subEmit = (ev) => emit({ ...ev, sub: tag });
  try {
    const report = await runAgent({ conv: sub, project, userText: task, emit: subEmit, signal, depth: depth + 1, rootConvId });
    emit({ type: "delegate_end", ...tag, ok: true });
    return `Compte rendu de ${subAgent.name} (conversation ${sub.id}) :\n\n${report || "(aucun texte final)"}`;
  } catch (err) {
    emit({ type: "delegate_end", ...tag, ok: false });
    throw err;
  }
}

/* ------------------------------------------------------------------ */

function appendUser(conv, blocks) {
  const last = conv.messages.at(-1);
  // Deux messages utilisateur consécutifs (ex. après une erreur) : on fusionne pour garder un historique valide.
  if (last?.role === "user") {
    const prev = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
    // Les tool_result doivent rester en tête du message.
    last.content = [...prev, ...blocks].sort((a, b) => (b.type === "tool_result") - (a.type === "tool_result"));
  } else conv.messages.push({ role: "user", content: blocks });
}

const errorResult = (id, text) => ({ type: "tool_result", tool_use_id: id, is_error: true, content: text });

function addUsage(conv, u) {
  if (!u) return;
  conv.usage ??= { input: 0, output: 0, cacheRead: 0 };
  conv.usage.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  conv.usage.cacheRead += u.cache_read_input_tokens || 0;
  conv.usage.output += u.output_tokens || 0;
}

export function summarizeInput(name, input) {
  switch (name) {
    case "write_file":
    case "edit_file":
    case "read_file":
      return input.path;
    case "list_files":
      return input.path || ".";
    case "browser":
      return [input.command, ...(input.args || [])].join(" ").slice(0, 200);
    case "generate_image":
      return input.prompt.slice(0, 160);
    case "run_command":
      return input.command.slice(0, 200);
    case "load_skill":
      return input.name;
    case "read_skill_file":
      return `${input.name}/${input.path}`;
    case "delegate":
      return `${input.agent} — ${input.task.slice(0, 140)}`;
    default:
      return JSON.stringify(input).slice(0, 200);
  }
}

function summarizeOutput(content) {
  const text = typeof content === "string" ? content : content.filter((c) => c.type === "text").map((c) => c.text).join(" ");
  return text.replace(/\s+/g, " ").slice(0, 300);
}
