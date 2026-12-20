import { useThemeContext } from "@/lib/theme-provider";
import { useState } from "react";
import { ActivityIndicator, Linking, Platform, Share, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { router, Redirect } from "expo-router";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { airtelStatusLabel, buildMoovDialUri, buildMoovUssd, moovStatusLabel, paymentReferenceSchema, type AirtelRequestStatus, type MoovRequestStatus } from "@/shared/payments";
import { CryptoRequestsList } from "@/components/crypto-payments";
import { BuyCreditsSheet } from "@/components/buy-credits-sheet";
import { CreatorPlanCard } from "@/components/creator-plan-card";
import { PaymentMethodsBadge } from "@/components/low-credit-banner";
import { ProServiceCard } from "@/components/pro-service-card";
import { QUICK_STARTER_PACKS_XAF } from "@/shared/monetization";
import { PaymentProofActions } from "@/components/payment-proof-actions";

type RequestView = { id: string; amountXaf: number; quotedCredits: number | null; status: AirtelRequestStatus; transactionReference: string | null; createdAt: Date | string; acceptedAt: Date | string | null; quoteExpiresAt: Date | string | null };
type MoovRequestView = { id: string; amountXaf: number; quotedCredits: number; status: MoovRequestStatus; transactionReference: string | null; createdAt: Date | string; submittedAt: Date | string | null };

async function openDialer(uri: string): Promise<boolean> {
  try {
    if (Platform.OS === "android") {
      const launcher = await import("expo-intent-launcher");
      await launcher.startActivityAsync("android.intent.action.DIAL", { data: uri });
    } else await Linking.openURL(uri);
    return true;
  } catch { return false; }
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) { await navigator.clipboard.writeText(value); return true; }
    await Share.share({ message: value });
    return true;
  } catch { return false; }
}

function AirtelRequestCard({ item }: { item: RequestView }) {
  const { t, number, date } = useLocalization();
  const accepted = Boolean(item.acceptedAt);
  const waitingProof = accepted && (item.status === "quoted" || item.status === "submitted");
  return <GlassCard>
    <View style={ui.spread}><Text translate={false} style={ui.cardTitle}>{t("Airtel · {0} FCFA", number(item.amountXaf))}</Text><Pill tone={item.status === "approved" ? "success" : "warning"}>{t(airtelStatusLabel[item.status])}</Pill></View>
    <Text translate={false} style={ui.body}>{t("Cette demande a été créée le {0}.", date(item.createdAt))}</Text>
    {waitingProof ? <PaymentProofActions provider="airtel" requestId={item.id} amountXaf={item.amountXaf} /> : null}
    {item.status === "approved" ? <InlineNotice tone="success">Vos crédits ont été ajoutés une seule fois. Ne partagez pas votre PIN.</InlineNotice> : null}
  </GlassCard>;
}

function MoovRequestCard({ item, recipient }: { item: MoovRequestView; recipient: string | null }) {
  const { t, number, date } = useLocalization();
  const [reference, setReference] = useState(item.transactionReference ?? "");
  const [showReference, setShowReference] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [submittedLocally, setSubmittedLocally] = useState(false);
  const utils = trpc.useUtils();
  const submit = trpc.wallet.submitMoovPayment.useMutation();
  const referenceValid = paymentReferenceSchema.safeParse(reference).success;
  const status = item.status === "approved" || item.status === "rejected" ? item.status : submittedLocally ? "submitted" : item.status;
  const code = recipient ? buildMoovUssd(item.amountXaf, recipient) : null;

  const sendReference = async () => {
    if (!referenceValid || status !== "initiated" || submit.isPending) return;
    try {
      await submit.mutateAsync({ requestId: item.id, transactionReference: reference });
      setSubmittedLocally(true);
      setNotice(t("Référence envoyée. Aucun crédit n’est ajouté avant la vérification du transfert par l’Admin."));
      void utils.wallet.moovRequests.invalidate().catch(() => undefined);
    } catch { setNotice(t("Référence non envoyée. Vérifiez-la dans le reçu Moov puis actualisez vos demandes.")); }
  };

  return <GlassCard>
    <View style={ui.spread}><Text translate={false} style={ui.cardTitle}>{t("Moov · {0} FCFA", number(item.amountXaf))}</Text><Pill tone={status === "approved" ? "success" : "warning"}>{t(moovStatusLabel[status])}</Pill></View>
    <Text translate={false} style={ui.body}>{t("Cette demande a été créée le {0}.", date(item.createdAt))}</Text>
    {status === "initiated" ? <>
      {code && recipient ? <>
        <Text selectable style={ui.number}>{code}</Text>
        <PrimaryButton title={Platform.OS === "android" ? "Ouvrir le composeur Moov" : "Copier"} secondary icon={Platform.OS === "android" ? "call-outline" : "copy-outline"}
          onPress={() => void (Platform.OS === "android" ? openDialer(buildMoovDialUri(item.amountXaf, recipient)).then((ok) => { if (!ok) setNotice(t("Impossible d’ouvrir le composeur. Composez manuellement le code affiché avec une SIM Moov Tchad.")); }) : copyText(code).then((ok) => setNotice(ok ? t("Code copié.") : t("La copie a échoué. Maintenez le texte pour le sélectionner."))))} />
      </> : null}
      <PaymentProofActions provider="moov" requestId={item.id} amountXaf={item.amountXaf} />
      {showReference
        ? <>
          <Field label="Référence de transaction reçue de Moov" value={reference} onChangeText={setReference} placeholder="Référence du reçu Moov" autoCapitalize="characters" maxLength={64} />
          <PrimaryButton title={submit.isPending ? "Envoi…" : "J’ai payé · envoyer la référence"} onPress={() => void sendReference()} disabled={submit.isPending || !referenceValid} />
        </>
        : <PrimaryButton title="Saisir la référence" secondary onPress={() => setShowReference(true)} />}
    </> : null}
    {item.transactionReference || submittedLocally ? <Text translate={false} style={ui.body}>{t("Référence : {0}.", item.transactionReference ?? reference.trim().toUpperCase())}</Text> : null}
    {status === "approved" ? <InlineNotice tone="success">Les crédits ont été ajoutés après vérification du transfert Moov.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </GlassCard>;
}

export default function CreditsScreen() {
  useThemeContext();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const { number } = useLocalization();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetAmount, setSheetAmount] = useState<number | null>(null);
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const requests = trpc.wallet.airtelRequests.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const moovRequests = trpc.wallet.moovRequests.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const availability = trpc.providers.availability.useQuery(undefined, { staleTime: 60_000 });
  const moovRecipient = availability.data?.moovRecipient ?? null;
  const moovItems = moovRequests.data ?? [];
  if (serverAuthLoading) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: KAM.background }}><ActivityIndicator color={KAM.violet} /></View>;
  if (!serverAuthenticated) return <Redirect href="/login" />;
  return <Screen>
    <ScreenHeader eyebrow="MES CRÉDITS" title="Acheter des crédits" />
    <PrimaryButton title="Retour" secondary icon="arrow-back-outline" onPress={() => router.back()} />
    <GlassCard>
      <Text style={ui.cardTitle}>Mon solde</Text><Text style={ui.number}>{wallet.data?.balanceCredits ?? "…"}</Text><Text style={ui.body}>crédits disponibles</Text>
      <PaymentMethodsBadge />
      <Text style={[ui.body, { fontWeight: "700" }]}>Packs rapides · 1 crédit = 1 FCFA</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }} testID="credits-quick-packs">
        {QUICK_STARTER_PACKS_XAF.map((pack) => <PrimaryButton key={pack} title={`${number(pack)} FCFA`} secondary onPress={() => { setSheetAmount(pack); setSheetOpen(true); }} style={{ flexGrow: 1 }} />)}
      </View>
      <PrimaryButton title="Acheter des crédits" icon="wallet-outline" onPress={() => { setSheetAmount(null); setSheetOpen(true); }} />
      <PrimaryButton title="Actualiser mon solde" secondary onPress={() => void wallet.refetch()} disabled={wallet.isFetching} />
    </GlassCard>
    <CreatorPlanCard onPay={(price) => { setSheetAmount(price); setSheetOpen(true); }} />
    <View style={ui.spread}><Text style={ui.cardTitle}>Mes demandes</Text><PrimaryButton title="Actualiser" secondary disabled={requests.isFetching || moovRequests.isFetching} onPress={() => { void requests.refetch(); void moovRequests.refetch(); void wallet.refetch(); }} /></View>
    {requests.isLoading || moovRequests.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
    {requests.error || moovRequests.error ? <InlineNotice tone="warning">Certaines demandes ne peuvent pas être chargées. Réessayez.</InlineNotice> : null}
    {requests.data?.length === 0 && moovItems.length === 0 ? <InlineNotice tone="muted">Aucune demande pour le moment.</InlineNotice> : null}
    {requests.data?.map((item: RequestView) => <AirtelRequestCard key={`airtel-${item.id}`} item={item} />)}
    {moovItems.map((item: MoovRequestView) => <MoovRequestCard key={`moov-${item.id}`} item={item} recipient={moovRecipient} />)}
    <CryptoRequestsList />
    <ProServiceCard />
    <BuyCreditsSheet visible={sheetOpen} initialAmountXaf={sheetAmount} onClose={() => { setSheetOpen(false); setSheetAmount(null); }} />
  </Screen>;
}
