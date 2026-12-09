-- Garde-fou : un solde de crédits ne peut jamais devenir négatif (double dépense, course entre deux requêtes).
alter table public.wallets drop constraint if exists wallets_balance_non_negative;
alter table public.wallets add constraint wallets_balance_non_negative check ("balanceCredits" >= 0);
