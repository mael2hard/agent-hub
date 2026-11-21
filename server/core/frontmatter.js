import YAML from "yaml";

/** Sépare un fichier Markdown en { data, body } à partir d'un en-tête YAML `---`. */
export function parseFrontmatter(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) return { data: {}, body: source.trim() };
  return { data: YAML.parse(match[1]) ?? {}, body: match[2].trim() };
}
