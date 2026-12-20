import { Linking, Platform, View } from "react-native";
import { router } from "expo-router";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { openInviteModal } from "@/components/invite-friends-modal";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { PAYMENT_METHODS_BADGE, isLowCredit } from "@/shared/monetization";
import { REFERRER_REWARD_CREDITS } from "@/shared/referral";

function openPro() {
  if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign("/commander-pro");
  else void Linking.openURL("https://kamfocus.com/commander-pro").catch(() => undefined);
}

/** Bandeau discret quand le solde ne suffit plus pour créer (ou passe sous 100 crédits). */
export function LowCreditBanner({ creationCost = 0, onRecharge }: { creationCost?: number; onRecharge?: () => void }) {
  const { t, number } = useLocalization();
  const { serverAuthenticated } = useAuth();
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const balance = wallet.data?.balanceCredits;
  if (!serverAuthenticated || !isLowCredit(balance, creationCost)) return null;
  return <GlassCard>
    <Text style={ui.cardTitle}>Votre solde est bas</Text>
    <Text translate={false} style={ui.body}>{t("Il vous reste {0} crédits. Rechargez dès 500 FCFA par Mobile Money, sans carte bancaire, ou invitez un ami.", number(balance ?? 0))}</Text>
    <InlineNotice tone="muted">{PAYMENT_METHODS_BADGE}</InlineNotice>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <PrimaryButton style={{ flexGrow: 1 }} title="Recharger dès 500 FCFA" icon="wallet-outline" onPress={() => (onRecharge ? onRecharge() : router.push("/credits" as never))} />
      <PrimaryButton style={{ flexGrow: 1 }} title={t("Inviter un ami (+{0} crédits)", number(REFERRER_REWARD_CREDITS))} icon="gift-outline" secondary onPress={() => { if (Platform.OS === "web") openInviteModal(); else router.push("/(tabs)/profile" as never); }} />
    </View>
    <Pressable accessibilityRole="link" onPress={openPro}>
      <Text style={{ color: KAM.violet, fontWeight: "700", fontSize: 13 }}>Commander une pub / un clip pro →</Text>
    </Pressable>
  </GlassCard>;
}

/** Badge des moyens de paiement, visible sans carte bancaire. */
export function PaymentMethodsBadge() {
  return <View style={{ alignSelf: "flex-start", borderRadius: 999, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surfaceStrong, paddingHorizontal: 12, paddingVertical: 6 }}>
    <Text translate={false} style={{ color: KAM.text, fontWeight: "700", fontSize: 12 }}>{PAYMENT_METHODS_BADGE}</Text>
  </View>;
}
