import { Pill } from "@/components/kam-focus-ui";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";

/** Badge et échéance du Pack Créateur sur le Profil. */
export function CreatorStatusLine() {
  const { t, date } = useLocalization();
  const { serverAuthenticated } = useAuth();
  const status = trpc.monetization.creatorStatus.useQuery(undefined, { enabled: serverAuthenticated, staleTime: 30_000 });
  if (!serverAuthenticated || !status.data) return null;
  if (status.data.active) return <><Pill tone="success">★ CRÉATEUR</Pill><Text translate={false} style={ui.body}>{t("Pack Créateur actif jusqu’au {0} · zéro publicité.", date(status.data.active.expiresAt ?? status.data.active.createdAt))}</Text></>;
  if (status.data.pending) return <Pill tone="warning">PACK CRÉATEUR EN ATTENTE</Pill>;
  return null;
}
