# Tarifs et résolution vidéo (version `2026-12-08-v4`)

## Résolution : 360p
Gemini Omni 1.2 Flash accepte `response_format.resolution` = `360p`, `720p` (défaut), `1080p`, `4k` (doc « Generate and edit videos with Gemini Omni Flash », section *Output resolution*). `360p` est la plus basse : 1 931 jetons/s, soit ≈ 0,023 $/s (720p : 5 792 jetons/s ≈ 0,07 $/s), page Tarifs Gemini API. La résolution préférée est `360p` (`KAM_FOCUS_VIDEO_RESOLUTION`, défaut 360p ; `720p` pour forcer le 720p). Si Google refuse le 360p (argument invalide ou échec lié à la résolution / option non supportée), le même clip ou segment est relancé **une seule fois en 360p** par défaut, sans nouvelle facturation. Le repli en 720p (≈ 3× plus cher côté Google, au-dessus du prix v4 de 300 crédits pour 8 s) n’a lieu que si `KAM_FOCUS_ALLOW_720P_FALLBACK=true`. Si la nouvelle tentative échoue aussi, le travail échoue et les crédits réservés sont remboursés. Un échec de contenu ou de sécurité n’est pas retenté en 720p. Pour une vidéo longue, dès qu’un segment bascule en 720p, les suivants restent en 720p, et FFmpeg assemble sur un canevas unique (720p si au moins un segment l’est, sinon 360p).

## Prix des vidéos (v4, 8 déc. 2026)
300 crédits pour 8 secondes (37,5 crédits par seconde), proportionnel, arrondi au crédit supérieur : `ceil(secondes × 300 / 8)` dans `videoCreditsForDuration()` (`shared/pricing.ts`).

| Durée | Crédits |
|---|---|
| 8 s | 300 |
| 10 s | 375 |
| 12 s | 450 |
| 15 s | 563 |
| 30 s | 1 125 |
| 45 s | 1 688 |
| 60 s | 2 250 |
| 90 s | 3 375 |
| 120 s | 4 500 |

Musique : 150 crédits. Photos : gratuites (inchangé).

Les travaux déjà créés gardent les crédits réservés à leur création (`reservedCredits`) ; le remboursement en cas d’échec rend ce montant réservé.

Aucun solde minimum : une durée est disponible dès que le solde couvre son propre prix (client : `affordableVideoDurations`, serveur : contrôle du solde avant toute préparation, puis réservation atomique unique dans `createProjectAndJob`).

## Achat de crédits
1 crédit = 1 FCFA pour Airtel Money, Moov Money (`creditsForXaf`) et approbation Admin (crédite le montant devisé à la création). Crypto : 606 crédits par 1 BSC-USD (cours BCEAO du 3 déc. 2026 : 605,85 FCFA/USD). Montants suggérés (inchangés en v4) : 1 000, 2 000, 5 000 et 8 400 FCFA. Montant libre de 350 à 500 000 FCFA (plafonds de paiement mobile inchangés).

Les demandes ouvertes avant ce changement gardent leur devis d’origine (Airtel/Moov : crédits déjà enregistrés) ; les demandes crypto ouvertes au taux de 700 doivent être refusées puis recréées.
