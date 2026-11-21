import { summarizeInput } from "./runner.js";

/**
 * Convertit l'historique API (source de vérité) en éléments d'affichage pour l'interface.
 * Rien n'est dupliqué sur disque : la transcription est recalculée à la lecture.
 */
export function toTranscript(conv) {
  const items = [];
  const tools = new Map();

  for (const msg of conv.messages) {
    const blocks = typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : msg.content;
    if (msg.role === "user") {
      for (const b of blocks) {
        if (b.type === "text") items.push({ kind: "user", text: b.text });
        else if (b.type === "tool_result") {
          const item = tools.get(b.tool_use_id);
          if (!item) continue;
          const text = typeof b.content === "string" ? b.content : (b.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
          item.ok = !b.is_error;
          item.summary = text.replace(/\s+/g, " ").slice(0, 300);
          const img = /Image enregistrée : (\S+)/.exec(text) || /Capture enregistrée : (\S+)/.exec(text);
          if (img) item.image = img[1];
          const sub = /\(conversation (cnv_[a-f0-9]{12})\)/.exec(text);
          if (sub) item.subConvId = sub[1];
          if (item.name === "delegate" && !b.is_error) item.report = text.replace(/^Compte rendu de .*?:\n\n/, "");
        }
      }
    } else {
      for (const b of blocks) {
        if (b.type === "text" && b.text.trim()) items.push({ kind: "assistant", text: b.text });
        else if (b.type === "thinking" && b.thinking?.trim()) items.push({ kind: "thinking", text: b.thinking });
        else if (b.type === "tool_use") {
          const item = { kind: "tool", id: b.id, name: b.name, input: safeSummary(b.name, b.input) };
          tools.set(b.id, item);
          items.push(item);
        } else if (b.type === "fallback") items.push({ kind: "notice", text: `Relais automatique : ${b.from?.model} → ${b.to?.model}` });
      }
    }
  }
  return items;
}

function safeSummary(name, input) {
  try {
    return summarizeInput(name, input || {});
  } catch {
    return "";
  }
}
