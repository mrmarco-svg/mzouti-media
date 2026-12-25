# MZOUTI Media (v0.3.0) — backend média interne

**MZOUTI Media est un backend interne.** Le seul point d’accès public est **MARCO-XMD1**. Aucun utilisateur n’appelle directement MZOUTI Media : la communication est exclusivement serveur-à-serveur, authentifiée par `MEDIA_INTERNAL_API_KEY` (Bearer). Il n’y a ni compte utilisateur ni clé API cliente dans MZOUTI Media.

- `GET /health` reste public (contrôle Railway).
- Toutes les routes média sont internes et exigent `Authorization: Bearer <MEDIA_INTERNAL_API_KEY>`.
- Le secret n’est jamais exposé dans le navigateur et n’est jamais journalisé.
- YouTube est la seule plateforme active. TikTok, Instagram, Facebook, X, Reddit, Pinterest, Vimeo, Dailymotion, Twitch, SoundCloud, Audiomack, Telegram, Google Drive et Dropbox restent « planned » dans le registre (`src/platforms.js`) et ne sont pas fonctionnelles.

## Moteur média

- **yt-dlp** (Python) pour les médias accessibles et autorisés — `--no-cookies`, aucun contournement de DRM, d’authentification ou de restrictions techniques.
- **FFmpeg** pour la conversion MP3 et la fusion MP4.
- **Node.js/Fastify** expose les routes internes et streame le fichier produit, puis supprime le dossier temporaire.

Sécurité du moteur : validation stricte des URL YouTube (domaines officiels, identifiant 11 caractères, identifiants intégrés rejetés), formats `mp3`/`mp4` uniquement, `rights_confirmed=true` obligatoire, limite de durée, limite de taille, limite de concurrence, timeout avec arrêt du groupe de processus, nettoyage garanti des fichiers temporaires, comparaison du secret à temps constant.

## Routes internes

| Méthode | Route | Auth | Description |
|---|---|---|---|
| GET | `/health` | publique | État du service (Railway) |
| POST | `/internal/v1/youtube/info` | Bearer | Métadonnées via yt-dlp (`--skip-download`) |
| POST | `/internal/v1/youtube/download` | Bearer | Flux binaire MP3/MP4 avec `rights_confirmed` |

Les anciennes routes publiques (`/api/v1/platforms`, `/api/v1/youtube/video`) répondent `404`.

Exemple (depuis MARCO-XMD1, serveur-à-serveur uniquement) :

```bash
curl -X POST 'https://mzouti-media-production.up.railway.app/internal/v1/youtube/download' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $MEDIA_INTERNAL_API_KEY" \
  -d '{"url":"https://www.youtube.com/watch?v=VIDEO_ID","format":"mp3","rights_confirmed":true}' \
  --output mzouti.mp3
```

Codes d’erreur principaux : `401 UNAUTHORIZED`, `400 INVALID_YOUTUBE_URL`, `400 INVALID_FORMAT`, `400 RIGHTS_NOT_CONFIRMED`, `429 TOO_MANY_CONCURRENT_DOWNLOADS`, `413 MEDIA_TOO_LARGE`, `502 MEDIA_PROCESS_FAILED`, `503 PROCESS_UNAVAILABLE` / `INTERNAL_AUTH_NOT_CONFIGURED`, `504 MEDIA_TIMEOUT`.

## Variables d’environnement (Railway)

| Variable | Requis | Description |
|---|---|---|
| `MEDIA_INTERNAL_API_KEY` | **Oui** | Secret partagé MARCO-XMD1 ↔ MZOUTI Media (≥ 16 caractères, comparaison à temps constant). À définir dans Railway, jamais dans Git. |
| `PORT` | auto (Railway) | Port d’écoute injecté par Railway (défaut local : 8080). |
| `YOUTUBE_API_KEY` | Non | Clé legacy YouTube Data API (métadonnées). Non requise pour yt-dlp. |
| `MEDIA_TIMEOUT_MS` | Non | Timeout par processus (défaut 120000). |
| `MEDIA_MAX_BYTES` | Non | Taille maximale du fichier (défaut 200 Mo). |
| `MEDIA_MAX_CONCURRENCY` | Non | Téléchargements simultanés (défaut Railway : 1). |
| `MEDIA_MAX_DURATION_SECONDS` | Non | Durée maximale du média (défaut 3600). |
| `YT_DLP_BIN` / `FFMPEG_BIN` | Non | Chemins des binaires (défauts : `yt-dlp`, `ffmpeg`). |
| `LOG_LEVEL` | Non | Niveau de journalisation Fastify. |

Voir `.env.example`. Ne commitez jamais de `.env` réel.

## Déploiement Railway

1. Créer un service Railway depuis le dépôt `mrmarco-svg/mzouti-media`, branche cible `main` après merge de la PR (le `Dockerfile` est détecté automatiquement ; `railway.json` déclare le healthcheck `/health`).
2. Définir `MEDIA_INTERNAL_API_KEY` (même valeur que celle configurée côté MARCO-XMD1).
3. Vérifier `GET https://mzouti-media-production.up.railway.app/health` → HTTP 200.
4. Appeler les routes `/internal/v1/*` uniquement depuis MARCO-XMD1.

Le `Dockerfile` installe Node 26, Python 3, yt-dlp (épinglé) et FFmpeg. Aucune base de données ni stockage externe. Pour le forfait Railway Free (512 Mo de RAM) : concurrence par défaut à 1, `NODE_OPTIONS=--max-old-space-size=384`, pas de cache pip/npm dans l’image.

URL cible : `https://mzouti-media-production.up.railway.app/`

## Développement local

```bash
npm ci
npm test
npm run media:check   # yt-dlp / ffmpeg / python3
MEDIA_INTERNAL_API_KEY='un-secret-long-de-test-32-caracteres-min' npm start
```

## Tests et limites (résultats réels)

Suite automatisée : **22/22 tests passent** (`npm test`), incluant authentification valide/invalide, URL invalide, formats MP3/MP4, erreurs yt-dlp, timeout avec nettoyage, limites de taille et de concurrence, protection des routes publiques et conservation de `/health`.

Limites connues et éléments non testés :

- **Téléchargement réel non validé dans l’environnement de développement** : YouTube a refusé l’extraction depuis l’IP du sandbox (« Failed to extract any player response ») malgré yt-dlp à jour. Le moteur retourne alors proprement `502 MEDIA_PROCESS_FAILED` et nettoie ses temporaires. Un test réel doit être refait depuis Railway (IP différente) avant de déclarer un téléchargement réussi — aucun succès réel n’est affirmé sur la seule base de mocks.
- **Build Docker non exécuté localement** (Docker absent du sandbox) : le `Dockerfile` est validé statiquement ; la première construction Railway fera foi.
- Pas de cookies, pas de contournement DRM/auth : les vidéos privées, réservées aux membres, restreintes géographiquement ou protégées échoueront proprement en `502`.
- Les limites protègent un téléchargement à la fois sur Railway Free ; les longues vidéos et les formats haute résolution peuvent dépasser le timeout ou la RAM et échouer proprement.
- Render (`render.yaml`) reste présent pour l’ancien déploiement ; la cible de cette version est Railway. Ne déployez pas les deux avec le même secret sans intention explicite.

## Références

- [yt-dlp](https://github.com/yt-dlp/yt-dlp)
- [FFmpeg](https://ffmpeg.org/)
- [Railway — Dockerfile / variables](https://docs.railway.com/)
- [YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies)
