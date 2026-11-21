---
name: threejs-scenes
description: Construire des scènes 3D temps réel de qualité avec Three.js — modélisation procédurale, matériaux PBR, éclairage studio, interaction, configurateurs et export GLB. À utiliser pour tout objet, scène ou expérience 3D web.
---

# Scènes 3D avec Three.js

## 1. Partir du template

Lis `templates/scene.html` (`read_skill_file`) et copie-le dans `3d/<nom>/index.html`. Il fournit déjà :
- l'import map vers Three.js **servi par le hub** (`/vendor/three/…`, fonctionne hors ligne) ;
- un rendu correct : `SRGBColorSpace`, `ACESFilmicToneMapping`, ombres douces `PCFSoftShadowMap`, `pixelRatio` plafonné à 2 ;
- un environnement studio (`RoomEnvironment` + `PMREMGenerator`) pour des reflets PBR crédibles ;
- `OrbitControls` amortis, redimensionnement, boucle d'animation, sol récepteur d'ombres ;
- un bouton d'export GLB (`GLTFExporter`, binaire) ;
- `window.__sceneReady = true` après le premier rendu (pour `browser wait --fn "window.__sceneReady"`).

Ne remplace que la section `buildModel()` et l'UI de variantes. Garde le reste.

## 2. Modéliser procéduralement

Pense en volumes, puis en détails :
- **Révolution** : `LatheGeometry(points)` pour vases, lampes, bouteilles, pieds — dessine le profil avec des `Vector2` (et arrondis les angles avec 2-3 points intermédiaires).
- **Extrusion** : `Shape` + `ExtrudeGeometry({ depth, bevelEnabled: true, bevelSize, bevelThickness, bevelSegments: 3 })` pour logos, panneaux, plateaux — les chanfreins accrochent la lumière et rendent l'objet réel.
- **Tubes** : `TubeGeometry(new CatmullRomCurve3(points), 64, r, 16)` pour câbles, poignées, armatures.
- **Arrondis** : `RoundedBoxGeometry` (`three/addons/geometries/RoundedBoxGeometry.js`) plutôt que des boîtes vives.
- Regroupe en `Group` nommés (`group.name = "pied"`) : hiérarchie lisible, export GLB propre.
- Échelle réelle en mètres (une chaise ≈ 0,9 m de haut) : l'éclairage et les ombres se comportent mieux.
- Réutilise géométries et matériaux ; pas de `new` dans la boucle d'animation.

## 3. Matériaux crédibles

| Matière | Réglages de départ |
|---|---|
| Métal brossé | `MeshStandardMaterial({ metalness: 1, roughness: 0.35 })` |
| Plastique mat | `metalness: 0, roughness: 0.6` |
| Céramique / laque | `MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1 })` |
| Verre | `MeshPhysicalMaterial({ transmission: 1, thickness: 0.02, roughness: 0.05, ior: 1.5 })` |
| Tissu / bois | `roughness: 0.8–0.9`, texture générée + `sheen` pour le tissu |

Textures générées : `generate_image` en `square`, prompt du type *"seamless tileable oak wood texture, top-down, flat even lighting, no shadows, high detail"*. Chargement : `TextureLoader`, `texture.colorSpace = SRGBColorSpace`, `wrapS = wrapT = RepeatWrapping`, `repeat.set(n, n)`. Les images sont dans `images/` du workspace : depuis `3d/<nom>/index.html`, le chemin est `../../images/<fichier>`.

## 4. Lumière et cadrage

- Environnement studio (déjà dans le template) pour les reflets, intensité 0.6–1.
- Lumière principale `DirectionalLight` avec ombres (`shadow.mapSize = 2048`, `shadow.radius = 4`, caméra d'ombre resserrée sur l'objet), à 45° en hauteur.
- Contre-jour léger opposé pour détacher la silhouette.
- Fond : dégradé sobre ou couleur unie qui sert l'objet ; sol `ShadowMaterial({ opacity: 0.25 })` pour une ombre portée sans plan visible.
- Caméra : focale serrée (`fov` 30–40) pour un rendu « produit », légère plongée ; `controls.target` au centre de l'objet ; bornes `minDistance`/`maxDistance` et `maxPolarAngle` pour ne pas passer sous le sol.

## 5. Interaction et configurateurs

- Variantes (couleurs, matériaux) : boutons accessibles (`<button aria-pressed>`) qui modifient `material.color.set()` ou échangent le matériau — sans recréer la géométrie.
- Animation douce : interpolation (`lerp`) dans la boucle plutôt que des sauts ; respecter `prefers-reduced-motion` (pas d'auto-rotation).
- Sélection d'une pièce : `Raycaster` sur `pointerdown`, surbrillance via `emissive`.

## 6. Vérification

1. Ouvre la page d'aperçu avec `browser` → `open`.
2. `wait --fn "window.__sceneReady === true"`.
3. `errors` pour vérifier l'absence d'erreur JavaScript.
4. `screenshot` : juge silhouette, proportions, lumière, matériaux. Itère au moins une fois.

## 7. Pièges fréquents

- Écran noir : erreur d'import (vérifier l'import map), caméra à l'intérieur de l'objet, ou aucune lumière avec un `MeshStandardMaterial`.
- Couleurs délavées : textures couleur sans `colorSpace = SRGBColorSpace`.
- Ombres en escalier : caméra d'ombre trop large — resserre `shadow.camera.left/right/top/bottom`.
- Z-fighting : deux faces coplanaires ; décale de 0,001.
