---
name: backend-engineering
description: Concevoir et implémenter des back-ends de production — contrat d'API, validation, modèle de données, erreurs, sécurité, configuration et tests. À utiliser pour toute API, service, base de données ou logique serveur.
---

# Ingénierie back-end

## 1. Contrat d'abord

Avant le code, fixe et écris (dans `API.md` ou en tête de réponse) :
- les ressources et leurs routes : `GET /api/tasks`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id` — noms au pluriel, pas de verbe dans l'URL ;
- le schéma de chaque entrée et sortie (types, champs obligatoires, bornes) ;
- les codes de statut : 200 lecture, 201 création (+ ressource renvoyée), 204 suppression, 400 entrée invalide, 401 non authentifié, 403 interdit, 404 absent, 409 conflit, 422 règle métier, 500 inattendu ;
- un format d'erreur unique : `{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [...] } }` ;
- la pagination des listes (`?limit=&cursor=`) dès qu'une collection peut grossir.

## 2. Structure

```
src/
  app.js          # création de l'app (exportée, sans listen) → testable
  server.js       # listen + arrêt propre (SIGTERM)
  config.js       # lecture et validation des variables d'environnement, une seule fois
  routes/         # couche HTTP mince : parse → appelle le service → répond
  services/       # logique métier pure, sans req/res
  db/             # connexion, migrations versionnées, requêtes
tests/
```
La logique métier ne dépend pas d'Express/FastAPI : elle se teste sans serveur.

## 3. Validation et erreurs

- Valide **toute** entrée à la frontière (body, params, query, headers) avec un schéma (zod, pydantic). Rejette les champs inconnus.
- Un middleware d'erreurs central traduit les erreurs connues (validation, introuvable, conflit) en réponses du format unique ; tout le reste → 500 sans fuite de pile ni de détail interne, mais journalisé côté serveur.
- Erreurs asynchrones : Express 5 les propage nativement ; ailleurs, enveloppe les handlers.

## 4. Données

- SQLite pour démarrer, PostgreSQL pour la concurrence ; requêtes **paramétrées uniquement** (jamais de concaténation).
- Migrations numérotées et rejouables (`db/migrations/001_init.sql`), appliquées au démarrage ou par script.
- Contraintes en base (NOT NULL, UNIQUE, clés étrangères, CHECK) en plus de la validation applicative.
- Identifiants non devinables (UUID) pour les ressources exposées ; horodatages `created_at` / `updated_at` en UTC ISO 8601.
- Transactions pour toute opération qui écrit dans plusieurs tables.

## 5. Sécurité

- Secrets uniquement via variables d'environnement ; fournis un `.env.example` sans valeurs réelles ; `.env` dans `.gitignore`.
- Mots de passe : `argon2id` ou `bcrypt` (coût ≥ 12) ; jamais de hachage rapide.
- Authentification : sessions en cookie `HttpOnly; Secure; SameSite=Lax` ou jetons courts signés ; vérifie l'autorisation **par ressource** (l'utilisateur possède-t-il cet objet ?), pas seulement l'authentification.
- Limite de débit sur les routes sensibles (connexion, inscription), taille maximale des corps de requête, CORS restreint aux origines connues, en-têtes de sécurité (helmet).
- Ne journalise ni mot de passe, ni jeton, ni donnée personnelle complète.

## 6. Configuration et exploitation

- `config.js` lit et valide l'environnement au démarrage et échoue immédiatement si une variable requise manque.
- Route `GET /health` (200 + version) pour la supervision.
- Logs structurés (JSON) avec un identifiant de requête.
- Arrêt propre : sur SIGTERM, arrête d'accepter les connexions, termine les requêtes en cours, ferme la base.

## 7. Tests

- Tests d'intégration HTTP sur l'app exportée (supertest / httpx) avec une base de test isolée (SQLite en mémoire ou fichier temporaire).
- Couvre pour chaque route : le cas nominal, une entrée invalide, une ressource absente, un accès non autorisé.
- Tests unitaires pour la logique métier non triviale.
- Commandes documentées dans le README : `npm test` / `pytest`.

## 8. Avant de livrer

- [ ] Le contrat est documenté et le code le respecte.
- [ ] Toutes les entrées sont validées ; toutes les erreurs suivent le format unique.
- [ ] Aucun secret dans le code ; `.env.example` présent.
- [ ] Les tests passent (ou les commandes pour les lancer sont données si l'exécution est désactivée).
- [ ] README : installation, configuration, lancement, tests, exemples `curl`.
