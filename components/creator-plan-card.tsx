import { useState } from "react";
import { Linking, Platform, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { CREATOR_PAYMENT_METHODS, PAYMENT_METHODS_BADGE, type CreatorPaymentMethod } from "@/shared/monetization";

const METHOD_LABELS: Record<CreatorPaymentMethod, string> = { airtel: "Airtel Money", moov: "Moov Money", usdt: "USDT" };

/** Pack Mensuel « Créateur » : demande, état, renouvellement (activation par l’Admin après vérification du paiement). */
export function CreatorPlanCard({ onPay }: { onPay?: (priceXaf: number) => void }) {
  const { t, number, date } = useLocalization();
  const { serverAuthenticated } = useAuth();
  const utils = trpc.useUtils();
  const status = trpc.monetization.creatorStatus.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 30_000 : false });
  const request = trpc.monetization.requestCreator.useMutation();
  const cancel = trpc.monetization.cancelCreatorRequest.useMutation();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<CreatorPaymentMethod>("airtel");
  const [reference, setReference] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  if (!serverAuthenticated) return null;
  const plan = status.data?.plan ?? { priceXaf: 5000, credits: 5500, days: 30 };
  const active = status.data?.active ?? null;
  const pending = status.data?.pending ?? null;
  const last = status.data?.last ?? null;

  const refresh = () => { void utils.monetization.creatorStatus.invalidate(); void utils.monetization.adEligibility.invalidate(); };

  const send = async () => {
    setNotice(null);
    try {
      await request.mutateAsync({ paymentMethod: method, paymentReference: reference.trim() || undefined });
      setOpen(false); setReference("");
      setNotice(t("Demande envoyée. L’Admin active votre Pack Créateur dès la vérification du paiement."));
      refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t("La demande n’a pas pu être envoyée. Réessayez."));
    }
  };

  return <GlassCard>
    <View style={ui.spread}>
      <Text style={ui.cardTitle}>Pack Mensuel « Créateur »</Text>
      {active ? <Pill tone="success">CRÉATEUR ACTIF</Pill> : pending ? <Pill tone="warning">EN ATTENTE</Pill> : <Pill tone="success">{t("+{0} crédits bonus", number(Math.max(0, plan.credits - plan.priceXaf)))}</Pill>}
    </View>
    <Text translate={false} style={ui.body}>{t("{0} FCFA / mois → {1} crédits + badge Créateur + zéro publicité.", number(plan.priceXaf), number(plan.credits))}</Text>
    <Text translate={false} style={[ui.body, { fontWeight: "700" }]}>{PAYMENT_METHODS_BADGE}</Text>
    {active ? <InlineNotice tone="success">{t("Votre Pack Créateur est actif jusqu’au {0}. Aucune publicité ne vous est affichée.", date(active.expiresAt ?? active.createdAt))}</InlineNotice> : null}
    {!active && last && (last.status === "revoked" || last.status === "rejected") && !pending
      ? <InlineNotice tone="muted">{last.status === "rejected" ? "Votre dernière demande de Pack Créateur n’a pas été retenue. Vous pouvez en envoyer une nouvelle." : "Votre Pack Créateur n’est plus actif. Vous pouvez le renouveler."}</InlineNotice> : null}
    {pending ? <>
      <InlineNotice tone="warning">{t("Demande {0} de {1} FCFA ({2}) en attente de vérification par l’Admin.", pending.renewal ? "de renouvellement" : "", number(pending.priceXaf), METHOD_LABELS[pending.paymentMethod as CreatorPaymentMethod] ?? pending.paymentMethod)}</InlineNotice>
      <PrimaryButton title={cancel.isPending ? "Annulation…" : "Annuler ma demande"} secondary disabled={cancel.isPending} onPress={() => { void cancel.mutateAsync({ id: pending.id }).then(refresh).catch(() => setNotice(t("Annulation impossible. Réessayez."))); }} />
    </> : <>
      {!open ? <PrimaryButton title={active ? "Renouveler mon Pack Créateur" : "Demander le Pack Créateur"} icon="star-outline" onPress={() => { setOpen(true); setNotice(null); }} /> : <>
        <Text style={[ui.body, { fontWeight: "700" }]}>1. Payez le montant du pack avec :</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {CREATOR_PAYMENT_METHODS.map((value) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: method === value }} onPress={() => setMethod(value)}
            style={{ borderRadius: 12, borderWidth: 1.5, borderColor: method === value ? KAM.violet : KAM.border, backgroundColor: method === value ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 14, paddingVertical: 10 }}>
            <Text style={{ color: KAM.text, fontWeight: "800" }}>{METHOD_LABELS[value]}</Text>
          </Pressable>)}
        </View>
        {onPay && method !== "usdt" ? <PrimaryButton title={t("Payer {0} FCFA par Mobile Money", number(plan.priceXaf))} icon="call-outline" secondary onPress={() => onPay(plan.priceXaf)} /> : null}
        {method === "usdt" ? <InlineNotice tone="muted">Pour payer en USDT, utilisez « Acheter des crédits » → Crypto avec le montant du pack, puis indiquez le hash de transaction ci-dessous.</InlineNotice> : null}
        <Text style={[ui.body, { fontWeight: "700" }]}>2. Envoyez votre demande avec la référence du paiement (facultatif) :</Text>
        <Field label="Référence du paiement (facultatif)" value={reference} onChangeText={(value) => setReference(value.slice(0, 80))} placeholder="Référence du reçu ou hash USDT" maxLength={80} />
        <InlineNotice tone="muted">Payez le montant du pack par Mobile Money ou USDT, puis envoyez votre demande. L’Admin vérifie le paiement et active votre Pack Créateur avec ses crédits.</InlineNotice>
        <PrimaryButton title={request.isPending ? "Envoi…" : "Envoyer ma demande"} icon="send-outline" disabled={request.isPending} onPress={() => void send()} />
        <PrimaryButton title="Retour" secondary onPress={() => setOpen(false)} />
      </>}
    </>}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
    <Pressable accessibilityRole="link" onPress={() => { if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign("/commander-pro"); else void Linking.openURL("https://kamfocus.com/commander-pro"); }}>
      <Text style={{ color: KAM.violet, fontWeight: "700" }}>Besoin d’une pub ou d’un clip pro ? Commander une création sur mesure →</Text>
    </Pressable>
  </GlassCard>;
}
