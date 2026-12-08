import { useRef, useState } from "react";
import { KeyboardAvoidingView, Linking, Modal, Platform, ScrollView, Share, View } from "react-native";
import * as Crypto from "expo-crypto";
import { Field, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { CryptoPaymentForm, CryptoRequestsList } from "@/components/crypto-payments";
import { PaymentProofActions } from "@/components/payment-proof-actions";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { trpc } from "@/lib/trpc";
import { MOOV_RECIPIENT, buildAirtelDialUri, buildAirtelUssd, buildMoovDialUri, buildMoovUssd, parseAirtelAmount, parseMoovAmount } from "@/shared/payments";
import { CREDIT_PACK_PRESETS_XAF, creditsForXaf } from "@/shared/pricing";

type Step = "method" | "mobile" | "crypto" | "done";
type Operator = "moov" | "airtel";
type Launched = { operator: Operator; requestId: string; amountXaf: number; code: string; opened: boolean };

async function copyText(value: string): Promise<boolean> {
  try {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) { await navigator.clipboard.writeText(value); return true; }
    await Share.share({ message: value });
    return true;
  } catch { return false; }
}

/** Opens the phone dialer with a USSD `tel:` link. Returns false when the platform could not open it. */
async function openDialer(uri: string): Promise<boolean> {
  try {
    if (Platform.OS === "android") {
      const launcher = await import("expo-intent-launcher");
      await launcher.startActivityAsync("android.intent.action.DIAL", { data: uri });
    } else await Linking.openURL(uri);
    return true;
  } catch { return false; }
}

export function BuyCreditsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  useThemeContext();
  const { t, number } = useLocalization();
  const [step, setStep] = useState<Step>("method");
  const [operator, setOperator] = useState<Operator>("moov");
  const [amountText, setAmountText] = useState(String(CREDIT_PACK_PRESETS_XAF[0]));
  const [notice, setNotice] = useState<string | null>(null);
  const [launched, setLaunched] = useState<Launched | null>(null);
  const keys = useRef<{ operator: Operator; amount: number; key: string } | null>(null);
  const starting = useRef(false);
  const utils = trpc.useUtils();
  const moovRequests = trpc.wallet.moovRequests.useQuery(undefined, { enabled: visible });
  const availability = trpc.providers.availability.useQuery(undefined, { staleTime: 60_000 });
  const startAirtel = trpc.wallet.startAirtelPayment.useMutation();
  const startMoov = trpc.wallet.startMoovPayment.useMutation();
  // Same recipient as the server; falls back to the Moov merchant number if the config call is unavailable.
  const moovRecipient = availability.data?.moovRecipient ?? MOOV_RECIPIENT;
  const moovAvailable = !availability.data || Boolean(availability.data.moovMoney);
  // The server allows one open Moov request at a time: an unpaid one is resumed instead of blocking the purchase.
  const openMoov = moovRequests.data?.find(item => item.status === "initiated") ?? null;
  const reviewingMoov = Boolean(moovRequests.data?.some(item => item.status === "submitted"));
  const pending = startAirtel.isPending || startMoov.isPending;
  const resuming = operator === "moov" && openMoov !== null;
  const credits = (() => { try { return creditsForXaf(resuming ? openMoov.amountXaf : operator === "moov" ? parseMoovAmount(amountText) : parseAirtelAmount(amountText)); } catch { return null; } })();
  const operatorBlocked = operator === "moov" && (!moovAvailable || reviewingMoov || moovRequests.isLoading);

  const close = () => { setStep("method"); setNotice(null); setLaunched(null); setAmountText(String(CREDIT_PACK_PRESETS_XAF[0])); onClose(); };

  const buy = async () => {
    if (starting.current || credits === null || operatorBlocked) return;
    if (resuming && openMoov) {
      starting.current = true; setNotice(null);
      try {
        const opened = await openDialer(buildMoovDialUri(openMoov.amountXaf, moovRecipient));
        setLaunched({ operator: "moov", requestId: openMoov.id, amountXaf: openMoov.amountXaf, code: buildMoovUssd(openMoov.amountXaf, moovRecipient), opened });
        setStep("done");
      } finally { starting.current = false; }
      return;
    }
    const amount = operator === "moov" ? parseMoovAmount(amountText) : parseAirtelAmount(amountText);
    if (!keys.current || keys.current.operator !== operator || keys.current.amount !== amount) keys.current = { operator, amount, key: Crypto.randomUUID() };
    starting.current = true; setNotice(null);
    try {
      let requestId: string; let code: string; let uri: string;
      if (operator === "airtel") {
        const result = await startAirtel.mutateAsync({ amountXaf: amount, expectedCredits: creditsForXaf(amount), requestKey: keys.current.key });
        requestId = result.id; code = buildAirtelUssd(result.amountXaf); uri = buildAirtelDialUri(result.amountXaf);
      } else {
        const result = await startMoov.mutateAsync({ amountXaf: amount, expectedCredits: creditsForXaf(amount), requestKey: keys.current.key });
        if (result.status !== "initiated") { setNotice(t("Cette demande existe déjà. Consultez son état dans Mes demandes et ne lancez pas un autre paiement.")); await utils.wallet.moovRequests.invalidate(); return; }
        requestId = result.id; code = buildMoovUssd(result.amountXaf, moovRecipient); uri = buildMoovDialUri(result.amountXaf, moovRecipient);
      }
      keys.current = null;
      const opened = await openDialer(uri);
      setLaunched({ operator, requestId, amountXaf: amount, code, opened });
      setStep("done");
      await Promise.all([utils.wallet.airtelRequests.invalidate(), utils.wallet.moovRequests.invalidate()]);
    } catch { setNotice(t("Le paiement n’a pas pu démarrer. Votre clé de demande est conservée : réessayez ou actualisez vos demandes.")); }
    finally { starting.current = false; }
  };

  const back = () => { setNotice(null); setStep("method"); };
  const title = step === "method" ? "Acheter des crédits" : step === "mobile" ? "Mobile Money" : step === "crypto" ? "Crypto" : "Paiement lancé";

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <Pressable accessibilityLabel="Fermer" onPress={close} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "88%", backgroundColor: KAM.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: KAM.border, width: "100%", maxWidth: 560, alignSelf: "center" }}>
        <View style={[ui.spread, { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 }]}>
          <Text style={ui.cardTitle}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={close} hitSlop={12}><Text style={{ color: KAM.muted, fontSize: 22, fontWeight: "700" }} translate={false}>✕</Text></Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 32, gap: 12 }}>
          {step === "method" ? <>
            <PrimaryButton title="Mobile Money" icon="phone-portrait-outline" onPress={() => setStep("mobile")} />
            <PrimaryButton title="Crypto" icon="logo-bitcoin" secondary onPress={() => setStep("crypto")} />
          </> : null}

          {step === "mobile" ? <>
            <View style={ui.row}>
              <PrimaryButton style={{ flex: 1 }} title="Moov Money" secondary={operator !== "moov"} onPress={() => { setOperator("moov"); setNotice(null); }} />
              <PrimaryButton style={{ flex: 1 }} title="Airtel Money" secondary={operator !== "airtel"} onPress={() => { setOperator("airtel"); setNotice(null); }} />
            </View>
            {resuming && openMoov ? <>
              <Text translate={false} style={ui.cardTitle}>{t("{0} FCFA", number(openMoov.amountXaf))}</Text>
              <InlineNotice tone="muted">{t("Demande Moov en cours : {0} FCFA.", number(openMoov.amountXaf))}</InlineNotice>
            </> : <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {CREDIT_PACK_PRESETS_XAF.map((amount) => <PrimaryButton key={amount} style={{ minWidth: 120, flexGrow: 1 }} title={t("{0} FCFA", number(amount))} secondary={amountText !== String(amount)} onPress={() => setAmountText(String(amount))} />)}
              </View>
              <Field label="Montant (FCFA)" value={amountText} onChangeText={setAmountText} placeholder="De 350 à 500 000" keyboardType="number-pad" maxLength={6} />
              {credits !== null ? <Text translate={false} style={ui.cardTitle}>{t("{0} crédits", number(credits))}</Text> : <InlineNotice tone="warning">Saisissez un montant entier de 350 à 500 000 FCFA.</InlineNotice>}
            </>}
            {operator === "moov" && !moovAvailable ? <InlineNotice tone="warning">Le paiement Moov Money est momentanément indisponible. Réessayez plus tard.</InlineNotice> : null}
            {operator === "moov" && reviewingMoov ? <InlineNotice tone="warning">Votre paiement Moov est en cours de vérification.</InlineNotice> : null}
            <PrimaryButton title={pending ? "Ouverture…" : "Acheter"} icon="call-outline" onPress={() => void buy()} disabled={pending || credits === null || operatorBlocked} />
            <InlineNotice tone="warning">Ne partagez jamais votre PIN.</InlineNotice>
            {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
            <PrimaryButton title="Retour" secondary onPress={back} />
          </> : null}

          {step === "done" && launched ? <>
            <Text translate={false} style={ui.cardTitle}>{t("{0} FCFA", number(launched.amountXaf))}</Text>
            {!launched.opened || Platform.OS !== "android" ? <>
              <Text selectable translate={false} style={ui.number}>{launched.code}</Text>
              <PrimaryButton title="Copier" secondary icon="copy-outline" onPress={() => void copyText(launched.code).then((ok) => setNotice(ok ? t("Code copié.") : t("La copie a échoué. Maintenez le texte pour le sélectionner.")))} />
            </> : null}
            <PaymentProofActions provider={launched.operator} requestId={launched.requestId} amountXaf={launched.amountXaf} />
            {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
            <PrimaryButton title="Fermer" secondary onPress={close} />
          </> : null}

          {step === "crypto" ? <>
            <CryptoPaymentForm onClose={close} />
            <CryptoRequestsList />
            <PrimaryButton title="Retour" secondary onPress={back} />
          </> : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
