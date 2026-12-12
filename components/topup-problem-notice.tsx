import { InlineNotice } from "@/components/kam-focus-ui";
import type { TopUpProblem } from "@/shared/credit-topup";

/** Clear French validation message for a manual top-up amount (Mobile Money in FCFA, crypto in credits). */
export function TopUpProblemNotice({ problem, unit }: { problem: TopUpProblem; unit: "fcfa" | "credits" }) {
  if (problem === "empty") return <InlineNotice tone="muted">Saisissez le montant que vous voulez recharger.</InlineNotice>;
  if (problem === "invalid") return <InlineNotice tone="warning">Saisissez un nombre entier, sans virgule, point ni lettre.</InlineNotice>;
  if (unit === "credits") {
    return problem === "too_low"
      ? <InlineNotice tone="warning">Montant trop faible : le minimum est de 350 crédits.</InlineNotice>
      : <InlineNotice tone="warning">Montant trop élevé : le maximum est de 500 000 crédits.</InlineNotice>;
  }
  return problem === "too_low"
    ? <InlineNotice tone="warning">Montant trop faible : le minimum est de 350 FCFA.</InlineNotice>
    : <InlineNotice tone="warning">Montant trop élevé : le maximum est de 500 000 FCFA.</InlineNotice>;
}
