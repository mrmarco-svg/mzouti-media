# Architecture — MZOUTI Media

## Architecture applicative

Le service utilise Node.js 26 et Fastify 5, dans un processus lié à `0.0.0.0` et au port défini par `PORT` (8080 par défaut en local). Manus transmet le port Preview via `PORT=3000`; Render injecte son propre port de service.

`src/server.js` configure Helmet et la limitation du débit. Il sert l’interface française de `public/index.html`, expose `/health` et `/api/v1/platforms`, puis relaie `/api/v1/youtube/video` vers le module `src/youtube.js`. Le module valide les URL YouTube, appelle YouTube Data API v3 côté serveur, normalise les métadonnées et fournit des liens officiels. `src/platforms.js` tient le registre : YouTube est la seule intégration active; les autres restent désactivées.

`public/manus-routes.json` décrit la route d’interface `/` pour l’aperçu Manus; les routes d’API n’y figurent pas. Le navigateur appelle l’API avec des URL relatives. Le style existant est conservé : page responsive en français, fond bleu nuit, panneaux sombres et accents bleus.

Il n’y a ni base de données ni stockage applicatif persistant. Les tests reposent sur le runner natif `node:test` et couvrent le comportement des modules et des routes HTTP.

## Configuration et déploiement

La clé `YOUTUBE_API_KEY` est lue uniquement dans l’environnement serveur; elle n’est ni codée en dur ni incluse dans l’interface. Le service peut démarrer sans cette clé : les routes de santé et le registre restent disponibles, mais la requête de métadonnées retourne une erreur de configuration `503`.

Manus lance `npm start` comme commande de développement gérée sur le port 3000. `render.yaml` décrit le service web Node `mzouti-media`, dans la région Ohio, avec le plan gratuit, `npm install`, `npm start` et `/health` comme contrôle de santé. L’adresse cible demandée est `mzouti-media.onrender.com`, sous réserve que ce nom soit disponible.