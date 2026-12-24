# Exigences — MZOUTI Media

## Produit

1. Importer la version fournie `0.2.1` et conserver le service média multi-plateformes, son nom, son API et son interface en français.
2. Servir l’interface sur `/`, avec une expérience responsive permettant de saisir une URL YouTube et d’afficher les métadonnées normalisées ainsi que les liens officiels.
3. Exposer `GET /health` comme contrôle de santé et `GET /api/v1/platforms` comme registre des intégrations.
4. Garder YouTube comme seule intégration active. Les autres plateformes restent marquées « planned » et ne sont pas présentées comme fonctionnelles.
5. Exposer `GET /api/v1/youtube/video?url=...`, accepter les formats YouTube pris en charge, rejeter les domaines étrangers et les identifiants invalides, puis retourner des erreurs normalisées.
6. Utiliser la YouTube Data API v3 uniquement côté serveur. La clé `YOUTUBE_API_KEY` ne doit apparaître ni dans le navigateur, ni dans le code, ni dans Git ou les journaux.
7. Fournir les métadonnées et les liens officiels YouTube, sans télécharger les vidéos ni contourner les protections ou restrictions de la plateforme.
8. Conserver Helmet et la limitation du débit configurés sur le serveur; conserver la configuration par variables d’environnement et les tests automatisés.
9. Exécuter le service dans Manus et le préparer au déploiement Render sous le nom demandé `mzouti-media` (adresse souhaitée : `mzouti-media.onrender.com`).

## Limites et état des secrets

- Aucune base de données n’est requise par cette version.
- Aucun service ou accès aux comptes Render/GitHub n’est modifié autrement que pour le dépôt et le déploiement expressément demandés.
- La clé YouTube n’a pas été fournie; le service doit pouvoir démarrer sans elle, mais la recherche de métadonnées restera indisponible jusqu’à son ajout sécurisé dans Render.