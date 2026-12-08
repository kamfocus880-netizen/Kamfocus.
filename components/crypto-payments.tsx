import { useRef, useState } from "react";
import { ActivityIndicator, Image, Platform, Share, Switch, View } from "react-native";
import * as Crypto from "expo-crypto";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { trpc } from "@/lib/trpc";
import { CREDIT_PACK_PRESETS_XAF } from "@/shared/pricing";
import {
  cryptoCreditsForAmount,
  cryptoStatusLabel,
  formatCryptoAmount,
  parseCryptoTxId,
  usdtMicroForCredits,
  type CryptoNetworkId,
  type CryptoRequestStatus,
} from "@/shared/crypto-payments";

type CryptoRequest = {
  id: string; userId: number; userName?: string | null; userEmail?: string | null;
  amountMicroUnits: number; quotedCredits: number; status: CryptoRequestStatus;
  transactionHash: string | null; network?: CryptoNetworkId | string; receiveAddress?: string | null;
  chainStatus?: string | null; chainDetail?: string | null; autoApproved?: boolean | null;
  createdAt: Date | string; submittedAt: Date | string | null;
};
type DepositNetwork = { id: CryptoNetworkId; label: string; warning: string; address: string; explorerTx: string | null; qrDataUrl: string };

async function copyText(value: string): Promise<boolean> {
  try {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(value);
      return true;
    }
    await Share.share({ message: value });
    return true;
  } catch {
    return false;
  }
}

function txMatches(network: string, value: string, expected: string | null): boolean {
  try { return parseCryptoTxId((network || "bep20") as CryptoNetworkId, value) === expected; }
  catch { return false; }
}

function CryptoRequestCard({ item }: { item: CryptoRequest }) {
  const { t, number, date } = useLocalization();
  const [txHash, setTxHash] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const sending = useRef(false);
  const utils = trpc.useUtils();
  const submit = trpc.wallet.submitCryptoTransaction.useMutation();
  const network = (item.network || "bep20") as CryptoNetworkId;
  const txValid = (() => { try { parseCryptoTxId(network, txHash.trim()); return true; } catch { return false; } })();

  const sendTx = async () => {
    if (!txValid || item.status !== "initiated" || sending.current) return;
    sending.current = true;
    try {
      await submit.mutateAsync({ requestId: item.id, transactionHash: txHash.trim() });
      setTxHash("");
      setNotice(t("TxID envoyé. S’il est confirmé sur le réseau, les crédits sont ajoutés tout de suite. Sinon la demande reste ici."));
      await utils.wallet.cryptoRequests.invalidate();
    } catch {
      setNotice(t("Le TxID n’a pas pu être envoyé. Vérifiez le réseau et actualisez vos demandes."));
    } finally { sending.current = false; }
  };

  return <GlassCard>
    <View style={ui.spread}>
      <Text translate={false} style={ui.cardTitle}>{t("Crypto · {0} USDT", formatCryptoAmount(item.amountMicroUnits))}</Text>
      <Pill tone={item.status === "approved" ? "success" : "warning"}>{t(cryptoStatusLabel[item.status])}</Pill>
    </View>
    <Text translate={false} style={ui.body}>{t("Créée le {0} · {1} crédits · réseau {2}.", date(item.createdAt), number(item.quotedCredits), network)}</Text>
    {item.status === "initiated" ? <>
      <Text style={ui.body}>Collez le TxID après avoir payé sur le réseau indiqué. Kam Focus ne demande jamais de clé privée ni de phrase de récupération.</Text>
      <Field label="TxID ou identifiant de paiement" value={txHash} onChangeText={setTxHash} placeholder={network === "bep20" ? "0x…" : network === "trc20" ? "64 caractères hexadécimaux" : "Identifiant Binance Pay"} autoCapitalize="none" maxLength={128} />
      <InlineNotice tone="warning">Sur TRC20 et BEP20, un TxID confirmé ajoute les crédits tout de suite. Binance Pay reste confirmé par l’Admin. Un même TxID ne crédite qu’une fois.</InlineNotice>
      <PrimaryButton title={submit.isPending ? "Envoi…" : "Envoyer le TxID"} onPress={() => void sendTx()} disabled={submit.isPending || !txValid} />
    </> : null}
    {item.transactionHash ? <Text selectable translate={false} style={ui.body}>{t("TxID fourni : {0}", item.transactionHash)}</Text> : null}
    {item.chainDetail ? <InlineNotice tone={item.chainStatus === "matched" ? "success" : item.chainStatus === "pending" ? "muted" : item.chainStatus === "mismatch" ? "warning" : "muted"}>{item.chainDetail}</InlineNotice> : null}
    {item.status === "submitted" && item.chainStatus === "pending" ? <InlineNotice tone="muted">Confirmations en cours. Les crédits seront ajoutés dès que le réseau les aura validées. Ne payez pas une seconde fois.</InlineNotice> : null}
    {item.status === "submitted" && item.chainStatus !== "pending" ? <InlineNotice tone="muted">L’Admin vérifie le réseau, le destinataire et le montant. N’envoyez pas un second paiement.</InlineNotice> : null}
    {item.status === "approved" && item.autoApproved ? <InlineNotice tone="success">Les crédits ont été ajoutés automatiquement après vérification du TxID.</InlineNotice> : null}
    {item.status === "approved" && !item.autoApproved ? <InlineNotice tone="success">Les crédits ont été ajoutés une seule fois après vérification.</InlineNotice> : null}
    {item.status === "rejected" ? <InlineNotice tone="warning">Le refus ne rembourse pas un transfert déjà envoyé. Contactez l’Admin si vous avez payé.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </GlassCard>;
}

function AdminCryptoRow({ item }: { item: CryptoRequest }) {
  const { t, number, date } = useLocalization();
  const [verifiedTxHash, setVerifiedTxHash] = useState(item.transactionHash ?? "");
  const [verifiedOnChain, setVerifiedOnChain] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const review = trpc.admin.reviewCrypto.useMutation();
  const reverse = trpc.admin.reverseCryptoAuto.useMutation();
  const busy = review.isPending || reverse.isPending;
  const network = item.network || "bep20";
  const validTx = txMatches(network, verifiedTxHash, item.transactionHash);
  const blocked = item.chainStatus === "mismatch";

  const decide = async (decision: "approved" | "rejected") => {
    if (decision === "approved" && (blocked || !verifiedOnChain || !validTx)) {
      setNotice(t("Le TxID doit correspondre, et un écart détecté sur la chaîne bloque l’ajout de crédits.")); return;
    }
    if (decision === "rejected" && !confirmReject) { setConfirmReject(true); setNotice(null); return; }
    try {
      const result = await review.mutateAsync({
        requestId: item.id,
        decision,
        ...(decision === "approved" ? { verifiedTransactionHash: verifiedTxHash.trim(), verifiedAmountMicroUnits: item.amountMicroUnits, verifiedOnChain: true } : {}),
      });
      setConfirmReject(false);
      setNotice(result.credited ? t("Le compte a reçu {0} crédits.", number(result.credited)) : t("Décision enregistrée; aucun nouveau crédit ajouté."));
      await Promise.all([utils.admin.cryptoRequests.invalidate(), utils.wallet.summary.invalidate()]);
    } catch { setConfirmReject(false); setNotice(t("Décision non enregistrée. Actualisez la demande puis revérifiez le TxID.")); }
  };

  return <View style={{ gap: 9, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 14 }}>
    <View style={ui.spread}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text translate={false} style={ui.cardTitle}>{item.userName?.trim() || item.userEmail || `${t("Compte")} ${item.userId}`}</Text>
        <Text translate={false} style={ui.body}>{t("Compte {0} · demande créée le {1}.", String(item.userId), date(item.createdAt))}</Text>
      </View>
      <Pill tone={item.status === "approved" ? "success" : "warning"}>{t(cryptoStatusLabel[item.status])}</Pill>
    </View>
    <Text translate={false} style={ui.body}>{t("Réseau {0} · {1} USDT · {2} crédits.", network, formatCryptoAmount(item.amountMicroUnits), number(item.quotedCredits))}</Text>
    {item.receiveAddress ? <Text selectable translate={false} style={ui.body}>{t("Adresse ou identifiant attendu : {0}.", item.receiveAddress)}</Text> : null}
    {item.transactionHash ? <Text selectable translate={false} style={ui.body}>{t("TxID fourni : {0}", item.transactionHash)}</Text> : null}
    {item.chainDetail ? <InlineNotice tone={item.chainStatus === "matched" ? "success" : item.chainStatus === "mismatch" ? "warning" : "muted"}>{item.chainDetail}</InlineNotice> : null}
    {item.status === "submitted" && item.chainStatus === "pending" ? <InlineNotice tone="muted">Les confirmations sont encore en cours. Le serveur réessaie tout seul pendant 2 heures.</InlineNotice> : null}
    {item.status === "submitted" ? <>
      <InlineNotice tone="warning">Contrôlez le réseau, le destinataire et le montant. Si l’explorateur est injoignable, la vérification reste manuelle. N’approuvez pas un écart de chaîne.</InlineNotice>
      <Field label="TxID vérifié" value={verifiedTxHash} onChangeText={setVerifiedTxHash} placeholder="TxID" autoCapitalize="none" maxLength={128} />
      <View style={[ui.spread, { alignItems: "center" }]}>
        <Text style={[ui.body, { flex: 1 }]}>J’ai vérifié le paiement sur le bon réseau</Text>
        <Switch value={verifiedOnChain} onValueChange={setVerifiedOnChain} />
      </View>
      <PrimaryButton title={t("J’ai vérifié le transfert et je crédite {0} crédits.", number(item.quotedCredits))} onPress={() => void decide("approved")} disabled={busy || blocked || !verifiedOnChain || !validTx} />
      {confirmReject ? <InlineNotice tone="warning">Confirmez le refus. Aucun crédit ne sera ajouté.</InlineNotice> : null}
      <PrimaryButton title={confirmReject ? "Confirmer le refus" : "Refuser la demande"} secondary onPress={() => void decide("rejected")} disabled={busy} />
      {confirmReject ? <PrimaryButton title="Annuler" secondary onPress={() => setConfirmReject(false)} disabled={busy} /> : null}
    </> : null}
    {item.status === "approved" && item.autoApproved ? <PrimaryButton title="Annuler le crédit automatique" secondary disabled={busy} onPress={() => void reverse.mutateAsync({ requestId: item.id }).then(() => utils.admin.cryptoRequests.invalidate())} /> : null}
    {item.status === "approved" ? <InlineNotice tone="success">Transaction vérifiée et créditée une seule fois.</InlineNotice> : null}
    {item.status === "rejected" ? <InlineNotice tone="muted">Demande refusée; aucun crédit ajouté.</InlineNotice> : null}
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </View>;
}

export function CryptoPaymentPurchase() {
  const { t, number } = useLocalization();
  const [networkId, setNetworkId] = useState<CryptoNetworkId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestKey = useRef<{ stamp: string; key: string } | null>(null);
  const starting = useRef(false);
  const utils = trpc.useUtils();
  const options = trpc.wallet.cryptoOptions.useQuery(undefined, { staleTime: 60_000 });
  const requests = trpc.wallet.cryptoRequests.useQuery(undefined, { refetchInterval: 15_000 });
  const start = trpc.wallet.startCryptoPayment.useMutation();
  const selected = options.data?.networks.find((item) => item.id === networkId) ?? options.data?.networks[0] ?? null;

  const createRequest = async (credits: number) => {
    if (!options.data?.enabled || !selected || starting.current) return;
    const amountMicroUnits = usdtMicroForCredits(credits, options.data.rateFcfaPerUsdt);
    const expectedCredits = cryptoCreditsForAmount(amountMicroUnits, options.data.rateFcfaPerUsdt);
    const stamp = `${selected.id}:${amountMicroUnits}`;
    if (!requestKey.current || requestKey.current.stamp !== stamp) requestKey.current = { stamp, key: Crypto.randomUUID() };
    starting.current = true;
    setNotice(null);
    try {
      await start.mutateAsync({ amountMicroUnits, expectedCredits, requestKey: requestKey.current.key, network: selected.id });
      requestKey.current = null;
      setNotice(t("Demande enregistrée. Payez le montant USDT indiqué, puis envoyez le TxID. Aucun crédit n’est ajouté maintenant."));
      await utils.wallet.cryptoRequests.invalidate();
    } catch { setNotice(t("Le paiement crypto n’a pas pu démarrer. Actualisez avant de réessayer.")); }
    finally { starting.current = false; }
  };

  if (options.data && !options.data.enabled && !requests.data?.length) return null;

  return <>
    {options.data?.enabled && selected ? <GlassCard>
      <View style={ui.spread}><Text style={ui.cardTitle}>Payer en USDT</Text><Pill tone={options.data.autoApprove && selected.id !== "binance_pay" ? "success" : "warning"}>{options.data.autoApprove && selected.id !== "binance_pay" ? "CRÉDIT AUTOMATIQUE" : "VÉRIFICATION MANUELLE"}</Pill></View>
      <Text translate={false} style={ui.body}>{t("1 USDT = {0} FCFA = {0} crédits. Choisissez le même réseau que dans Binance ou OKX.", number(options.data.rateFcfaPerUsdt))}</Text>
      <View style={ui.row}>
        {options.data.networks.map((item: DepositNetwork) => <PrimaryButton key={item.id} title={t(item.label)} secondary={selected.id !== item.id} onPress={() => setNetworkId(item.id)} />)}
      </View>
      <InlineNotice tone="warning">{t(selected.warning)}</InlineNotice>
      {selected.id === "binance_pay" ? <InlineNotice tone="muted">Binance Pay ne peut pas être vérifié automatiquement. L’Admin confirme le paiement.</InlineNotice> : null}
      <Text selectable translate={false} style={ui.body}>{t("Adresse ou identifiant : {0}", selected.address)}</Text>
      <Image source={{ uri: selected.qrDataUrl }} style={{ width: 220, height: 220, alignSelf: "center" }} />
      <PrimaryButton title="Copier" secondary icon="copy-outline" onPress={() => void copyText(selected.address).then((ok) => setNotice(ok ? t("Copié. Vérifiez le réseau avant d’envoyer.") : t("La copie a échoué. Maintenez le texte pour le sélectionner.")))} />
      <InlineNotice tone="muted">Kam Focus ne demande ni clé privée, ni phrase de récupération, ni code PIN. Le QR contient seulement l’adresse de réception.</InlineNotice>
      <View style={{ gap: 8 }}>
        {CREDIT_PACK_PRESETS_XAF.map((credits) => {
          const micro = usdtMicroForCredits(credits, options.data!.rateFcfaPerUsdt);
          return <PrimaryButton key={credits} title={t("{0} crédits · {1} USDT", number(credits), formatCryptoAmount(micro))} onPress={() => void createRequest(credits)} disabled={start.isPending} />;
        })}
      </View>
      {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
    </GlassCard> : null}
    {options.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
    <View style={ui.spread}><Text style={ui.cardTitle}>Demandes crypto</Text><PrimaryButton title="Actualiser" secondary onPress={() => void requests.refetch()} disabled={requests.isFetching} /></View>
    {requests.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
    {requests.error ? <InlineNotice tone="warning">Les demandes crypto ne peuvent pas être chargées. Réessayez.</InlineNotice> : null}
    {requests.data?.length === 0 ? <InlineNotice tone="muted">Aucune demande.</InlineNotice> : null}
    {requests.data?.map((item: CryptoRequest) => <CryptoRequestCard key={item.id} item={item} />)}
  </>;
}

export function AdminCryptoPayments({ allowed }: { allowed: boolean }) {
  type Cursor = { createdAt: Date; id: string };
  const [filter, setFilter] = useState<"pending" | "history" | "all">("pending");
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [previous, setPrevious] = useState<(Cursor | null)[]>([]);
  const requests = trpc.admin.cryptoRequests.useQuery({ filter, cursor: cursor ?? undefined }, { enabled: allowed, refetchInterval: allowed ? 15_000 : false });
  const reset = (next: "pending" | "history" | "all") => { setFilter(next); setCursor(null); setPrevious([]); };
  if (!allowed) return null;
  return <GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Achats crypto USDT</Text><Pill tone="warning">CONTRÔLE</Pill></View>
    <Text style={ui.body}>Un TxID TRC20 ou BEP20 confirmé sur la chaîne ajoute les crédits tout de suite. Binance Pay reste manuel. Vous pouvez annuler un crédit automatique.</Text>
    <View style={ui.row}>
      <PrimaryButton title="À traiter" secondary={filter !== "pending"} onPress={() => reset("pending")} />
      <PrimaryButton title="Historique" secondary={filter !== "history"} onPress={() => reset("history")} />
      <PrimaryButton title="Toutes" secondary={filter !== "all"} onPress={() => reset("all")} />
    </View>
    <PrimaryButton title="Actualiser" icon="refresh-outline" secondary onPress={() => void requests.refetch()} disabled={requests.isFetching} />
    {requests.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
    {requests.error ? <InlineNotice tone="warning">Demandes crypto indisponibles.</InlineNotice> : null}
    {requests.data?.items.length === 0 ? <InlineNotice tone="muted">Aucune demande.</InlineNotice> : null}
    {requests.data?.items.map((item: CryptoRequest) => <AdminCryptoRow key={item.id} item={item} />)}
    <View style={ui.row}>
      {previous.length ? <PrimaryButton title="Précédentes" secondary disabled={requests.isFetching} onPress={() => { setCursor(previous[previous.length - 1]); setPrevious(previous.slice(0, -1)); }} /> : null}
      {requests.data?.nextCursor ? <PrimaryButton title="Suivantes" secondary disabled={requests.isFetching} onPress={() => { setPrevious([...previous, cursor]); setCursor(requests.data!.nextCursor); }} /> : null}
    </View>
  </GlassCard>;
}
