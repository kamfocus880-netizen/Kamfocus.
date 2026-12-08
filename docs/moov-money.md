# Moov Money Tchad — flux manuel

Flux : l’utilisateur crée une demande (montant 350–500 000 FCFA, crédits calculés côté serveur), compose le code USSD
`*800*1*<numéro>*<montant>#` avec sa SIM Moov, envoie la référence du reçu ; un Admin vérifie le transfert dans
l’historique marchand Moov et approuve (crédit atomique et idempotent). Aucun PIN n’est saisi dans l’application.

## Variables d’environnement (serveur)
- `KAM_FOCUS_MOOV_ENABLED` — `false` coupe le flux (défaut : actif).
- `KAM_FOCUS_MOOV_RECIPIENT` — **votre** numéro marchand Moov (4–12 chiffres ; `+235` accepté).
  Obligatoire. Vide ou invalide : le paiement Moov est masqué. Il n’y a pas de numéro de secours dans l’application.
- `KAM_FOCUS_ADMIN_EMAILS` — comptes Admin autorisés à valider les paiements.

## Mise en service
1. Migration `drizzle/0012_moov_payment_requests.sql` appliquée à la base de production (`pnpm db:push`).
2. Republier : `providers.availability` doit renvoyer `moovMoney: true` et `moovRecipient`.
3. Tester avec un petit montant réel (350 FCFA) puis approuver depuis l’écran Admin.

Le raccourci USSD `*800*1*…#` n’est pas documenté publiquement par Moov Africa Tchad (seul `*800#` l’est) : le
composer une fois sur une SIM Moov. L’écran affiche aussi la marche à suivre via `*800#` si le raccourci échoue.
