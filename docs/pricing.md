# Tarifs et résolution vidéo (version `2026-12-04-v3`)

## Résolution : 360p
Gemini Omni 1.2 Flash accepte `response_format.resolution` = `360p`, `720p` (défaut), `1080p`, `4k` (doc « Generate and edit videos with Gemini Omni Flash », section *Output resolution*). `360p` est la plus basse : 1 931 jetons/s, soit ≈ 0,023 $/s (720p : 5 792 jetons/s ≈ 0,07 $/s), page Tarifs Gemini API. La résolution préférée est `360p` (`KAM_FOCUS_VIDEO_RESOLUTION`, défaut 360p ; `720p` pour forcer le 720p). Si Google refuse le 360p (argument invalide ou échec lié à la résolution / option non supportée), le même clip ou segment est relancé une seule fois en 720p, sans nouvelle facturation (70 crédits/s). Un échec de contenu ou de sécurité n’est pas retenté en 720p. Pour une vidéo longue, dès qu’un segment bascule en 720p, les suivants restent en 720p, et FFmpeg assemble sur un canevas unique (720p si au moins un segment l’est, sinon 360p).

## Prix des vidéos
70 crédits par seconde, linéaire : 8 s = 560, 10 s = 700, 12 s = 840, 15 s = 1 050, 30 s = 2 100, 45 s = 3 150, 60 s = 4 200, 90 s = 6 300, 120 s = 8 400. Musique : 300 crédits.

Aucun solde minimum : une durée est disponible dès que le solde couvre son propre prix (client : `affordableVideoDurations`, serveur : contrôle du solde avant toute préparation, puis réservation atomique unique dans `createProjectAndJob`).

## Achat de crédits
1 crédit = 1 FCFA pour Airtel Money, Moov Money (`creditsForXaf`) et approbation Admin (crédite le montant devisé à la création). Crypto : 606 crédits par 1 BSC-USD (cours BCEAO du 3 déc. 2026 : 605,85 FCFA/USD). Montants suggérés : 1 000, 2 000, 5 000 et 8 400 FCFA (= une vidéo de 2 minutes). Montant libre de 350 à 500 000 FCFA (plafonds de paiement mobile inchangés).

Les demandes ouvertes avant ce changement gardent leur devis d’origine (Airtel/Moov : crédits déjà enregistrés) ; les demandes crypto ouvertes au taux de 700 doivent être refusées puis recréées.
