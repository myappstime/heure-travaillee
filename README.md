# HeureUp — version 1 (anciennement Chronova)

**Ton temps, tes priorités, ta liberté.**

Application web installable de suivi des heures, des interventions et de la paie. Le site GitHub Pages utilise la branche `main` à la racine du dépôt.

## Comptes et données

- La connexion et les liens de confirmation et de récupération utilisent Supabase Auth. Ouvrez le lien de récupération dans le navigateur qui l’a demandé. Si vous utilisez l’application installée, demandez le lien depuis le site dans Safari ou Chrome.
- Les heures, les réglages, les interventions et les photos se synchronisent entre les appareils connectés au même compte. La messagerie et les notifications de lecture sont synchronisées elles aussi.
- Les saisies enregistrées pendant une coupure restent sur l’appareil et sont synchronisées au retour de la connexion. Lors d’un conflit sur une même journée, choisissez la version à afficher dans **Réglages**. Les deux copies restent téléchargeables sur l’appareil depuis **Sauvegardes avant remplacement**.
- Sur un appareil ayant utilisé la version 1.6 à la même adresse, connectez-vous au compte voulu et ouvrez **Réglages → Confidentialité → Récupération des données → Importer dans ce compte**. L’import garde la copie d’origine et demande un choix si deux versions d’une donnée existent. Pour migrer depuis un autre domaine, exportez le JSON depuis l’ancienne adresse et ouvrez **Restaurer une sauvegarde** sur l’adresse actuelle.
- L’administration est réservée au compte Supabase confirmé `tm--13@msn.com`. Le serveur vérifie l’identité avant toute opération d’administration. Les heures et photos des membres sont privées, y compris vis-à-vis de l’administration.
- Sur iPhone, utilisez **Partager → Sur l’écran d’accueil** dans Safari. Sur Android, ouvrez le menu de Chrome et choisissez **Installer l’application**. La caméra et la météo dépendent des permissions de l’appareil.

## Développement

Installez les dépendances avec `npm ci`, puis exécutez `npm run build` et `npm test`. La suite utilise PostgreSQL via PGlite pour vérifier les règles d’accès et Chromium pour les parcours dans le navigateur. Définissez `HT_CHROMIUM` si l’exécutable Chromium se trouve ailleurs que dans `/usr/bin/chromium`.

Le client Supabase compilé est versionné dans `vendor/` afin que le site puisse être servi et mis en cache directement par GitHub Pages. Seule la clé publiable figure dans le navigateur.

## Publication

1. Vérifiez le service d’e-mail Auth du projet `bgfpvqqbckqnbprkajux`. La production nécessite un [serveur SMTP d’envoi](https://supabase.com/docs/guides/auth/auth-smtp) adapté aux utilisateurs publics. Configurez l’URL de site et les redirections Auth sur [l’adresse GitHub Pages de HeureUp](https://myappstime.github.io/timepilot/).
2. Une fois les tests locaux réussis, préparez un test de bout en bout avec deux comptes de test et appliquez la migration SQL dans l’environnement de validation. Vérifiez la réception des liens d’inscription et de récupération, la séparation entre les comptes, l’import d’une sauvegarde 1.6 avec photos et la synchronisation entre deux navigateurs.
3. Après validation, appliquez la migration SQL au projet de production, publiez la branche sur `main` et vérifiez le déploiement GitHub Pages à la même adresse.
4. Pour une prochaine version, mettez à jour `VERSION` dans `work.js`, la valeur `version` dans `version.json` et le nom du cache dans `sw.js`. Ajoutez les notes de la publication en tête de `history` dans `version.json`, avec le numéro de version, un titre et le détail des améliorations. Conservez les entrées précédentes.


## Adresse publique HeureUp

Le site principal est [HeureUp](https://myappstime.github.io/timepilot/), publié sous le dossier `timepilot/` du dépôt public `myappstime/myappstime.github.io`. Le dépôt source et l'ancienne adresse restent disponibles comme accès de secours. Les deux chemins partagent la même origine, le même projet Supabase et les mêmes noms de stockage local et d'authentification.

Pour conserver les liens d'e-mail déjà autorisés, les nouvelles demandes d'inscription et de récupération utilisent encore l'ancien callback Supabase. Si la demande provient du nouveau chemin, l'ancien callback transmet le code à HeureUp sur la même origine, sans l'échanger deux fois. Ne supprimez pas l'ancien site tant que l'URL de redirection Supabase n'a pas été migrée.

Les prochaines versions validées sur main sont synchronisées vers le dossier `timepilot/` du dépôt d’accueil par son automatisation GitHub; la liste des fichiers d’exécution correspond à ASSETS de sw.js, plus sw.js et les mentions tierces. Ne modifiez pas les identifiants de stockage historique, y compris chronova-language, chronova-language-change, chronova_referral et le préfixe de cache TimePilot ; le changement de marque ne modifie ni les données ni les adresses. Les utilisateurs de l'ancienne PWA iOS doivent synchroniser ou exporter une sauvegarde avant d'installer HeureUp depuis la nouvelle adresse.

## Numérotation des versions

La version publique reste **1** tant que le propriétaire de HeureUp ne valide pas explicitement un changement de numéro. Pour chaque livraison technique, modifier uniquement le champ `build` de `version.json`, la constante `BUILD` de `work.js` et le nom du cache de `sw.js` avec le même identifiant interne unique. Les améliorations continuent à être détectées à version publique identique. Ne jamais modifier les clés de stockage ni supprimer les données des utilisateurs durant le déploiement.

## Récompenses TimeCoins

Les utilisateurs Standard peuvent ouvrir la boutique depuis Mon compte → Offre Premium → Récompenses TimeCoins. Le solde est conservé côté serveur ; les offres sont 250 / 1 jour, 1 250 / 7 jours, 2 600 / 15 jours et 5 000 / 30 jours. Les gains quotidiens sont 10, 15, 20, 25, 30, 40, 50, 60 points, au maximum 250 par jour (Europe/Paris).

Le réseau publicitaire est **désactivé** par défaut. Ne pas réactiver les anciennes annonces HilltopAds ni accorder des points après un événement JavaScript du navigateur. Les annonces AdSense ordinaires ne sont pas un mécanisme de récompense ; l'Offerwall AdSense donne accès à du contenu mais ne gère pas le portefeuille. Pour activer les TimeCoins, intégrer un bloc Web récompensé Google Ad Manager, obtenir sa documentation de validation serveur, vérifier l'association de la session au membre et l'unicité de chaque transaction, puis appeler `ht_credit_timecoin` exclusivement depuis un serveur authentifié (service_role). Ne jamais exposer la clé service_role. Tant que ce flux n'a pas été vérifié en environnement de test, conserver le bouton publicitaire désactivé et `ht_private.timecoin_config.enabled=false`. L'échange de points déjà obtenus peut rester disponible même si la publicité est en pause.


## Parrainage TimeCoins

Dans Mon compte → Offre Premium → Récompenses TimeCoins, chaque membre non administrateur dispose d’un lien personnel. Une nouvelle inscription via ce lien rapporte 5 TimeCoins au parrain après confirmation de l’adresse e-mail. L’attribution est figée à la création du compte et le serveur crédite une seule fois. Les points sont utilisables dans la boutique Premium et ne comptent pas dans les huit étapes publicitaires quotidiennes. Les publicités restent désactivées tant que leur validation serveur n’est pas opérationnelle.

L’administrateur dispose d’un tableau de bord en lecture seule dans Mon compte → Administration → Parrainage. Les statistiques agrégées couvrent tous les membres non administrateurs, y compris les comptes sans parrainage, et distinguent les gains confirmés des invitations non créditées. La recherche se fait par adresse e-mail et la liste est paginée. Le contrôle d’accès est effectué côté serveur.
