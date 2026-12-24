# MZOUTI Media (v0.2.1)

**MZOUTI Media est un service média multi-plateformes.** Cette version valide le socle technique avec YouTube comme seule intégration active. Les autres plateformes figurent dans le registre comme « planned » et ne sont pas encore fonctionnelles.

## Fonctionnalités

- Interface web en français servie sur `/`.
- Registre des intégrations sur `GET /api/v1/platforms`.
- Contrôle de santé sur `GET /health`.
- Métadonnées YouTube via `GET /api/v1/youtube/video?url=...`, avec validation des formats pris en charge et des domaines.
- Liens officiels de lecture et d’intégration; aucun téléchargement de vidéo ni contournement des protections.
- Helmet et limitation du débit côté serveur.

YouTube Data API v3 ne fournit pas de service général de téléchargement des vidéos. Toute évolution doit respecter les autorisations et politiques officielles de la plateforme.

## Développement

Le projet cible Node.js `26.15.1` et épingle npm `12.2.3`. Depuis la racine du dépôt :

```bash
npm ci
npm test
npm start
```

Le service écoute sur `PORT` et `HOST`; par défaut, il est disponible sur `http://localhost:8080`. L’aperçu Manus fournit automatiquement son port d’exécution.

`YOUTUBE_API_KEY` est facultative pour démarrer. Sans cette clé, `/health` et `/api/v1/platforms` restent disponibles, mais l’analyse YouTube répond avec une erreur de configuration `503`. Ne placez jamais de véritable clé dans le code, Git, le navigateur ou les journaux; fournissez-la au déploiement par un gestionnaire de secrets.

## Déploiement Render

`render.yaml` décrit un service web Node nommé `mzouti-media` dans la région Ohio, avec `npm install`, `npm start` et `/health` comme contrôle de santé. La cible demandée est `https://mzouti-media.onrender.com` (elle dépend de la disponibilité du nom sur Render). Après connexion du dépôt à Render, la clé `YOUTUBE_API_KEY` peut être ajoutée dans les variables d’environnement secrètes du service.

## API

| Méthode | Route | Description |
|---|---|---|
| GET | `/` | Interface MZOUTI Media |
| GET | `/manus-routes.json` | Manifeste des pages pour l’aperçu Manus |
| GET | `/health` | État du service |
| GET | `/api/v1/platforms` | Registre des plateformes et de leur état |
| GET | `/api/v1/youtube/video?url=...` | Métadonnées d’une vidéo YouTube |

Exemple :

```bash
curl --get 'https://mzouti-media.onrender.com/api/v1/youtube/video' \
  --data-urlencode 'url=https://www.youtube.com/watch?v=dQw4w9WgXcQ'
```

Dans `/api/v1/platforms`, `status: "active"` signifie que l’intégration est disponible dans cette version; `status: "planned"` signifie qu’elle est prévue, mais pas encore implémentée.

## Tests et limites

Les tests couvrent les formats d’URL, le rejet des domaines étrangers, l’absence de clé, la normalisation des métadonnées, le registre des plateformes et les principales routes HTTP. Ils ne valident pas une vraie clé Google, le quota réel ni le déploiement Render. Ce prototype ne comprend pas encore d’authentification client, de quotas par client, d’observabilité ni de politique de confidentialité complète.

## Références officielles

- [Render Web Services](https://render.com/docs/web-services)
- [Render Blueprints](https://render.com/docs/blueprint-spec)
- [Variables d’environnement et secrets Render](https://render.com/docs/configure-environment-variables)
- [YouTube Data API `videos.list`](https://developers.google.com/youtube/v3/docs/videos/list)
- [YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies)
