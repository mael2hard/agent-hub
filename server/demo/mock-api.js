import http from "node:http";
import { scenarioFor } from "./scenarios.js";

/**
 * Fausse Messages API (mode démo) : reproduit le format de streaming SSE de l'API Claude
 * pour que tout le hub (boucle d'agent, outils, délégation, interface) fonctionne sans clé.
 * Les réponses sont des scénarios écrits à l'avance (voir scenarios.js), pas un vrai modèle.
 */
let counter = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function streamMessage(res, blocks, stopReason) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const id = `msg_demo_${++counter}`;
  send("message_start", {
    message: { id, type: "message", role: "assistant", model: "demo", content: [], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } },
  });

  for (const [index, block] of blocks.entries()) {
    if (block.type === "thinking") {
      send("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      for (const chunk of chunks(block.text, 18)) {
        send("content_block_delta", { index, delta: { type: "thinking_delta", thinking: chunk } });
        await sleep(12);
      }
      send("content_block_delta", { index, delta: { type: "signature_delta", signature: "demo" } });
    } else if (block.type === "text") {
      send("content_block_start", { index, content_block: { type: "text", text: "" } });
      for (const chunk of chunks(block.text, 10)) {
        send("content_block_delta", { index, delta: { type: "text_delta", text: chunk } });
        await sleep(14);
      }
    } else {
      send("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_demo_${counter}_${index}`, name: block.name, input: {} } });
      for (const chunk of chunks(JSON.stringify(block.input), 400)) {
        send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: chunk } });
        await sleep(8);
      }
    }
    send("content_block_stop", { index });
    await sleep(120);
  }
  send("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 0 } });
  send("message_stop", {});
  res.end();
}

const chunks = (s, n) => s.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) || [""];

/** Démarre la fausse API sur un port libre de la boucle locale et renvoie son URL. */
export function startMockApi() {
  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const request = JSON.parse(body);
        const { blocks, stop } = scenarioFor(request);
        await streamMessage(res, blocks, stop);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: `Mode démo : ${err.message}` } }));
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
}
