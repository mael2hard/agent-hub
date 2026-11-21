import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";
import { safePath } from "./workspace.js";

/**
 * Générateur d'images à fournisseurs interchangeables.
 *   - openai       : gpt-image-1 (qualité maximale, transparence) — nécessite OPENAI_API_KEY
 *   - pollinations : modèle Flux gratuit, sans clé — pratique pour prototyper
 * IMAGE_PROVIDER=auto choisit openai si une clé est présente, sinon pollinations.
 */
const SIZES = {
  square: { openai: "1024x1024", w: 1024, h: 1024 },
  landscape: { openai: "1536x1024", w: 1536, h: 1024 },
  portrait: { openai: "1024x1536", w: 1024, h: 1536 },
};

export function imageProvider() {
  const p = config.images.provider;
  if (p === "openai" || p === "pollinations") return p;
  return config.images.openaiKey ? "openai" : "pollinations";
}

async function generateOpenAI({ prompt, format, transparent, quality }, signal) {
  if (!config.images.openaiKey) throw new Error("OPENAI_API_KEY manquante pour le fournisseur openai");
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    signal,
    headers: { Authorization: `Bearer ${config.images.openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.images.openaiModel,
      prompt,
      size: SIZES[format].openai,
      quality,
      background: transparent ? "transparent" : "auto",
      output_format: "png",
      n: 1,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenAI images ${res.status} : ${json?.error?.message || res.statusText}`);
  return { buffer: Buffer.from(json.data[0].b64_json, "base64"), ext: "png", mime: "image/png" };
}

async function generatePollinations({ prompt, format, seed }, signal) {
  const { w, h } = SIZES[format];
  const url = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`);
  url.search = new URLSearchParams({ width: w, height: h, seed: String(seed ?? Math.floor(Math.random() * 1e9)), nologo: "true", model: "flux" });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Pollinations ${res.status} : ${res.statusText}`);
  const mime = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  return { buffer: Buffer.from(await res.arrayBuffer()), ext: mime === "image/png" ? "png" : "jpg", mime };
}

const slug = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";

export const imageTool = {
  name: "generate_image",
  description: [
    "Génère une image matricielle (illustration, photo, texture, concept art, visuel marketing) et l'enregistre dans le workspace (dossier images/).",
    "Écris un prompt riche et précis en anglais : sujet, composition, cadrage, éclairage, palette, matière, style, ambiance.",
    "Tu reçois l'image en retour : examine-la et régénère avec un prompt corrigé si elle ne répond pas au brief.",
    "Pour logos, icônes et visuels vectoriels nets, préfère écrire un SVG avec write_file.",
  ].join(" "),
  schema: z.object({
    prompt: z.string().min(3).describe("Prompt détaillé, en anglais de préférence"),
    name: z.string().optional().describe("Nom de fichier court sans extension, ex. hero-banner"),
    format: z.enum(["square", "landscape", "portrait"]).default("square"),
    transparent: z.boolean().default(false).describe("Fond transparent (fournisseur openai uniquement)"),
    quality: z.enum(["low", "medium", "high"]).default("high"),
    seed: z.number().int().optional().describe("Graine pour reproduire un résultat (pollinations)"),
  }),
  async run(input, ctx) {
    const provider = imageProvider();
    ctx.emit({ type: "status", text: `Génération d'image (${provider})…` });
    const img = provider === "openai" ? await generateOpenAI(input, ctx.signal) : await generatePollinations(input, ctx.signal);

    const rel = `images/${slug(input.name || input.prompt)}-${Date.now().toString(36)}.${img.ext}`;
    const file = await safePath(ctx.workspace, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, img.buffer);
    await fs.writeFile(file + ".json", JSON.stringify({ prompt: input.prompt, provider, format: input.format, createdAt: Date.now() }, null, 2));
    ctx.emit({ type: "file_changed", path: rel });
    ctx.emit({ type: "image", path: rel, prompt: input.prompt });

    const content = [{ type: "text", text: `Image enregistrée : ${rel} (${provider}, ${input.format}). Référence-la dans le HTML avec le chemin relatif "${rel}".` }];
    // L'agent voit son image pour s'auto-critiquer (limite API : ~5 Mo par image).
    if (img.buffer.length < 3_500_000) content.push({ type: "image", source: { type: "base64", media_type: img.mime, data: img.buffer.toString("base64") } });
    return content;
  },
};
