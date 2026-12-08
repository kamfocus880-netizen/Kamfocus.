import { useThemeContext } from "@/lib/theme-provider";
import { useRef, useState } from "react";
import { ActivityIndicator, Image, Linking, Platform, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { router, Redirect } from "expo-router";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { usePaymentClock } from "@/hooks/use-payment-clock";
import { trpc } from "@/lib/trpc";
import { readAirtelPaymentProof } from "@/lib/airtel-payment-upload";
import { AIRTEL_RECIPIENT, airtelStatusLabel, buildAirtelDialUri, buildAirtelUssd, buildMoovDialUri, buildMoovUssd, moovStatusLabel, parseAirtelAmount, parseMoovAmount, paymentReferenceSchema, type AirtelRequestStatus, type MoovRequestStatus } from "@/shared/payments";
import { RECEIPT_CONTENT_TYPES, RECEIPT_MAX_ATTEMPTS, RECEIPT_MAX_BYTES, receiptIssueLabels, receiptStateLabels, type ReceiptIssue } from "@/shared/airtel-receipt";
import { CREDIT_PACK_PRESETS_XAF, MUSIC_PRICE_CREDITS, VIDEO_CREDITS_PER_SECOND, creditsForXaf, videoCreditsForDuration } from "@/shared/pricing";
import { CryptoPaymentPurchase } from "@/components/crypto-payments";

type RequestView = { id: string; amountXaf: number; quotedCredits: number | null; status: AirtelRequestStatus; transactionReference: string | null; createdAt: Date | string; acceptedAt: Date | string | null; quoteExpiresAt: Date | string | null };
type MoovRequestView = { id: string; amountXaf: number; quotedCredits: number; status: MoovRequestStatus; transactionReference: string | null; createdAt: Date | string; submittedAt: Date | string | null };
type ReceiptView = { hash: string; state: "analysing" | "review" | "mismatch" | "unavailable"; issues: ReceiptIssue[]; reference: string | null; amountXaf: number | null; transactionAt: Date | string | null; recipientMatches: boolean; amountMatches: boolean; dateMatches: boolean; attempts: number; mediaUrl: string | null };
function ReceiptSummary({ receipt }: { receipt: ReceiptView }) {
  const { t, number, date } = useLocalization();
  return <View style={{ gap: 6 }}>
    <InlineNotice tone={receipt.state === "review" ? "warning" : receipt.state === "analysing" ? "muted" : "warning"}>{t(receiptStateLabels[receipt.state])}</InlineNotice>
    {receipt.issues.map(issue => <Text key={issue} style={ui.body}>{t(receiptIssueLabels[issue])}</Text>)}
    {receipt.amountXaf !== null ? <Text translate={false} style={ui.body}>{t("Le montant lu est de {0} FCFA et il est {1}.", number(receipt.amountXaf), t(receipt.amountMatches ? "concordant" : "à vérifier"))}</Text> : null}
    {receipt.transactionAt ? <Text translate={false} style={ui.body}>{t("La date lue est {0} et elle est {1}.", date(receipt.transactionAt), t(receipt.dateMatches ? "concordante" : "à vérifier"))}</Text> : null}
    <Text translate={false} style={ui.body}>{t("Le destinataire est {0}.", t(receipt.recipientMatches ? "concordant" : "non confirmé"))}</Text>
    {receipt.reference ? <Text translate={false} style={ui.body}>{t("La référence lue est {0}.", receipt.reference)}</Text> : null}
  </View>;
}

function AirtelRequestCard({ item }: { item: RequestView }) {
  const { t, number, date } = useLocalization();
  const [acceptedLocally, setAccepted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ uri: string; contentType: string; size: number | null } | null>(null);
  const sending = useRef(false);
  const now = usePaymentClock();
  const accepted = Boolean(item.acceptedAt) || acceptedLocally;
  const utils = trpc.useUtils();
  const accept = trpc.wallet.acceptAirtelQuote.useMutation();
  const proof = trpc.wallet.airtelProof.useQuery({ requestId: item.id }, { enabled: accepted || item.status === "submitted" || item.status === "approved" || item.status === "rejected" });
  const submit = trpc.wallet.submitAirtelProof.useMutation();
  const busy = accept.isPending || submit.isPending;
  const quoteExpired = !accepted && (!item.quoteExpiresAt || new Date(item.quoteExpiresAt).getTime() <= now);
  const canReplace = accepted && (item.status === "quoted" || item.status === "submitted") && proof.data?.state !== "analysing" && (proof.data?.attempts ?? 0) < RECEIPT_MAX_ATTEMPTS;

  const openDial = async () => {
    if (!item.quotedCredits || item.status !== "quoted" || quoteExpired) return;
    setNotice(null);
    try {
      await accept.mutateAsync({ requestId: item.id, expectedCredits: item.quotedCredits });
      setAccepted(true);
      await utils.wallet.airtelRequests.invalidate();
    } catch { setNotice(t("Le tarif n’a pas pu être validé ou a expiré. Actualisez avant de payer.")); return; }
    const uri = buildAirtelDialUri(item.amountXaf);
    try {
      if (Platform.OS === "web" || Platform.OS === "ios") await Linking.openURL(uri);
      else {
        const launcher = await import("expo-intent-launcher");
        await launcher.startActivityAsync("android.intent.action.DIAL", { data: uri });
      }
      setNotice(t("Le composeur ne confirme pas le paiement. À votre retour, ne repayez pas si le transfert a réussi : choisissez sa capture ou prenez une photo du reçu."));
    } catch { setNotice(t("Le composeur n’a pas pu s’ouvrir. Utilisez le code affiché ci-dessous avec une SIM Airtel Tchad. Ne repayer pas au retour si le transfert a réussi.")); }
  };

  const chooseImage = async (source: "library" | "camera") => {
    setNotice(null);
    try {
      if (source === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) { setNotice("Autorisez l’appareil photo pour prendre une photo du reçu."); return; }
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: false, quality: 1 };
      const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const contentType = asset.mimeType ?? (asset.uri.toLowerCase().includes(".png") ? "image/png" : asset.uri.toLowerCase().includes(".webp") ? "image/webp" : "image/jpeg");
      if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(contentType)) { setNotice("Format non pris en charge. Choisissez une image JPEG, PNG ou WebP."); return; }
      if (asset.fileSize && asset.fileSize > RECEIPT_MAX_BYTES) { setNotice("L’image doit faire au maximum 6 Mo."); return; }
      setSelected({ uri: asset.uri, contentType, size: asset.fileSize ?? null });
    } catch { setNotice(t("Impossible d’ouvrir les images ou l’appareil photo.")); }
  };

  const sendProof = async () => {
    if (!selected || !canReplace || sending.current) return;
    sending.current = true;
    try {
      let sizeBytes = selected.size;
      if (!sizeBytes && Platform.OS === "web") sizeBytes = (await (await fetch(selected.uri)).blob()).size;
      if (!sizeBytes && Platform.OS !== "web") {
        const files = await import("expo-file-system/legacy");
        const info = await files.getInfoAsync(selected.uri);
        sizeBytes = info.exists ? info.size : 0;
      }
      if (!sizeBytes || sizeBytes > RECEIPT_MAX_BYTES) { setNotice(t("La taille du fichier est inconnue ou dépasse 6 Mo. Choisissez une autre image.")); return; }
      const dataBase64 = await readAirtelPaymentProof(selected.uri);
      const result = await submit.mutateAsync({ requestId: item.id, contentType: selected.contentType as "image/jpeg" | "image/png" | "image/webp", dataBase64 });
      setSelected(null);
      setNotice(result.autoApproved ? t("Crédits ajoutés immédiatement d’après le reçu.") : t("Preuve envoyée. Le crédit immédiat n’a pas abouti : l’Admin doit vérifier le transfert."));
      await Promise.all([proof.refetch(), utils.wallet.airtelRequests.invalidate(), utils.wallet.summary.invalidate()]);
    } catch { setNotice(t("La preuve n’a pas pu être envoyée. Actualisez son état avant de réessayer, sans effectuer un autre paiement.")); void proof.refetch(); }
    finally { sending.current = false; }
  };

  return <GlassCard>
    <View style={ui.spread}><Text translate={false} style={ui.cardTitle}>{t("{0} FCFA", number(item.amountXaf))}</Text><Pill tone={item.status === "approved" ? "success" : "warning"}>{t(airtelStatusLabel[item.status])}</Pill></View>
    <Text translate={false} style={ui.body}>{t("Cette demande a été créée le {0}.", date(item.createdAt))}</Text>
    {item.quotedCredits ? <Text translate={false} style={ui.body}>{t("{0} crédits proposés.", number(item.quotedCredits))}</Text> : null}
    {item.status === "awaiting_quote" ? <InlineNotice tone="muted">Cette ancienne demande attend un tarif; contactez l’Admin ou annulez-la sans payer.</InlineNotice> : null}
    {item.status === "quoted" && item.quotedCredits ? <>
      <Text translate={false} style={ui.body}>{t("Destinataire Airtel Money : {0}. Transférez {1} FCFA pour {2} crédits.", AIRTEL_RECIPIENT, number(item.amountXaf), number(item.quotedCredits))}</Text>
      <InlineNotice tone="warning">Vérifiez destinataire, montant et frais sur Airtel avant de confirmer. Ne partagez jamais votre PIN. Au retour, ne payez pas à nouveau si la transaction a réussi.</InlineNotice>
      {quoteExpired ? <InlineNotice tone="warning">Ce tarif a expiré. Contactez l’Admin avant tout paiement.</InlineNotice> : null}
      {accepted ? <Text selectable style={ui.body}>{buildAirtelUssd(item.amountXaf)}</Text> : null}
      {!accepted ? <PrimaryButton title={Platform.OS === "web" || Platform.OS === "ios" ? "Valider le tarif et ouvrir le composeur" : "Valider le tarif et ouvrir Airtel"} onPress={() => void openDial()} disabled={busy || quoteExpired} icon="call-outline" /> : null}
    </> : null}
    {accepted && item.status !== "approved" ? <>
      {proof.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {proof.error ? <InlineNotice tone="warning">Le suivi de la preuve n’est pas disponible. Actualisez, sans refaire le transfert.</InlineNotice> : null}
      {proof.data ? <ReceiptSummary receipt={proof.data as ReceiptView} /> : null}
      <PrimaryButton title="Actualiser la preuve" secondary onPress={() => void proof.refetch()} disabled={busy || proof.isFetching} />
      {canReplace ? <>
        <Text translate={false} style={ui.body}>{t("Choisissez une capture du message Airtel ou prenez une photo du reçu. Image JPEG, PNG ou WebP, maximum 6 Mo. Jusqu’à {0} envois.", number(RECEIPT_MAX_ATTEMPTS))}</Text>
        {selected ? <Image source={{ uri: selected.uri }} style={{ width: "100%", height: 220, resizeMode: "contain" }} /> : null}
        <PrimaryButton title="Choisir une capture" secondary onPress={() => void chooseImage("library")} disabled={busy} />
        <PrimaryButton title="Prendre une photo du reçu" secondary onPress={() => void chooseImage("camera")} disabled={busy} />
        {selected ? <><InlineNotice tone="muted">En envoyant cette image, vous autorisez sa lecture automatique et sa consultation par l’Admin pour vérifier ce paiement. Envoyez le message original, sans le modifier, et ne montrez jamais votre code secret.</InlineNotice><PrimaryButton title={busy ? "Envoi…" : "Envoyer la preuve"} onPress={() => void sendProof()} disabled={busy} /></> : null}
      </> : null}
      {proof.data?.state === "analysing" ? <InlineNotice tone="muted">La preuve est en lecture. N’envoyez pas une autre image pendant cette étape.</InlineNotice> : null}
      {proof.data?.attempts != null && proof.data.attempts >= RECEIPT_MAX_ATTEMPTS && proof.data.state !== "analysing" ? <InlineNotice tone="warning">La limite de tentatives est atteinte. Contactez l’Admin.</InlineNotice> : null}
    </> : null}
    {item.transactionReference ? <Text translate={false} style={ui.body}>{t("Référence déjà enregistrée : {0}.", item.transactionReference)}</Text> : null}
    {item.status === "submitted" ? <InlineNotice tone="muted">L’Admin vérifie la réception du transfert. N’effectuez pas un deuxième paiement.</InlineNotice> : null}
    {item.status === "approved" ? <InlineNotice tone="success">Vos crédits ont été ajoutés une seule fois. Ne partagez pas votre PIN.</InlineNotice> : null}
    {item.status === "rejected" ? <InlineNotice tone="warning">Contactez l’Admin si vous avez effectué le transfert. Un refus ne rembourse pas un transfert Airtel.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </GlassCard>;
}

function MoovRequestCard({ item, recipient }: { item: MoovRequestView; recipient: string | null }) {
  const { t, number, date } = useLocalization();
  const [reference, setReference] = useState(item.transactionReference ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [submittedLocally, setSubmittedLocally] = useState(false);
  const [selected, setSelected] = useState<{ uri: string; contentType: string } | null>(null);
  const utils = trpc.useUtils();
  const submit = trpc.wallet.submitMoovPayment.useMutation();
  const proof = trpc.wallet.submitMoovProof.useMutation();
  const referenceValid = paymentReferenceSchema.safeParse(reference).success;
  const status = item.status === "approved" || item.status === "rejected" ? item.status : submittedLocally ? "submitted" : item.status;

  const openDial = async () => {
    if (status !== "initiated" || !recipient) return;
    try {
      const launcher = await import("expo-intent-launcher");
      await launcher.startActivityAsync("android.intent.action.DIAL", { data: buildMoovDialUri(item.amountXaf, recipient) });
      setNotice(t("Le composeur ne confirme pas le paiement. Confirmez dans Moov Money et saisissez la référence seulement si le transfert a réussi."));
    } catch {
      setNotice(t("Impossible d’ouvrir le composeur. Composez manuellement le code affiché avec une SIM Moov Tchad."));
    }
  };

  const sendReference = async () => {
    if (!referenceValid || status !== "initiated" || submit.isPending) return;
    try {
      await submit.mutateAsync({ requestId: item.id, transactionReference: reference });
      setSubmittedLocally(true);
      setNotice(t("Référence envoyée. Aucun crédit n’est ajouté avant la vérification du transfert par l’Admin."));
      void utils.wallet.moovRequests.invalidate().catch(() => undefined);
    } catch {
      setNotice(t("Référence non envoyée. Vérifiez-la dans le reçu Moov puis actualisez vos demandes."));
    }
  };

  return <GlassCard>
    <View style={ui.spread}><Text translate={false} style={ui.cardTitle}>{t("Moov · {0} FCFA", number(item.amountXaf))}</Text><Pill tone={status === "approved" ? "success" : "warning"}>{t(moovStatusLabel[status])}</Pill></View>
    <Text translate={false} style={ui.body}>{t("Demande créée le {0} · {1} crédits proposés.", date(item.createdAt), number(item.quotedCredits))}</Text>
    {status === "initiated" && !recipient ? <InlineNotice tone="warning">Le numéro Moov du destinataire n’est pas disponible pour le moment. Ne payez pas; contactez l’Admin.</InlineNotice> : null}
    {status === "initiated" && recipient ? <>
      <Text translate={false} style={ui.body}>{t("Destinataire Moov Money : {0}. Montant à payer : {1} FCFA.", recipient, number(item.amountXaf))}</Text>
      <Text selectable style={ui.number}>{buildMoovUssd(item.amountXaf, recipient)}</Text>
      <Text translate={false} style={ui.body}>{t("Si le code direct ne fonctionne pas, composez *800# et suivez le menu Moov Money pour payer {0} ({1} FCFA).", recipient, number(item.amountXaf))}</Text>
      <InlineNotice tone="warning">Composez le code avec votre SIM Moov, puis confirmez vous-même dans Moov Money. Kam Focus ne reçoit pas le résultat USSD. Ne saisissez jamais votre PIN dans l’application et ne l’envoyez à personne.</InlineNotice>
      {Platform.OS === "android" ? <PrimaryButton title="Ouvrir le composeur Moov" secondary icon="call-outline" onPress={() => void openDial()} /> : <InlineNotice tone="muted">{t("Sur Web/iOS, le code est affiché pour composition manuelle; l’application ne prétend pas lancer le paiement USSD.")}</InlineNotice>}
      <Field label="Référence de transaction reçue de Moov" value={reference} onChangeText={setReference} placeholder="Référence du reçu Moov" autoCapitalize="characters" maxLength={64} />
      <PrimaryButton title={submit.isPending ? "Envoi…" : "J’ai payé · envoyer la référence"} onPress={() => void sendReference()} disabled={submit.isPending || !referenceValid} />
      <Text style={ui.body}>Ou envoyez la capture du reçu Moov. Si le numéro, le montant et la référence sont nets, les crédits sont ajoutés tout de suite. Sinon l’Admin voit la demande.</Text>
      {selected ? <Image source={{ uri: selected.uri }} style={{ width: "100%", height: 180, resizeMode: "contain" }} /> : null}
      <PrimaryButton title="Choisir la capture du reçu Moov" secondary disabled={proof.isPending} onPress={() => void ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 }).then((result) => {
        const asset = result.assets?.[0];
        if (!result.canceled && asset) setSelected({ uri: asset.uri, contentType: asset.mimeType ?? "image/jpeg" });
      })} />
      {selected ? <PrimaryButton title={proof.isPending ? "Lecture…" : "Envoyer le reçu Moov"} disabled={proof.isPending} onPress={() => void (async () => {
        const dataBase64 = await readAirtelPaymentProof(selected.uri);
        const result = await proof.mutateAsync({ requestId: item.id, contentType: selected.contentType as "image/jpeg" | "image/png" | "image/webp", dataBase64 });
        setSelected(null);
        setNotice(result.autoApproved ? t("Crédits ajoutés immédiatement d’après le reçu.") : t("Le reçu Moov est en file Admin. Aucun second paiement."));
        await Promise.all([utils.wallet.moovRequests.invalidate(), utils.wallet.summary.invalidate()]);
      })()} /> : null}
    </> : null}
    {item.transactionReference || submittedLocally ? <Text translate={false} style={ui.body}>{t("Référence : {0}.", item.transactionReference ?? reference.trim().toUpperCase())}</Text> : null}
    {status === "submitted" ? <InlineNotice tone="muted">Moov vérifie la réception avant d’ajouter les crédits. N’effectuez pas un deuxième paiement.</InlineNotice> : null}
    {status === "approved" ? <InlineNotice tone="success">Les crédits ont été ajoutés après vérification du transfert Moov.</InlineNotice> : null}
    {status === "rejected" ? <InlineNotice tone="warning">La demande a été refusée. Un refus ne rembourse pas un transfert déjà envoyé; contactez l’Admin si vous avez payé.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </GlassCard>;
}

export default function CreditsScreen() {
  useThemeContext();
  const { t, number } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const [amountText, setAmountText] = useState(String(CREDIT_PACK_PRESETS_XAF[0]));
  const [moovAmountText, setMoovAmountText] = useState(String(CREDIT_PACK_PRESETS_XAF[0]));
  const [notice, setNotice] = useState<string | null>(null);
  const [moovNotice, setMoovNotice] = useState<string | null>(null);
  const [fallbackCode, setFallbackCode] = useState<string | null>(null);
  const [pendingMoovRequest, setPendingMoovRequest] = useState<MoovRequestView | null>(null);
  const requestKey = useRef<{ amount: number; key: string } | null>(null);
  const moovRequestKey = useRef<{ amount: number; key: string } | null>(null);
  const starting = useRef(false);
  const moovStarting = useRef(false);
  const utils = trpc.useUtils();
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const requests = trpc.wallet.airtelRequests.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const moovRequests = trpc.wallet.moovRequests.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const moovRequestItems = [
    ...(moovRequests.data ?? []),
    ...(pendingMoovRequest && !moovRequests.data?.some(item => item.id === pendingMoovRequest.id) ? [pendingMoovRequest] : []),
  ];
  const hasOpenMoovRequest = moovRequestItems.some(item => item.status === "initiated" || item.status === "submitted");
  const start = trpc.wallet.startAirtelPayment.useMutation();
  const moovStart = trpc.wallet.startMoovPayment.useMutation();
  const availability = trpc.providers.availability.useQuery(undefined, { staleTime: 60_000 });
  const moovRecipient = availability.data?.moovRecipient ?? null;
  const moovAvailable = Boolean(availability.data?.moovMoney && moovRecipient);
  const moovStartDisabled = moovStart.isPending || hasOpenMoovRequest || !moovRequests.data || Boolean(moovRequests.error) || !moovAvailable;
  const creditPreview = (() => { try { return creditsForXaf(parseAirtelAmount(amountText)); } catch { return null; } })();
  const moovCreditPreview = (() => { try { return creditsForXaf(parseMoovAmount(moovAmountText)); } catch { return null; } })();
  const startPayment = async (preset?: number) => {
    if (!serverAuthenticated || starting.current) return;
    let amount: number;
    try { amount = parseAirtelAmount(preset === undefined ? amountText : String(preset)); } catch { setNotice(t("Saisissez un montant entier de 350 à 500 000 FCFA.")); return; }
    if (!requestKey.current || requestKey.current.amount !== amount) requestKey.current = { amount, key: Crypto.randomUUID() };
    starting.current = true; setNotice(null);
    try {
      const result = await start.mutateAsync({ amountXaf: amount, expectedCredits: creditsForXaf(amount), requestKey: requestKey.current.key });
      requestKey.current = null; setAmountText("");
      const code = buildAirtelUssd(result.amountXaf);
      setFallbackCode(code);
      try {
        if (Platform.OS === "web" || Platform.OS === "ios") await Linking.openURL(buildAirtelDialUri(result.amountXaf));
        else { const launcher = await import("expo-intent-launcher"); await launcher.startActivityAsync("android.intent.action.DIAL", { data: buildAirtelDialUri(result.amountXaf) }); }
        setNotice(t("Le composeur ne confirme pas le paiement. À votre retour, ne repayez pas si le transfert a réussi : choisissez sa capture ou prenez une photo du reçu."));
      } catch { setNotice(t("Le composeur n’a pas pu s’ouvrir. Utilisez le code affiché ci-dessous avec une SIM Airtel Tchad. Ne repayer pas au retour si le transfert a réussi.")); }
      await utils.wallet.airtelRequests.invalidate();
    } catch { setNotice(t("Le paiement n’a pas pu démarrer. Votre clé de demande est conservée : réessayez ou actualisez vos demandes.")); }
    finally { starting.current = false; }
  };
  const startMoovPaymentFlow = async (preset?: number) => {
    if (!serverAuthenticated || moovStarting.current) return;
    if (!moovRequests.data || moovRequests.error) { setMoovNotice(t("Demandes Moov indisponibles.")); return; }
    if (!moovAvailable) { setMoovNotice(t("Le paiement Moov Money est momentanément indisponible. Réessayez plus tard.")); return; }
    if (hasOpenMoovRequest) { setMoovNotice(t("Une demande Moov est déjà ouverte. Utilisez-la dans Mes demandes; ne lancez pas un deuxième paiement.")); return; }
    let amount: number;
    try { amount = parseMoovAmount(preset === undefined ? moovAmountText : String(preset)); }
    catch { setMoovNotice(t("Saisissez un montant entier de 350 à 500 000 FCFA.")); return; }
    if (!moovRequestKey.current || moovRequestKey.current.amount !== amount) {
      moovRequestKey.current = { amount, key: Crypto.randomUUID() };
    }
    moovStarting.current = true;
    setMoovNotice(null);
    try {
      const result = await moovStart.mutateAsync({
        amountXaf: amount,
        expectedCredits: creditsForXaf(amount),
        requestKey: moovRequestKey.current.key,
      });
      moovRequestKey.current = null;
      setPendingMoovRequest({
        id: result.id,
        amountXaf: result.amountXaf,
        quotedCredits: result.quotedCredits,
        status: result.status,
        transactionReference: result.transactionReference,
        createdAt: result.createdAt,
        submittedAt: result.submittedAt,
      });
      setMoovAmountText("");
      if (result.status !== "initiated") {
        setMoovNotice(t("Cette demande existe déjà. Consultez son état dans Mes demandes et ne lancez pas un autre paiement."));
      } else if (Platform.OS === "android") {
        try {
          const launcher = await import("expo-intent-launcher");
          await launcher.startActivityAsync("android.intent.action.DIAL", { data: buildMoovDialUri(result.amountXaf, moovRecipient ?? undefined) });
          setMoovNotice(t("Le composeur ne confirme pas le paiement. Confirmez-le dans Moov Money, puis enregistrez la référence reçue."));
        } catch {
          setMoovNotice(t("La demande est créée. Composez le code Moov affiché dans vos demandes; aucun paiement n’est confirmé par l’application."));
        }
      } else {
        setMoovNotice(t("La demande est créée. Composez manuellement le code Moov affiché dans vos demandes; Web/iOS ne confirme pas un paiement USSD."));
      }
      void moovRequests.refetch().then(query => {
        if (!query.error && query.data?.some(item => item.id === result.id)) setPendingMoovRequest(null);
      }).catch(() => undefined);
    } catch {
      setMoovNotice(t("La demande Moov n’a pas pu démarrer. Actualisez vos demandes avant de réessayer."));
    } finally {
      moovStarting.current = false;
    }
  };
  if (serverAuthLoading) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: KAM.background }}><ActivityIndicator color={KAM.violet} /></View>;
  if (!serverAuthenticated) return <Redirect href="/login" />;
  return <Screen>
    <ScreenHeader eyebrow="MES CRÉDITS" title="Acheter des crédits" subtitle="Choisissez un montant et suivez votre paiement mobile money." />
    <PrimaryButton title="Retour" secondary icon="arrow-back-outline" onPress={() => router.back()} />
    <GlassCard><Text style={ui.cardTitle}>Mon solde</Text><Text style={ui.number}>{wallet.data?.balanceCredits ?? "…"}</Text><Text style={ui.body}>crédits disponibles</Text><PrimaryButton title="Actualiser mon solde" secondary onPress={() => void wallet.refetch()} disabled={wallet.isFetching} /></GlassCard>
    <GlassCard><View style={ui.spread}><Text style={ui.cardTitle}>Airtel Money Tchad</Text><Pill tone="warning">VÉRIFICATION MANUELLE</Pill></View>
      <Text translate={false} style={ui.cardTitle}>{t("1 crédit = 1 FCFA")}</Text>
      <Text translate={false} style={ui.body}>{t("Une vidéo coûte {0} crédits par seconde : {1} crédits pour 8 secondes, {2} pour 1 minute, {3} pour 2 minutes. Une musique coûte {4} crédits. Aucun minimum de solde : créez dès que votre solde couvre la durée choisie.", number(VIDEO_CREDITS_PER_SECOND), number(videoCreditsForDuration(8)), number(videoCreditsForDuration(60)), number(videoCreditsForDuration(120)), number(MUSIC_PRICE_CREDITS))}</Text>
      <Text style={ui.body}>Choisissez un montant pour ouvrir directement le composeur. L’Admin vérifie le transfert avant d’ajouter les crédits.</Text>
      <InlineNotice tone="warning">Le transfert n’ajoute pas automatiquement de crédits. Vérifiez les détails Airtel. Ne partagez jamais votre PIN et ne repayer pas si le paiement a réussi.</InlineNotice>
      <Text translate={false} style={ui.body}>{t("Destinataire : {0}. Appuyer sur une offre valide son tarif et ouvre le téléphone; confirmez vous-même dans Airtel.", AIRTEL_RECIPIENT)}</Text>
      <View style={{ gap: 8 }}>{CREDIT_PACK_PRESETS_XAF.map((amount) => <PrimaryButton key={amount} title={t("{0} crédits · {1} FCFA", number(creditsForXaf(amount)), number(amount))} onPress={() => void startPayment(amount)} disabled={start.isPending} icon="call-outline" />)}</View>
      <Field label="Montant à transférer (FCFA)" value={amountText} onChangeText={setAmountText} placeholder="De 350 à 500 000" keyboardType="number-pad" maxLength={6} />
      {creditPreview !== null ? <Text translate={false} style={ui.body}>{t("Pour ce montant : {0} crédits après réception confirmée.", number(creditPreview))}</Text> : null}
      <Text style={ui.body}>1 FCFA payé = 1 crédit ajouté.</Text>
      <PrimaryButton title={start.isPending ? "Ouverture…" : "Payer par Airtel Money"} onPress={() => void startPayment()} disabled={start.isPending || creditPreview === null} icon="call-outline" />
      {fallbackCode ? <InlineNotice tone="muted"><Text translate={false}>{t("Composez ce code de secours : {0}.", fallbackCode)}</Text></InlineNotice> : null}
      <PrimaryButton title="Contacter l’Admin sur WhatsApp" secondary onPress={() => void Linking.openURL(`https://wa.me/235${AIRTEL_RECIPIENT}`).catch(() => setNotice(t("WhatsApp ne peut pas être ouvert pour le moment.")))} />
      {Platform.OS === "web" || Platform.OS === "ios" ? <Text style={ui.body}>Selon le navigateur ou l’appareil, le composeur peut ne pas s’ouvrir. Le code Airtel est alors visible dans la demande; un iPhone peut demander une confirmation du lien téléphonique.</Text> : null}
      {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
    </GlassCard>
    <GlassCard>
      <View style={ui.spread}><Text style={ui.cardTitle}>Moov Money Tchad</Text><Pill tone="warning">VÉRIFICATION MANUELLE</Pill></View>
      <Text translate={false} style={ui.cardTitle}>{t("1 crédit = 1 FCFA")}</Text>
      {moovAvailable && moovRecipient
        ? <Text translate={false} style={ui.body}>{t("Destinataire : {0}. Code Moov : *800*1*{0}*montant#.", moovRecipient)}</Text>
        : availability.data ? <InlineNotice tone="warning">Le paiement Moov est masqué tant que KAM_FOCUS_MOOV_RECIPIENT ne contient pas votre numéro Moov.</InlineNotice> : null}
      <Text style={ui.body}>L’application ouvre le composeur Android avec le montant choisi. Vérifiez le bénéficiaire et les frais, puis confirmez vous-même dans Moov Money. Les crédits ne sont ajoutés qu’après vérification du transfert par l’Admin.</Text>
      <InlineNotice tone="warning">Le code USSD ne confirme pas le paiement. Ne partagez jamais votre PIN Moov et ne le saisissez pas dans Kam Focus.</InlineNotice>
      <View style={{ gap: 8 }}>
        {CREDIT_PACK_PRESETS_XAF.map((amount) => <PrimaryButton key={amount} title={t("{0} crédits · {1} FCFA", number(creditsForXaf(amount)), number(amount))} onPress={() => void startMoovPaymentFlow(amount)} disabled={moovStartDisabled} icon="call-outline" />)}
      </View>
      <Field label="Montant Moov à payer (FCFA)" value={moovAmountText} onChangeText={setMoovAmountText} placeholder="De 350 à 500 000" keyboardType="number-pad" maxLength={6} />
      {moovCreditPreview !== null ? <Text translate={false} style={ui.body}>{t("Pour ce montant : {0} crédits après réception confirmée.", number(moovCreditPreview))}</Text> : null}
      <Text style={ui.body}>1 FCFA payé = 1 crédit ajouté.</Text>
      <PrimaryButton title={moovStart.isPending ? "Préparation…" : "Payer par Moov Money"} onPress={() => void startMoovPaymentFlow()} disabled={moovStartDisabled || moovCreditPreview === null} icon="call-outline" />
      {hasOpenMoovRequest ? <InlineNotice tone="warning">Une demande Moov est déjà ouverte. Utilisez-la dans Mes demandes; ne lancez pas un deuxième paiement.</InlineNotice> : null}
      {moovNotice ? <InlineNotice tone="muted"><Text translate={false}>{moovNotice}</Text></InlineNotice> : null}
    </GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Mes demandes</Text><PrimaryButton title="Actualiser" secondary disabled={requests.isFetching || moovRequests.isFetching} onPress={() => { void requests.refetch(); void moovRequests.refetch(); void wallet.refetch(); }} /></View>
    {requests.isLoading || moovRequests.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
    {requests.error || moovRequests.error ? <InlineNotice tone="warning">Certaines demandes ne peuvent pas être chargées. Réessayez.</InlineNotice> : null}
    {requests.data?.length === 0 && moovRequestItems.length === 0 ? <InlineNotice tone="muted">Aucune demande pour le moment.</InlineNotice> : null}
    {requests.data?.map((item: RequestView) => <AirtelRequestCard key={`airtel-${item.id}`} item={item} />)}
    {moovRequestItems.map((item: MoovRequestView) => <MoovRequestCard key={`moov-${item.id}`} item={item} recipient={moovRecipient} />)}
    <CryptoPaymentPurchase />
    <GlassCard><Text style={ui.cardTitle}>Autres moyens</Text><View style={ui.spread}><Text style={ui.body}>Carte bancaire</Text><Pill tone="warning">EN DÉVELOPPEMENT</Pill></View><Text style={ui.body}>Aucun paiement par carte ne peut être lancé pour le moment.</Text></GlassCard>
  </Screen>;
}
