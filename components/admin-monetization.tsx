import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { PRO_ORDER_BUDGET_LABELS, PRO_ORDER_SERVICE_LABELS, PRO_ORDER_STATUSES, type ProOrderBudget, type ProOrderService, type ProOrderStatus } from "@/shared/monetization";

const STATUS_LABELS: Record<ProOrderStatus, string> = { nouveau: "Nouveau", en_cours: "En cours", termine: "Terminé", annule: "Annulé" };
const METHOD_LABELS: Record<string, string> = { airtel: "Airtel Money", moov: "Moov Money", usdt: "USDT" };

function Chips<T extends string>({ options, value, onChange }: { options: Array<{ value: T; label: string }>; value: T; onChange: (value: T) => void }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
    {options.map((option) => <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected: value === option.value }} onPress={() => onChange(option.value)}
      style={{ borderRadius: 12, borderWidth: 1.5, borderColor: value === option.value ? KAM.violet : KAM.border, backgroundColor: value === option.value ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 12, paddingVertical: 8 }}>
      <Text style={{ color: KAM.text, fontWeight: "700", fontSize: 13 }}>{option.label}</Text>
    </Pressable>)}
  </View>;
}

/** Réglages : publicité AdSense (facultatif), bannière sponsor locale, WhatsApp pro, Pack Créateur. */
export function AdminMonetizationSettings({ allowed }: { allowed: boolean }) {
  const settings = trpc.monetization.adminSettings.useQuery(undefined, { enabled: allowed });
  const save = trpc.monetization.adminSaveSettings.useMutation();
  const utils = trpc.useUtils();
  const [adsense, setAdsense] = useState("");
  const [sponsorEnabled, setSponsorEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [cta, setCta] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [price, setPrice] = useState("");
  const [credits, setCredits] = useState("");
  const [days, setDays] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "warning">("success");

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    setAdsense(data.adsenseClientId); setSponsorEnabled(data.sponsorEnabled); setTitle(data.sponsorTitle); setText(data.sponsorText);
    setUrl(data.sponsorUrl); setCta(data.sponsorCta); setWhatsapp(data.proWhatsapp ? "+" + data.proWhatsapp : "");
    setPrice(String(data.creatorPriceXaf)); setCredits(String(data.creatorCredits)); setDays(String(data.creatorDays));
  }, [settings.data]);

  if (!allowed) return null;

  const submit = async () => {
    setNotice(null);
    const toInt = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN);
    const p = toInt(price), c = toInt(credits), d = toInt(days);
    if (!Number.isFinite(p) || !Number.isFinite(c) || !Number.isFinite(d)) { setTone("warning"); setNotice("Prix, crédits et durée du Pack Créateur doivent être des nombres entiers."); return; }
    try {
      await save.mutateAsync({
        adsenseClientId: adsense.trim(), sponsorEnabled, sponsorTitle: title, sponsorText: text, sponsorUrl: url.trim(), sponsorCta: cta,
        proWhatsapp: whatsapp.trim(), creatorPriceXaf: p, creatorCredits: c, creatorDays: d,
      });
      setTone("success"); setNotice("Réglages enregistrés. Ils sont appliqués immédiatement sur le site et dans l’application.");
      await Promise.all([utils.monetization.adminSettings.invalidate(), utils.monetization.creatorStatus.invalidate()]);
    } catch (error) {
      setTone("warning"); setNotice(error instanceof Error ? error.message : "Enregistrement impossible. Réessayez.");
    }
  };

  return <>
    <GlassCard>
      <View style={ui.spread}><Text style={ui.cardTitle}>Bannière sponsor locale</Text><Pill tone={sponsorEnabled ? "success" : "warning"}>{sponsorEnabled ? "AFFICHÉE" : "MASQUÉE"}</Pill></View>
      <InlineNotice tone="muted">Vendez un emplacement à un commerce ou partenaire local. La bannière apparaît sur les pages publiques (vidéo IA, photo IA, musique IA, FAQ, commander pro) et dans l’application uniquement pour les comptes gratuits qui n’ont jamais acheté. Fonctionne sans Google AdSense.</InlineNotice>
      <Chips options={[{ value: "on", label: "Afficher la bannière" }, { value: "off", label: "Masquer" }]} value={sponsorEnabled ? "on" : "off"} onChange={(v) => setSponsorEnabled(v === "on")} />
      <Field label="Titre du sponsor" value={title} onChangeText={(v) => setTitle(v.slice(0, 80))} placeholder="Ex. Boutique partenaire" maxLength={80} />
      <Field label="Texte de la bannière" value={text} onChangeText={(v) => setText(v.slice(0, 240))} placeholder="Ex. Découvrez nos offres du mois" maxLength={240} multiline />
      <Field label="Lien (https://… ou /page)" value={url} onChangeText={(v) => setUrl(v.slice(0, 500))} placeholder="https://…" maxLength={500} autoCapitalize="none" />
      <Field label="Texte du bouton" value={cta} onChangeText={(v) => setCta(v.slice(0, 40))} placeholder="Découvrir" maxLength={40} />
    </GlassCard>
    <GlassCard>
      <Text style={ui.cardTitle}>Google AdSense (facultatif)</Text>
      <InlineNotice tone="muted">Laissez vide tant que vous n’avez pas de compte AdSense. Quand vous en aurez un, collez ici votre identifiant éditeur (ca-pub- suivi de 16 chiffres) : le script AdSense sera ajouté uniquement aux emplacements autorisés.</InlineNotice>
      <Field label="Identifiant AdSense (ca-pub-…)" value={adsense} onChangeText={(v) => setAdsense(v.slice(0, 60))} placeholder="Vide = pas d’AdSense" maxLength={60} autoCapitalize="none" />
    </GlassCard>
    <GlassCard>
      <Text style={ui.cardTitle}>WhatsApp des commandes pro</Text>
      <InlineNotice tone="muted">Si un numéro est renseigné, la page /commander-pro affiche un bouton WhatsApp direct. Laissez vide pour masquer le bouton.</InlineNotice>
      <Field label="Numéro WhatsApp (format international)" value={whatsapp} onChangeText={(v) => setWhatsapp(v.slice(0, 30))} placeholder="+235 …" keyboardType="phone-pad" maxLength={30} />
    </GlassCard>
    <GlassCard>
      <Text style={ui.cardTitle}>Pack Mensuel « Créateur »</Text>
      <Field label="Prix (FCFA / mois)" value={price} onChangeText={(v) => setPrice(v.replace(/\D/g, "").slice(0, 7))} keyboardType="number-pad" maxLength={7} placeholder="5000" />
      <Field label="Crédits ajoutés à l’activation" value={credits} onChangeText={(v) => setCredits(v.replace(/\D/g, "").slice(0, 7))} keyboardType="number-pad" maxLength={7} placeholder="5500" />
      <Field label="Durée (jours)" value={days} onChangeText={(v) => setDays(v.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" maxLength={3} placeholder="30" />
    </GlassCard>
    <PrimaryButton title={save.isPending ? "Enregistrement…" : "Enregistrer les réglages"} icon="save-outline" disabled={save.isPending || settings.isLoading} onPress={() => void submit()} />
    {notice ? <InlineNotice tone={tone}>{notice}</InlineNotice> : null}
  </>;
}

/** Demandes de Pack Créateur : activation, renouvellement, révocation en un clic. */
export function AdminCreatorSubscriptions({ allowed }: { allowed: boolean }) {
  const { number, date } = useLocalization();
  const [filter, setFilter] = useState<"pending" | "active" | "all">("all");
  const list = trpc.monetization.adminCreatorList.useQuery({ filter }, { enabled: allowed, refetchInterval: allowed ? 30_000 : false });
  const activate = trpc.monetization.adminCreatorActivate.useMutation();
  const revoke = trpc.monetization.adminCreatorRevoke.useMutation();
  const renew = trpc.monetization.adminCreatorRenew.useMutation();
  const utils = trpc.useUtils();
  const [renewUser, setRenewUser] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  if (!allowed) return null;
  const refresh = () => { void utils.monetization.adminCreatorList.invalidate(); };
  const run = async (action: () => Promise<unknown>, ok: string) => {
    setNotice(null);
    try { await action(); setNotice(ok); refresh(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Action impossible. Réessayez."); }
  };
  const busy = activate.isPending || revoke.isPending || renew.isPending;
  return <GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Packs Créateur</Text><PrimaryButton title="Actualiser" secondary disabled={list.isFetching} onPress={refresh} /></View>
    <InlineNotice tone="warning">Avant d’activer, vérifiez que le paiement du pack a bien été reçu. L’activation ajoute les crédits du pack au compte, une seule fois par demande.</InlineNotice>
    <Chips options={[{ value: "all", label: "Toutes" }, { value: "pending", label: "En attente" }, { value: "active", label: "Actifs" }]} value={filter} onChange={setFilter} />
    {list.data?.length === 0 ? <InlineNotice tone="muted">Aucune demande de Pack Créateur.</InlineNotice> : null}
    {list.data?.map((item) => <View key={item.id} style={{ gap: 6, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 10 }}>
      <View style={ui.spread}>
        <Text translate={false} style={ui.cardTitle}>{`#${item.userId} · ${item.userName ?? "Compte"}`}</Text>
        <Pill tone={item.active ? "success" : item.status === "requested" ? "warning" : "violet"}>{item.active ? "ACTIF" : item.status === "requested" ? "EN ATTENTE" : item.status === "active" ? "EXPIRÉ" : item.status === "rejected" ? "REFUSÉ" : "RÉVOQUÉ"}</Pill>
      </View>
      <Text translate={false} style={ui.body}>{`${item.renewal ? "Renouvellement" : "Demande"} · ${number(item.priceXaf)} FCFA → ${number(item.credits)} crédits · ${item.days} jours · ${METHOD_LABELS[item.paymentMethod] ?? item.paymentMethod} · ${date(item.createdAt)}`}</Text>
      {item.paymentReference ? <Text selectable translate={false} style={ui.body}>{`Référence : ${item.paymentReference}`}</Text> : null}
      {item.expiresAt ? <Text translate={false} style={ui.body}>{`Fin : ${date(item.expiresAt)}`}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {item.status === "requested" ? <PrimaryButton title="Activer" icon="checkmark-circle-outline" disabled={busy} onPress={() => void run(() => activate.mutateAsync({ id: item.id }), "Pack Créateur activé et crédits ajoutés.")} /> : null}
        {item.status === "requested" ? <PrimaryButton title="Refuser" secondary disabled={busy} onPress={() => void run(() => revoke.mutateAsync({ id: item.id, reject: true }), "Demande refusée.")} /> : null}
        {item.active ? <PrimaryButton title="Renouveler (+1 mois)" secondary disabled={busy} onPress={() => void run(() => renew.mutateAsync({ userId: item.userId, paymentMethod: (item.paymentMethod as "airtel" | "moov" | "usdt") }), "Pack Créateur renouvelé.")} /> : null}
        {item.active ? <PrimaryButton title="Révoquer" secondary disabled={busy} onPress={() => void run(() => revoke.mutateAsync({ id: item.id, reject: false }), "Pack Créateur révoqué.")} /> : null}
      </View>
    </View>)}
    <Text style={[ui.body, { fontWeight: "700" }]}>Activer ou renouveler directement pour un compte (paiement reçu sans demande)</Text>
    <Field label="ID du compte" value={renewUser} onChangeText={(v) => setRenewUser(v.replace(/\D/g, "").slice(0, 12))} keyboardType="number-pad" placeholder="Identifiant affiché dans Profil" maxLength={12} />
    <PrimaryButton title="Activer / renouveler ce compte" secondary disabled={busy || !/^\d+$/.test(renewUser)} onPress={() => void run(() => renew.mutateAsync({ userId: Number(renewUser), paymentMethod: "airtel" }), "Pack Créateur activé pour ce compte.")} />
    {notice ? <InlineNotice tone="muted"><Text translate={false}>{notice}</Text></InlineNotice> : null}
  </GlassCard>;
}

/** Commandes « pub / clip pro » reçues depuis /commander-pro. */
export function AdminProOrders({ allowed }: { allowed: boolean }) {
  const { date } = useLocalization();
  const [filter, setFilter] = useState<ProOrderStatus | "all">("all");
  const list = trpc.monetization.adminProOrders.useQuery({ status: filter }, { enabled: allowed, refetchInterval: allowed ? 30_000 : false });
  const update = trpc.monetization.adminUpdateProOrder.useMutation();
  const utils = trpc.useUtils();
  const [notice, setNotice] = useState<string | null>(null);
  if (!allowed) return null;
  return <GlassCard>
    <View style={ui.spread}><Text style={ui.cardTitle}>Commandes pro</Text><PrimaryButton title="Actualiser" secondary disabled={list.isFetching} onPress={() => void list.refetch()} /></View>
    <InlineNotice tone="muted">Demandes envoyées depuis la page publique kamfocus.com/commander-pro.</InlineNotice>
    <Chips options={[{ value: "all" as const, label: "Toutes" }, ...PRO_ORDER_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))]} value={filter} onChange={setFilter} />
    {list.data?.length === 0 ? <InlineNotice tone="muted">Aucune commande pro pour le moment.</InlineNotice> : null}
    {list.data?.map((order) => {
      const digits = order.contact.replace(/\D/g, "");
      return <View key={order.id} style={{ gap: 6, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 10 }}>
        <View style={ui.spread}>
          <Text translate={false} style={ui.cardTitle}>{`#${order.id} · ${order.name}`}</Text>
          <Pill tone={order.status === "nouveau" ? "warning" : order.status === "termine" ? "success" : "violet"}>{STATUS_LABELS[order.status as ProOrderStatus] ?? order.status}</Pill>
        </View>
        <Text translate={false} style={ui.body}>{`${PRO_ORDER_SERVICE_LABELS[order.service as ProOrderService] ?? order.service} · ${PRO_ORDER_BUDGET_LABELS[order.budget as ProOrderBudget] ?? order.budget} · ${date(order.createdAt)}`}</Text>
        <Text selectable translate={false} style={ui.body}>{`Contact : ${order.contact}`}</Text>
        <Text selectable translate={false} style={ui.body}>{order.brief}</Text>
        {digits.length >= 8 ? <PrimaryButton title="Répondre sur WhatsApp" icon="logo-whatsapp" secondary onPress={() => void Linking.openURL(`https://wa.me/${digits.length === 8 ? "235" + digits : digits}`).catch(() => undefined)} /> : null}
        <Chips options={PRO_ORDER_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))} value={order.status as ProOrderStatus} onChange={(status) => {
          if (status === order.status || update.isPending) return;
          update.mutateAsync({ id: order.id, status }).then(() => { setNotice(null); void utils.monetization.adminProOrders.invalidate(); }).catch(() => setNotice("Le statut n’a pas pu être changé."));
        }} />
      </View>;
    })}
    {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
  </GlassCard>;
}
