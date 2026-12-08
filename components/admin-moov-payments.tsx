import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { moovStatusLabel, paymentReferenceSchema, type MoovRequestStatus } from "@/shared/payments";

type AdminRequest = {
  id: string;
  userId: number;
  userName: string | null;
  userEmail: string | null;
  amountXaf: number;
  quotedCredits: number;
  status: MoovRequestStatus;
  autoApproved?: boolean;
  transactionReference: string | null;
  createdAt: Date | string;
  submittedAt: Date | string | null;
  autoApproveReason?: string | null;
};

function AdminPaymentRow({ item, recipient }: { item: AdminRequest; recipient: string }) {
  const { t, number, date } = useLocalization();
  const [reference, setReference] = useState(item.transactionReference ?? "");
  const [confirmReject, setConfirmReject] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const review = trpc.admin.reviewMoov.useMutation();
  const reverse = trpc.admin.reverseMoovAuto.useMutation();
  const utils = trpc.useUtils();
  const validReference = paymentReferenceSchema.safeParse(reference).success
    && reference.trim().toUpperCase() === item.transactionReference;

  const decide = async (decision: "approved" | "rejected") => {
    if (decision === "approved" && (!validReference || item.status !== "submitted")) {
      setNotice(t("Confirmez la référence exacte après vérification dans l’historique Moov."));
      return;
    }
    if (decision === "rejected" && !confirmReject) {
      setConfirmReject(true);
      setNotice(null);
      return;
    }
    try {
      const result = await review.mutateAsync({
        requestId: item.id,
        decision,
        ...(decision === "approved" ? {
          confirmedAmountXaf: item.amountXaf,
          expectedCredits: item.quotedCredits,
          expectedReference: reference,
          verifiedInMoov: true,
        } : {}),
      });
      setConfirmReject(false);
      setNotice(result.credited
        ? t("Le compte a reçu {0} crédits.", number(result.credited))
        : t("Décision enregistrée; aucun nouveau crédit ajouté."));
      await Promise.all([utils.admin.moovRequests.invalidate(), utils.wallet.summary.invalidate()]);
    } catch {
      setConfirmReject(false);
      setNotice(t("Décision non enregistrée. Actualisez la demande et revérifiez le paiement."));
    }
  };

  return <View style={{ gap: 9, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 14 }}>
    <View style={ui.spread}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text translate={false} style={ui.cardTitle}>{item.userName?.trim() || item.userEmail || `${t("Compte")} ${item.userId}`}</Text>
        <Text translate={false} style={ui.body}>{t("Compte {0} · montant {1} FCFA · destinataire {2}.", String(item.userId), number(item.amountXaf), recipient)}</Text>
      </View>
      <Pill tone={item.status === "approved" ? "success" : "warning"}>{t(moovStatusLabel[item.status])}</Pill>
    </View>
    <Text translate={false} style={ui.body}>{t("Créée le {0} · {1} crédits calculés au taux de 1 crédit = 1 FCFA.", date(item.createdAt), number(item.quotedCredits))}</Text>
    <Text selectable translate={false} style={ui.body}>{t("Référence fournie : {0}", item.transactionReference ?? t("non fournie"))}</Text>
    {item.status === "initiated" ? <InlineNotice tone="warning">L’utilisateur n’a pas encore envoyé la référence de transaction. N’ajoutez aucun crédit.</InlineNotice> : null}
    {item.status === "submitted" ? <>
      <InlineNotice tone="warning">Ne vous fiez pas à la seule déclaration ou à une capture. Vérifiez dans l’historique marchand Moov que le transfert réel est reçu, que le montant correspond et que cette référence n’a pas déjà été utilisée.</InlineNotice>
      <Field label="Référence vérifiée dans l’historique Moov" value={reference} onChangeText={setReference} placeholder="Référence Moov" autoCapitalize="characters" maxLength={64} />
      <PrimaryButton title={review.isPending ? "Vérification…" : t("J’ai vérifié le transfert et j’ajoute {0} crédits.", number(item.quotedCredits))} onPress={() => void decide("approved")} disabled={review.isPending || !validReference} />
      {confirmReject ? <InlineNotice tone="warning">Confirmez le refus. Aucun crédit ne sera ajouté et un transfert déjà envoyé ne sera pas remboursé par l’application.</InlineNotice> : null}
      <PrimaryButton title={confirmReject ? "Confirmer le refus" : "Refuser la demande"} secondary onPress={() => void decide("rejected")} disabled={review.isPending} />
      {confirmReject ? <PrimaryButton title="Annuler" secondary onPress={() => setConfirmReject(false)} disabled={review.isPending} /> : null}
    </> : null}
    {item.status === "approved" && item.autoApproved ? <InlineNotice tone="success">Crédits ajoutés automatiquement d’après le reçu. Vous pouvez les retirer si le reçu est faux.</InlineNotice> : null}
    {item.status === "approved" && item.autoApproved ? <PrimaryButton title="Annuler le crédit automatique" secondary onPress={() => void reverse.mutateAsync({ requestId: item.id }).then(() => utils.admin.moovRequests.invalidate())} disabled={reverse.isPending} /> : null}
    {item.status === "approved" && !item.autoApproved ? <InlineNotice tone="success">Transfert vérifié et crédits traités une seule fois.</InlineNotice> : null}
    {item.autoApproveReason && item.status !== "approved" ? <InlineNotice tone="warning">{item.autoApproveReason}</InlineNotice> : null}
    {item.status === "rejected" ? <InlineNotice tone="muted">Demande refusée; aucun crédit ajouté.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </View>;
}

export function AdminMoovPayments({ allowed }: { allowed: boolean }) {
  const { t } = useLocalization();
  type Cursor = { createdAt: Date; id: string };
  const [filter, setFilter] = useState<"pending" | "history" | "all">("pending");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [previous, setPrevious] = useState<(Cursor | null)[]>([]);
  const availability = trpc.providers.availability.useQuery(undefined, { staleTime: 60_000 });
  const requests = trpc.admin.moovRequests.useQuery({ filter, cursor: cursor ?? undefined }, {
    enabled: allowed,
    refetchInterval: allowed ? 15_000 : false,
  });
  const reset = (nextFilter: "pending" | "history" | "all") => {
    setFilter(nextFilter);
    setCursor(null);
    setPrevious([]);
  };
  if (!allowed) return null;
  return <GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Achats Moov Money</Text><Pill tone="warning">CONTRÔLE MANUEL</Pill></View>
    <Text style={ui.body}>{t("Vérifiez chaque référence et le montant dans l’historique Moov du destinataire {0}; aucun crédit n’est automatique.", availability.data?.moovRecipient ?? "KAM_FOCUS_MOOV_RECIPIENT")}</Text>
    <View style={ui.row}>
      <PrimaryButton title="À traiter" secondary={filter !== "pending"} onPress={() => reset("pending")} />
      <PrimaryButton title="Historique" secondary={filter !== "history"} onPress={() => reset("history")} />
      <PrimaryButton title="Toutes" secondary={filter !== "all"} onPress={() => reset("all")} />
    </View>
    <PrimaryButton title="Actualiser" icon="refresh-outline" secondary onPress={() => { reset(filter); void requests.refetch(); }} disabled={requests.isFetching} />
    {requests.isLoading ? <ActivityIndicator /> : null}
    {requests.error ? <InlineNotice tone="warning">Demandes Moov indisponibles.</InlineNotice> : null}
    {requests.data?.items.length === 0 ? <InlineNotice tone="muted">Aucune demande à afficher.</InlineNotice> : null}
    {requests.data?.items.map((item: AdminRequest) => <AdminPaymentRow key={item.id} item={item} recipient={availability.data?.moovRecipient ?? "votre numéro Moov"} />)}
    <View style={ui.row}>
      {previous.length ? <PrimaryButton title="Précédentes" secondary disabled={requests.isFetching} onPress={() => { setCursor(previous[previous.length - 1]); setPrevious(previous.slice(0, -1)); }} /> : null}
      {requests.data?.nextCursor ? <PrimaryButton title="Suivantes" secondary disabled={requests.isFetching} onPress={() => { setPrevious([...previous, cursor]); setCursor(requests.data!.nextCursor); }} /> : null}
    </View>
  </GlassCard>;
}
