# Provenance des skills

Les skills suivent le format ouvert [Agent Skills](https://www.skills.sh/) : un dossier par skill, un `SKILL.md` (en-tête YAML `name` / `description` + instructions) et d'éventuels fichiers annexes. Sélection faite pour la qualité, pas pour le nombre.

| Skill | Source | Licence | Utilisé par |
|---|---|---|---|
| `agent-browser` | `agent-browser skills get core --full` (vercel-labs/agent-browser v0.43.0) | Apache-2.0 | Automatisation (préchargé), Front-end |
| `dogfood` | `agent-browser skills get dogfood` (vercel-labs/agent-browser) | Apache-2.0 | Automatisation |
| `frontend-design` | anthropics/skills | voir `LICENSE.txt` | Front-end (préchargé), Design 2D |
| `canvas-design` | anthropics/skills | voir `LICENSE.txt` | Design 2D |
| `algorithmic-art` | anthropics/skills | voir `LICENSE.txt` | Design 2D |
| `web-design-guidelines` | vercel-labs/agent-skills (règles épinglées au commit 434b7f9, SHA-256 vérifié) | MIT (vercel-labs) | Front-end |
| `react-best-practices` | vercel-labs/agent-skills | MIT (déclaré dans `SKILL.md`) | Front-end |
| `copywriting` | coreyhaines31/marketingskills v2.4.1 (récupéré le 29/12/2026, SHA-256 du `SKILL.md` : `209ca5af…75a3c1`) | MIT (`LICENSE`) | Rédaction & SEO (préchargé) |
| `seo-audit` | coreyhaines31/marketingskills v2.3.1 (récupéré le 29/12/2026, SHA-256 du `SKILL.md` : `050b9f23…fcde`) | MIT (`LICENSE`) | Rédaction & SEO |
| `backend-engineering` | écrit pour Agent Hub | MIT | Back-end |
| `threejs-scenes` | écrit pour Agent Hub (template testé avec Three.js r170) | MIT | Design 3D |

## Mettre à jour un skill

```bash
# Skills Anthropic / Vercel : re-télécharger le SKILL.md depuis GitHub
curl -fsSL https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md -o skills/frontend-design/SKILL.md

# Skills agent-browser : régénérer depuis la CLI installée
agent-browser skills get core > skills/agent-browser/SKILL.md
agent-browser skills get core --full > skills/agent-browser/references/full.md
```

Puis bouton « recharger » : `curl -X POST http://127.0.0.1:4317/api/reload` (ou redémarrer le hub).
