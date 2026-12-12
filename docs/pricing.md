# Tarifs et résolution vidéo (version `2026-12-12-v5`)

## Résolution : 360p
Gemini Omni 1.2 Flash accepte `response_format.resolution` = `360p`, `720p` (défaut), `1080p`, `4k` (doc « Generate and edit videos with Gemini Omni Flash », section *Output resolution*). `360p` est la plus basse : 1 931 jetons/s, soit ≈ 0,023 $/s (720p : 5 792 jetons/s ≈ 0,07 $/s), page Tarifs Gemini API. La résolution préférée est `360p` (`KAM_FOCUS_VIDEO_RESOLUTION`, défaut 360p ; `720p` pour forcer le 720p). Si Google refuse le 360p (argument invalide ou échec lié à la résolution / option non supportée), le même clip ou segment est relancé **une seule fois en 360p** par défaut, sans nouvelle facturation. Le repli en 720p (≈ 3× plus cher côté Google) n’a lieu que si `KAM_FOCUS_ALLOW_720P_FALLBACK=true`. Si la nouvelle tentative échoue aussi, le travail échoue et les crédits réservés sont remboursés. Un échec de contenu ou de sécurité n’est pas retenté en 720p. Pour une vidéo longue, dès qu’un segment bascule en 720p, les suivants restent en 720p, et FFmpeg assemble sur un canevas unique (720p si au moins un segment l’est, sinon 360p).

## Prix des vidéos (v5, 12 déc. 2026)
**1 000 crédits = 1 min 45 s (105 s = 7 clips de 15 s)**, soit ≈ 9,52 crédits par seconde, proportionnel et arrondi au crédit supérieur : `ceil(secondes × 1000 / 105)` dans `videoCreditsForDuration()` (`shared/pricing.ts`). Ancien tarif v4 : 300 crédits pour 8 s (37,5 crédits/s). Aucune clé `app_settings` ne porte le prix des vidéos : le tarif est uniquement dans le code.

| Durée | Crédits v5 | Ancien (v4) |
|---|---|---|
| 8 s | 77 | 300 |
| 10 s | 96 | 375 |
| 12 s | 115 | 450 |
| 15 s | 143 | 563 |
| 30 s | 286 | 1 125 |
| 45 s | 429 | 1 688 |
| 60 s | 572 | 2 250 |
| 90 s | 858 | 3 375 |
| **105 s (1 min 45 s)** | **1 000** | 3 938 (durée non proposée) |
| 120 s | 1 143 | 4 500 |

Musique : 150 crédits. Photos : gratuites (inchangé).

Les travaux déjà créés gardent les crédits réservés à leur création (`reservedCredits`) ; le remboursement en cas d’échec rend ce montant réservé.

Aucun solde minimum : une durée est disponible dès que le solde couvre son propre prix (client : `affordableVideoDurations`, serveur : contrôle du solde avant toute préparation, puis réservation atomique unique dans `createProjectAndJob`).

## Achat de crédits
1 crédit = 1 FCFA pour Airtel Money, Moov Money (`creditsForXaf`) et approbation Admin (crédite le montant devisé à la création). Crypto : 606 crédits par 1 BSC-USD (cours BCEAO du 3 déc. 2026 : 605,85 FCFA/USD). Montants suggérés (inchangés en v4) : 1 000, 2 000, 5 000 et 8 400 FCFA. Montant libre de 100 à 50 000 FCFA (plafonds de paiement mobile et crypto).

Les demandes ouvertes avant ce changement gardent leur devis d’origine (Airtel/Moov : crédits déjà enregistrés) ; les demandes crypto ouvertes au taux de 700 doivent être refusées puis recréées.
