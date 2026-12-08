import { useRef, useState } from "react";
import { ActivityIndicator, Image, Linking, Platform, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { InlineNotice, KAM, PrimaryButton } from "@/components/kam-focus-ui";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { trpc } from "@/lib/trpc";
import { readAirtelPaymentProof } from "@/lib/airtel-payment-upload";
import { AIRTEL_RECIPIENT } from "@/shared/payments";
import { RECEIPT_CONTENT_TYPES, RECEIPT_MAX_ATTEMPTS, RECEIPT_MAX_BYTES, receiptIssueLabels, receiptStateLabels, type ReceiptIssue } from "@/shared/airtel-receipt";

type Provider = "airtel" | "moov";
type ProofView = { state: "analysing" | "review" | "mismatch" | "unavailable"; issues: ReceiptIssue[]; attempts: number };

/**
 * The two actions shown only once a mobile money payment has been launched:
 * upload the receipt screenshot, or open a claim ("Réclamation") with the Admin on WhatsApp.
 */
export function PaymentProofActions({ provider, requestId, amountXaf, onSent }: { provider: Provider; requestId: string; amountXaf: number; onSent?: () => void }) {
  const { t } = useLocalization();
  const [selected, setSelected] = useState<{ uri: string; contentType: string; size: number | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sending = useRef(false);
  const utils = trpc.useUtils();
  const airtelSubmit = trpc.wallet.submitAirtelProof.useMutation();
  const moovSubmit = trpc.wallet.submitMoovProof.useMutation();
  const airtelProof = trpc.wallet.airtelProof.useQuery({ requestId }, { enabled: provider === "airtel" });
  const proof = provider === "airtel" ? (airtelProof.data as ProofView | undefined) : undefined;
  const busy = airtelSubmit.isPending || moovSubmit.isPending;
  const analysing = proof?.state === "analysing";
  const limitReached = (proof?.attempts ?? 0) >= RECEIPT_MAX_ATTEMPTS;

  const chooseImage = async () => {
    setNotice(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const contentType = asset.mimeType ?? (asset.uri.toLowerCase().includes(".png") ? "image/png" : asset.uri.toLowerCase().includes(".webp") ? "image/webp" : "image/jpeg");
      if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(contentType)) { setNotice("Format non pris en charge. Choisissez une image JPEG, PNG ou WebP."); return; }
      if (asset.fileSize && asset.fileSize > RECEIPT_MAX_BYTES) { setNotice("L’image doit faire au maximum 6 Mo."); return; }
      setSelected({ uri: asset.uri, contentType, size: asset.fileSize ?? null });
    } catch { setNotice(t("Impossible d’ouvrir les images ou l’appareil photo.")); }
  };

  const send = async () => {
    if (!selected || sending.current || analysing || limitReached) return;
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
      const input = { requestId, contentType: selected.contentType as "image/jpeg" | "image/png" | "image/webp", dataBase64 };
      const result = provider === "airtel" ? await airtelSubmit.mutateAsync(input) : await moovSubmit.mutateAsync(input);
      setSelected(null);
      setNotice(result.autoApproved ? t("Crédits ajoutés immédiatement d’après le reçu.") : t("Capture envoyée. L’Admin vérifie le paiement."));
      await Promise.all([
        provider === "airtel" ? airtelProof.refetch() : Promise.resolve(),
        utils.wallet.airtelRequests.invalidate(),
        utils.wallet.moovRequests.invalidate(),
        utils.wallet.summary.invalidate(),
      ]);
      onSent?.();
    } catch { setNotice(t("La preuve n’a pas pu être envoyée. Actualisez son état avant de réessayer, sans effectuer un autre paiement.")); if (provider === "airtel") void airtelProof.refetch(); }
    finally { sending.current = false; }
  };

  const claim = async () => {
    const operator = provider === "airtel" ? "Airtel Money" : "Moov Money";
    const text = `Réclamation Kam Focus · ${operator} · ${amountXaf} FCFA · demande ${requestId}`;
    try { await Linking.openURL(`https://wa.me/235${AIRTEL_RECIPIENT}?text=${encodeURIComponent(text)}`); }
    catch { setNotice(t("WhatsApp ne peut pas être ouvert pour le moment.")); }
  };

  return <View style={{ gap: 10 }}>
    {proof ? <InlineNotice tone={proof.state === "analysing" ? "muted" : "warning"}>{t(receiptStateLabels[proof.state])}</InlineNotice> : null}
    {proof?.issues.map(issue => <Text key={issue} style={{ color: KAM.muted, fontSize: 12 }}>{t(receiptIssueLabels[issue])}</Text>)}
    {selected ? <Image source={{ uri: selected.uri }} style={{ width: "100%", height: 180, resizeMode: "contain" }} /> : null}
    {selected
      ? <PrimaryButton title={busy ? "Envoi…" : "Envoyer la capture"} icon="send-outline" onPress={() => void send()} disabled={busy || analysing || limitReached} />
      : <PrimaryButton title="Importer la capture" icon="image-outline" onPress={() => void chooseImage()} disabled={busy || analysing || limitReached} />}
    {busy ? <ActivityIndicator color={KAM.violet} /> : null}
    {limitReached ? <InlineNotice tone="warning">{t("La limite de tentatives est atteinte. Contactez l’Admin.")}</InlineNotice> : null}
    <PrimaryButton title="Réclamation" secondary icon="chatbubble-ellipses-outline" onPress={() => void claim()} />
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </View>;
}
