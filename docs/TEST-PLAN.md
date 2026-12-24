# Plan de test MZOUTI Media — YouTube

## Avant le test réel
- [ ] `GET /health` retourne HTTP 200.
- [ ] `GET /api/v1/platforms` ne liste que YouTube.
- [ ] La variable secrète `YOUTUBE_API_KEY` est présente dans Render.
- [ ] La clé est activée pour YouTube Data API v3.

## Tests depuis le tableau de bord
- [ ] URL `youtube.com/watch?v=...` publique.
- [ ] URL courte `youtu.be/...`.
- [ ] URL `/shorts/...`.
- [ ] URL `/live/...` ou `/embed/...`.
- [ ] URL d'un autre domaine : doit être rejetée.
- [ ] ID vidéo invalide : doit être rejeté.
- [ ] Vidéo privée/supprimée/inaccessible : message d'indisponibilité attendu.
- [ ] Vidéo avec embedding désactivé : métadonnées si accessibles, statut `embeddable=false`.

## Après le test
Copier les réponses et les logs Render en masquant les clés. Noter les cas réussis, les codes d'erreur, la consommation de quota et les temps de réponse.
