# Photo de personnage dans une vidéo — Kam Focus

Le mode « Intégrer le personnage » utilise Gemini Omni 1.2 Flash sur l’intégration serveur existante. Google documente l’édition de vidéos chargées par l’utilisateur, avec entrée `type: video` plus une ou plusieurs images de référence. La vidéo est transmise en entier comme entrée du modèle, pas remplacée par des images extraites. Le guide autorise les bytes en base64; Files API est conseillé pour les vidéos volumineuses. [1]

La limite fournisseur d’édition est 15 secondes pour la vidéo source. Kam Focus accepte une seule vidéo source au plus 8 MiB, en MP4, MOV ou WebM; un clip plus long est refusé plutôt que tronqué silencieusement. Les fichiers sont validés côté serveur et normalisés dans un traitement local borné avant stockage privé. Les six références photo et leur total de 3 MiB restent inchangés. La première photo guide le personnage principal; le prompt explique son placement, son action et son interaction dans la scène. [1]

Il ne s’agit pas du mode vidéo de référence de mouvement : les guides vidéo de génération sont limités à trois secondes, mais une vidéo à **modifier** peut aller jusqu’à quinze secondes. Ne pas forcer le paramètre `task` : Google conseille d’abord la consigne naturelle, notamment pour les combinaisons image+vidéo. [1]

Les restrictions de sécurité, de personne et de pays Google s’appliquent. L’édition de vidéos chargées est indisponible dans l’Espace économique européen, en Suisse et au Royaume-Uni. L’édition de voix n’est pas prise en charge. La ressemblance, la conservation du décor et le son sont des objectifs de prompt et non des garanties. L’accord de l’utilisateur ne remplace pas ces restrictions et ne prouve pas une permission réelle. [1]

L’import seul ne réserve pas de crédits. Le clic de création authentifiée coûte 300 crédits pour 8 s de vidéo, au prorata arrondi au crédit supérieur (voir docs/pricing.md) et conserve la réservation transactionnelle et le remboursement idempotent en cas d’échec. Les bytes de la vidéo et les photos ne sont pas conservés dans le payload de la base; seules des clés privées liées au compte et au travail sont utilisées. Aucun service Google Cloud supplémentaire, transfert de compte de facturation ou crédit d’essai de 300 $ n’est utilisé.

L’intégration est à vérifier par tests simulés et clips synthétiques locaux; aucun rendu Gemini facturable n’est lancé par le développement. La qualité visuelle réelle, le respect des paroles et le comportement d’import sur téléphone devront être validés séparément. La publication Web et un nouvel APK restent des actions distinctes.

## Références

[1]: https://aistudio.google.com/docs/omni "Documentation officielle Gemini Omni Flash, consultée le 17 novembre 2026"
[2]: https://aistudio.google.com/docs/video "Documentation officielle génération vidéo Gemini API, consultée le 17 novembre 2026"

## Conservation des fichiers source

Le clip normalisé et les photos téléversées sont conservés avec la demande de génération dans le stockage du projet. La récupération par le worker utilise une URL signée; le client ne fournit ni chemin de stockage ni URL distante. La note du formulaire prévient de cette conservation. L’adaptateur actuel ne propose pas de suppression de fichiers ni de durée de rétention vérifiable : il ne faut donc pas annoncer une suppression automatique après traitement. Une écriture objet suivie d’un échec de transaction peut laisser un fichier sans job associé. La revue du 17 novembre classe ce point comme amélioration de rétention P2, sans défaut de contrôle d’accès bloquant trouvé. Configurer une rétention et un nettoyage compensatoire reste à faire quand une API de suppression ou une politique de stockage vérifiable sera disponible.
