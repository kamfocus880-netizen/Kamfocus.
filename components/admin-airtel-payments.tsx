import { useState } from "react";
import { ActivityIndicator, Image, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { usePaymentClock } from "@/hooks/use-payment-clock";
import { trpc } from "@/lib/trpc";
import { airtelStatusLabel, type AirtelRequestStatus } from "@/shared/payments";
import { receiptIssueLabels, receiptStateLabels, type ReceiptIssue } from "@/shared/airtel-receipt";
import { creditsForXaf } from "@/shared/pricing";

type AdminRequest = { id: string; userId: number; userName: string | null; userEmail: string | null; requiresReceipt: boolean; amountXaf: number; quotedCredits: number | null; status: AirtelRequestStatus; transactionReference: string | null; autoApproved?: boolean; createdAt: Date | string; acceptedAt: Date | string | null; quoteExpiresAt: Date | string | null };
type ReceiptView = { hash: string; state: "analysing" | "review" | "mismatch" | "unavailable"; issues: ReceiptIssue[]; reference: string | null; amountXaf: number | null; transactionAt: Date | string | null; recipientMatches: boolean; amountMatches: boolean; dateMatches: boolean; attempts: number; mediaUrl: string | null };

function AdminPaymentRow({ item }: { item: AdminRequest }) {
  const query = trpc.admin.airtelProof.useQuery({ requestId: item.id }, { enabled: item.status === "submitted" || item.status === "approved" || item.status === "rejected" });
  const receipt = query.data;
  return <AdminPaymentControls key={`${receipt?.hash ?? "legacy"}:${receipt?.reference ?? item.transactionReference ?? ""}`} item={item} receipt={receipt} receiptLoading={query.isLoading} receiptError={Boolean(query.error)} receiptFetching={query.isFetching} refreshReceipt={() => { void query.refetch(); }} />;
}

function AdminPaymentControls({ item, receipt, receiptLoading, receiptError, receiptFetching, refreshReceipt }: { item: AdminRequest; receipt: ReceiptView | null | undefined; receiptLoading: boolean; receiptError: boolean; receiptFetching: boolean; refreshReceipt: () => void }) {
  const utils = trpc.useUtils();
  const reverse = trpc.admin.reverseAirtelAuto.useMutation();
  const { t, number, date } = useLocalization();
  const [receivedReference, setReceivedReference] = useState(receipt?.reference ?? item.transactionReference ?? "");
  const [confirmation, setConfirmation] = useState<"rejected" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const quote = trpc.admin.quoteAirtel.useMutation();
  const review = trpc.admin.reviewAirtel.useMutation();
  const busy = quote.isPending || review.isPending;
  const now = usePaymentClock();
  const canQuote = item.status === "awaiting_quote" || (item.status === "quoted" && !item.acceptedAt && (!item.quoteExpiresAt || new Date(item.quoteExpiresAt).getTime() <= now));
  const calculatedCredits = (() => { try { return creditsForXaf(item.amountXaf); } catch { return null; } })();
  const hasProof = Boolean(receipt);

  const sendQuote = async () => {
    if (calculatedCredits === null) { setNotice(t("Montant invalide.")); return; }
    try { await quote.mutateAsync({ requestId: item.id, credits: calculatedCredits, expectedAmountXaf: item.amountXaf }); setNotice(t("Tarif proposé ; aucun crédit ajouté.")); await utils.admin.airtelRequests.invalidate(); }
    catch { setNotice(t("Tarif non proposé. Actualisez et réessayez.")); }
  };

  const decide = async (decision: "approved" | "rejected") => {
    if (decision === "approved" && (!item.quotedCredits || !receivedReference.trim() || receiptLoading || (!receiptError && item.requiresReceipt && !hasProof) || (hasProof && !receipt?.hash))) {
      setNotice(t("Vérifiez la preuve chargée et saisissez le TID visible dans l’historique Airtel.")); return;
    }
    if (decision === "rejected" && confirmation !== "rejected") { setConfirmation("rejected"); setNotice(null); return; }
    try {
      const result = await review.mutateAsync({
        requestId: item.id,
        decision,
        ...(hasProof ? { proofHash: receipt!.hash } : {}),
        ...(receiptError ? { adminManualOverride: true } : {}),
        ...(decision === "approved" ? { confirmedAmountXaf: item.amountXaf, expectedCredits: item.quotedCredits!, expectedReference: receivedReference.trim(), receivedInAirtel: true } : {}),
      });
      setConfirmation(null); setNotice(result.credited ? t("Le compte a reçu {0} crédits.", number(result.credited)) : t("Décision enregistrée ; aucun nouveau crédit ajouté."));
      await Promise.all([utils.admin.airtelRequests.invalidate(), utils.wallet.summary.invalidate()]);
    } catch { setConfirmation(null); setNotice(t("Décision non enregistrée. Actualisez la demande.")); }
  };

  return <View style={{ gap: 9, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 14 }}>
    <View style={ui.spread}><View style={{ flex: 1, gap: 2 }}><Text translate={false} style={ui.cardTitle}>{item.userName?.trim() || item.userEmail || `${t("Compte")} ${item.userId}`}</Text><Text translate={false} style={ui.body}>{t("Le compte {0} est associé à une demande de {1} FCFA.", String(item.userId), number(item.amountXaf))}</Text></View><Pill tone={item.status === "approved" ? "success" : "warning"}>{t(airtelStatusLabel[item.status])}</Pill></View>
    <Text translate={false} style={ui.body}>{t("Cette demande a été créée le {0}.", date(item.createdAt))}</Text>
    {item.quotedCredits ? <Text translate={false} style={ui.body}>{t("Le montant est de {0} FCFA et le crédit proposé est de {1} crédits.", number(item.amountXaf), number(item.quotedCredits))}</Text> : null}
    <Text selectable translate={false} style={ui.body}>{t("Demande : {0}", item.id)}</Text>
    {item.transactionReference ? <Text selectable translate={false} style={ui.body}>{t("Le TID enregistré est {0}.", item.transactionReference)}</Text> : null}
    {canQuote ? <><Text translate={false} style={ui.body}>{t("Un tarif fixe de {0} crédits est calculé.", number(calculatedCredits ?? 0))}</Text><PrimaryButton title="Proposer le tarif" onPress={() => void sendQuote()} disabled={busy || calculatedCredits === null} /></> : null}
    {item.status === "quoted" && item.acceptedAt ? <><InlineNotice tone="warning">Tarif accepté. Un refus n’annule pas un transfert.</InlineNotice>{confirmation === "rejected" ? <InlineNotice tone="warning">Confirmez la clôture sans crédit.</InlineNotice> : null}<PrimaryButton title={confirmation === "rejected" ? "Confirmer la clôture sans crédits" : "Clore après contact"} secondary disabled={busy} onPress={() => void decide("rejected")} />{confirmation ? <PrimaryButton title="Annuler" secondary disabled={busy} onPress={() => setConfirmation(null)} /> : null}</> : null}
    {receiptLoading ? <ActivityIndicator /> : null}
    {receiptError ? <InlineNotice tone="warning">Preuve non chargée. Vous pouvez vérifier le TID dans l’historique Airtel; la demande doit déjà avoir une capture enregistrée.</InlineNotice> : null}
    {item.status === "submitted" ? <PrimaryButton title="Actualiser la preuve" secondary onPress={refreshReceipt} disabled={receiptFetching || busy} /> : null}
    {receipt ? <>
      <InlineNotice tone={receipt.state === "review" && receipt.issues.length === 0 ? "muted" : "warning"}>{t(receiptStateLabels[receipt.state])}</InlineNotice>
      {receipt.mediaUrl ? <Image source={{ uri: receipt.mediaUrl }} style={{ width: "100%", height: 220, resizeMode: "contain" }} /> : <Text style={ui.body}>Reçu indisponible en aperçu.</Text>}
      <Text translate={false} style={ui.body}>{t("L’IA a lu la date {0} ; elle est {1}.", receipt.transactionAt ? date(receipt.transactionAt) : t("illisible"), t(receipt.dateMatches ? "concordante" : "à vérifier"))}</Text>
      <Text translate={false} style={ui.body}>{t("L’IA a lu le montant {0} ; il est {1}, et le numéro du destinataire est {2}.", receipt.amountXaf == null ? t("illisible") : `${number(receipt.amountXaf)} FCFA`, t(receipt.amountMatches ? "concordant" : "à vérifier"), t(receipt.recipientMatches ? "concordant" : "non confirmé"))}</Text>
      <Text selectable translate={false} style={ui.body}>{t("Le TID lu est {0}.", receipt.reference ?? t("non lu"))}</Text>
      {receipt.issues.map(issue => <InlineNotice key={issue} tone="warning">{t(receiptIssueLabels[issue])}</InlineNotice>)}
      {receipt.state === "analysing" ? <InlineNotice tone="warning">Lecture automatique en cours ; contrôlez manuellement le reçu et l’historique Airtel.</InlineNotice> : null}
    </> : null}
    {item.status === "submitted" ? <>
      <InlineNotice tone="warning">La lecture IA n’autorise aucun crédit. Vérifiez le transfert dans l’historique du compte Airtel, puis confirmez explicitement. Aucun PIN client.</InlineNotice>
      <Field label="TID vérifié dans Airtel" value={receivedReference} onChangeText={value => { setReceivedReference(value); setConfirmation(null); }} placeholder="TID Airtel" autoCapitalize="characters" maxLength={64} />
      <PrimaryButton title={t("J’ai vérifié le transfert Airtel et je crédite {0} crédits.", number(item.quotedCredits ?? 0))} onPress={() => void decide("approved")} disabled={busy || receiptLoading || (!receiptError && item.requiresReceipt && !hasProof) || !item.quotedCredits || !receivedReference.trim()} />
      {confirmation === "rejected" ? <InlineNotice tone="warning">Confirmez le refus. Aucun crédit ne sera ajouté.</InlineNotice> : null}
      <PrimaryButton title={confirmation === "rejected" ? "Confirmer le refus" : "Refuser la demande"} secondary onPress={() => void decide("rejected")} disabled={busy} />
      {confirmation ? <PrimaryButton title="Annuler" secondary onPress={() => setConfirmation(null)} disabled={busy} /> : null}
    </> : null}
    {item.status === "approved" && item.autoApproved ? <InlineNotice tone="success">Crédits ajoutés automatiquement d’après le reçu. Vous pouvez les retirer si le reçu est faux.</InlineNotice> : null}
    {item.status === "approved" && item.autoApproved ? <PrimaryButton title="Annuler le crédit automatique" secondary disabled={reverse.isPending} onPress={() => void reverse.mutateAsync({ requestId: item.id }).then(() => utils.admin.airtelRequests.invalidate())} /> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </View>;
}

export function AdminAirtelPayments({ allowed }: { allowed: boolean }) {
  const { t } = useLocalization();
  type Cursor = { createdAt: Date; id: string };
  const [filter, setFilter] = useState<"pending" | "history" | "all">("pending");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [previous, setPrevious] = useState<(Cursor | null)[]>([]);
  const requests = trpc.admin.airtelRequests.useQuery({ filter, cursor: cursor ?? undefined }, { enabled: allowed, refetchInterval: allowed ? 15_000 : false });
  const reset = (nextFilter: "pending" | "history" | "all") => { setFilter(nextFilter); setCursor(null); setPrevious([]); };
  if (!allowed) return null;
  return <GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Achats Airtel Money</Text><Pill tone="warning">CONTRÔLE MANUEL</Pill></View>
    <Text translate={false} style={ui.body}>{t("1 crédit = 1 FCFA. Contrôlez l’historique Airtel ; aucun PIN client demandé.")}</Text>
    <View style={ui.row}><PrimaryButton title="À traiter" secondary={filter !== "pending"} onPress={() => reset("pending")} /><PrimaryButton title="Historique" secondary={filter !== "history"} onPress={() => reset("history")} /><PrimaryButton title="Toutes" secondary={filter !== "all"} onPress={() => reset("all")} /></View>
    <PrimaryButton title="Actualiser" icon="refresh-outline" secondary onPress={() => { reset(filter); void requests.refetch(); }} disabled={requests.isFetching} />
    {requests.isLoading ? <ActivityIndicator /> : null}{requests.error ? <InlineNotice tone="warning">Demandes indisponibles.</InlineNotice> : null}{requests.data?.items.length === 0 ? <InlineNotice tone="muted">Aucune demande.</InlineNotice> : null}{requests.data?.items.map((item: AdminRequest) => <AdminPaymentRow key={item.id} item={item} />)}
    <View style={ui.row}>{previous.length ? <PrimaryButton title="Précédentes" secondary disabled={requests.isFetching} onPress={() => { setCursor(previous[previous.length - 1]); setPrevious(previous.slice(0, -1)); }} /> : null}{requests.data?.nextCursor ? <PrimaryButton title="Suivantes" secondary disabled={requests.isFetching} onPress={() => { setPrevious([...previous, cursor]); setCursor(requests.data!.nextCursor); }} /> : null}</View>
  </GlassCard>;
}
