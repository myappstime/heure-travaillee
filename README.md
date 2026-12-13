# Heure travaillée — 1.7 GitHub Pages

## Publication
1. Créer un dépôt GitHub public nommé `heure-travaillee` (ou utiliser un dépôt existant dédié).
2. Décompresser le ZIP et déposer les fichiers à la racine du dépôt, pas le ZIP. Inclure `.nojekyll` si possible.
3. Dans Settings > Pages, choisir Deploy from a branch, branche main, dossier / (root), puis Save.
4. Ouvrir le lien affiché par GitHub Pages (HTTPS). Sur iPhone, Safari > Partager > Sur l’écran d’accueil.

## Migration depuis Cloudflare
Avant de changer de site, dans l’ancienne application, utiliser Sauvegarder mes données. Sur le nouveau site, utiliser Restaurer une sauvegarde et vérifier les heures, interventions et photos. Les données locales ne traversent pas les domaines automatiquement. Ne pas publier le fichier JSON de sauvegarde sur GitHub.

## Mises à jour
Remplacer les fichiers du dépôt, incrémenter VERSION dans index.html, la version du cache dans sw.js et version.json. Utiliser le bouton de recherche de mises à jour dans l’application.

## Confidentialité et limites
Les données restent dans le stockage local du navigateur, sans synchronisation entre appareils. Faire des sauvegardes régulières. Le GPS et la caméra dépendent des permissions du téléphone. La recherche d’adresse nécessite Internet et transmet les coordonnées au service de géocodage. La précision de 5 m n’est pas garantie. Les photos sont limitées par le quota local. Le dépôt public doit contenir uniquement le code et les icônes, jamais les données SAV.
