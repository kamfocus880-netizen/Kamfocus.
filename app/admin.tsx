import { useThemeContext } from "@/lib/theme-provider";
import { useState } from "react";
import { router, Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { AdminAirtelPayments } from "@/components/admin-airtel-payments";
import { AdminMoovPayments } from "@/components/admin-moov-payments";
import { AdminCryptoPayments } from "@/components/crypto-payments";
import { AdminCreditBonus } from "@/components/admin-credit-bonus";
import { AdminCreatorSubscriptions, AdminMonetizationSettings, AdminProOrders } from "@/components/admin-monetization";
import { AdminAppUpdate } from "@/components/admin-dashboard/app-update";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { Chips } from "@/components/admin-dashboard/ui";
import { AdminOverview } from "@/components/admin-dashboard/overview";
import { AdminUsers } from "@/components/admin-dashboard/users";
import { AdminVisits } from "@/components/admin-dashboard/visits";
import { AdminCreations } from "@/components/admin-dashboard/creations";
import { AdminEvolution } from "@/components/admin-dashboard/evolution";

type AdminTab = "overview" | "users" | "visits" | "creations" | "evolution" | "payments" | "monetization" | "tools";
const ADMIN_TABS: Array<{ value: AdminTab; label: string }> = [
  { value: "overview", label: "Vue d’ensemble" },
  { value: "users", label: "Utilisateurs" },
  { value: "visits", label: "Visites" },
  { value: "creations", label: "Créations" },
  { value: "evolution", label: "Évolution" },
  { value: "payments", label: "Paiements" },
  { value: "monetization", label: "Monétisation" },
  { value: "tools", label: "Outils" },
];

function ServiceStatus({ label, ready, detail }: { label: string; ready?: boolean; detail: string }) {
  const tone = ready === undefined ? "violet" : ready ? "success" : "warning";
  const state = ready === undefined ? "EN COURS" : ready ? "DISPONIBLE" : "INDISPONIBLE";
  return (
    <View style={[ui.spread, { alignItems: "flex-start" }]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={ui.cardTitle}>{label}</Text>
        <Text style={ui.body}>{detail}</Text>
      </View>
      <Pill tone={tone}>{state}</Pill>
    </View>
  );
}

export default function AdminDashboardScreen() {
  useThemeContext();
  const { t, date } = useLocalization();
  const { serverUser, serverAuthenticated, serverAuthLoading } = useAuth();
  const allowed = serverAuthenticated && serverUser?.isVerified === true && serverUser?.role === "admin";
  const [tab, setTab] = useState<AdminTab>("overview");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const openUser = (userId: number | null) => { setSelectedUserId(userId); if (userId != null) setTab("users"); };
  const projects = trpc.admin.auditProjects.useQuery({ limit: 50 }, { enabled: allowed && tab === "tools" });
  const availability = trpc.providers.availability.useQuery(undefined, { enabled: allowed && tab === "tools" });
  const issueCode = trpc.admin.issueManualCode.useMutation();
  const searchFingerprint = trpc.admin.searchFingerprint.useMutation();
  const [targetPhone, setTargetPhone] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [mediaFingerprint, setMediaFingerprint] = useState("");
  const [issuedCode, setIssuedCode] = useState<{ code: string; expiresAt: Date } | null>(null);
  const [searchResult, setSearchResult] = useState<Awaited<ReturnType<typeof searchFingerprint.mutateAsync>> | undefined>();
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [codeNoticeTone, setCodeNoticeTone] = useState<"success" | "warning">("success");
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [searchNoticeTone, setSearchNoticeTone] = useState<"success" | "warning">("success");
  const numericTargetUserId = /^\d+$/.test(targetUserId.trim()) ? Number(targetUserId.trim()) : 0;

  const emitCode = async () => {
    if (!allowed || !Number.isSafeInteger(numericTargetUserId) || numericTargetUserId <= 0) return;
    setCodeNotice(null);
    setIssuedCode(null);
    try {
      const result = await issueCode.mutateAsync({ phone: targetPhone.trim(), userId: numericTargetUserId });
      setIssuedCode({ code: result.code, expiresAt: new Date(result.expiresAt) });
      setCodeNotice("Le code a été créé pour ce compte. Envoyez-le vous-même au demandeur sur WhatsApp.");
      setCodeNoticeTone("success");
    } catch {
      setCodeNotice("Le code n’a pas pu être créé. Vérifiez le numéro et l’identifiant du compte.");
      setCodeNoticeTone("warning");
    }
  };

  const findFingerprint = async () => {
    setSearchNotice(null);
    setSearchResult(undefined);
    try {
      const result = await searchFingerprint.mutateAsync({ fingerprint: mediaFingerprint.trim() });
      setSearchResult(result);
      setSearchNotice(result ? "Création retrouvée. La recherche a été enregistrée." : "Aucune création ne correspond à cette référence. La recherche a été enregistrée.");
      setSearchNoticeTone(result ? "success" : "warning");
    } catch {
      setSearchNotice("La recherche n’a pas abouti. Vérifiez la référence et réessayez.");
      setSearchNoticeTone("warning");
    }
  };

  if (serverAuthLoading) {
    return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: KAM.background }}><ActivityIndicator color={KAM.violet} /></View>;
  }
  if (!serverAuthenticated) return <Redirect href="/login" />;

  return (
    <Screen>
      <ScreenHeader eyebrow="ACCÈS RÉSERVÉ" title="Espace Admin" subtitle="Utilisateurs, visites, créations, évolution, paiements et outils de Kam Focus." />
      <PrimaryButton title="Retour au profil" icon="arrow-back-outline" secondary onPress={() => router.replace("/(tabs)/profile" as never)} />
      {!allowed ? <InlineNotice tone="error">Cette page est réservée au compte d’administration confirmé.</InlineNotice> : null}

      {allowed ? (
        <View style={{ gap: 6 }}>
          <Chips<AdminTab> options={ADMIN_TABS} value={tab} onChange={(value) => { setTab(value); if (value !== "users") setSelectedUserId(null); }} />
        </View>
      ) : null}

      {allowed && tab === "overview" ? <AdminOverview onOpen={(value) => { setSelectedUserId(null); setTab(value); }} /> : null}
      {allowed && tab === "users" ? <AdminUsers selectedUserId={selectedUserId} onSelectUser={setSelectedUserId} /> : null}
      {allowed && tab === "visits" ? <AdminVisits onOpenUser={openUser} /> : null}
      {allowed && tab === "creations" ? <AdminCreations onOpenUser={openUser} /> : null}
      {allowed && tab === "evolution" ? <AdminEvolution /> : null}
      {allowed && tab === "monetization" ? (
        <>
          <AdminCreatorSubscriptions allowed={allowed} />
          <AdminProOrders allowed={allowed} />
          <AdminMonetizationSettings allowed={allowed} />
        </>
      ) : null}
      {allowed && tab === "payments" ? (
        <>
          <AdminAirtelPayments allowed={allowed} />
          <AdminMoovPayments allowed={allowed} />
          <AdminCryptoPayments allowed={allowed} />
          <AdminCreditBonus allowed={allowed} />
        </>
      ) : null}

      {allowed && tab === "tools" ? (
        <>
          <AdminAppUpdate allowed={allowed} />
          <GlassCard>
            <View style={ui.spread}>
              <Text style={ui.cardTitle}>Disponibilité</Text>
              <Pill tone="success">CONSULTATION</Pill>
            </View>
            <InlineNotice tone="muted">Les informations secrètes ne sont jamais affichées ici.</InlineNotice>
            {availability.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
            {availability.error ? <InlineNotice tone="warning">Les informations ne peuvent pas être chargées pour le moment.</InlineNotice> : null}
            <ServiceStatus label="Vérification WhatsApp facultative" ready={availability.data?.manualAuth} detail="Codes à quatre chiffres liés à un compte courriel existant." />
            <ServiceStatus label="Clé de connexion" ready={availability.data?.passkeys} detail="Option de connexion facultative sur les appareils compatibles." />
            <ServiceStatus label="Création d’images" ready={availability.data?.image} detail="Disponibilité actuelle." />
            <ServiceStatus label="Création de vidéos" ready={availability.data?.video} detail="Disponibilité actuelle." />
            <ServiceStatus label="Création de musique" ready={availability.data?.music} detail="Disponibilité et tarif actuels." />
            <ServiceStatus label="Traitement des créations" ready={availability.data?.mediaWorker} detail="Prise en charge des demandes en cours." />
            <ServiceStatus label="Airtel Money" ready={availability.data?.airtelMoney} detail="Tarif proposé avant paiement; réception et crédits vérifiés manuellement." />
            <ServiceStatus label="Carte bancaire" detail="En développement; aucun paiement ne peut être lancé." />
            <ServiceStatus label="USDT (TRC20, BEP20 ou Binance Pay)" ready={availability.data?.crypto} detail="TxID vérifié, puis crédits ajoutés une seule fois par l’Admin. Masqué si aucune adresse n’est configurée." />
            <ServiceStatus label="Moov Money" ready={availability.data?.moovMoney} detail={availability.data?.moovRecipient ? `Destinataire ${availability.data.moovRecipient}; référence et réception vérifiées manuellement avant crédit.` : "Désactivé ou numéro non configuré (KAM_FOCUS_MOOV_RECIPIENT)."} />
          </GlassCard>

          <GlassCard>
            <Text style={ui.cardTitle}>Codes WhatsApp facultatifs</Text>
            <Text style={ui.body}>Associez le code à un compte existant en indiquant son identifiant numérique et le numéro demandé. Le code ne crée pas de compte et ne change ni le rôle ni les crédits. Envoyez-le vous-même au destinataire; ne le publiez pas.</Text>
            <Field label="Identifiant numérique du compte" value={targetUserId} onChangeText={(value) => setTargetUserId(value.replace(/\D/g, "").slice(0, 12))} placeholder="Identifiant affiché dans Profil" keyboardType="number-pad" maxLength={12} />
            <Field label="Numéro du demandeur" value={targetPhone} onChangeText={setTargetPhone} placeholder="+235 …" keyboardType="phone-pad" autoCapitalize="none" maxLength={24} />
            <PrimaryButton title={issueCode.isPending ? "Création…" : "Créer un code"} icon="key-outline" onPress={() => void emitCode()} disabled={!allowed || issueCode.isPending || targetPhone.trim().length < 8 || !Number.isSafeInteger(numericTargetUserId) || numericTargetUserId <= 0} />
            {codeNotice ? <InlineNotice tone={codeNoticeTone}>{codeNotice}</InlineNotice> : null}
            {issuedCode ? (
              <View style={{ gap: 6 }}>
                <Text translate={false} style={ui.body}>{t("Code à envoyer · expire à {0} :", date(issuedCode.expiresAt, { timeStyle: "short" }))}</Text>
                <Text selectable style={ui.number}>{issuedCode.code}</Text>
              </View>
            ) : null}
          </GlassCard>

          <GlassCard>
            <Text style={ui.cardTitle}>Retrouver une création</Text>
            <Text style={ui.body}>Saisissez sa référence média pour retrouver le projet correspondant. Chaque recherche est conservée dans le registre Admin.</Text>
            <Field label="Référence média" value={mediaFingerprint} onChangeText={(value) => setMediaFingerprint(value.replace(/[^a-fA-F0-9]/g, "").slice(0, 32))} placeholder="Référence de 32 caractères" autoCapitalize="none" maxLength={32} />
            <PrimaryButton title={searchFingerprint.isPending ? "Recherche…" : "Rechercher"} icon="search-outline" onPress={() => void findFingerprint()} disabled={!allowed || searchFingerprint.isPending || !/^[a-fA-F0-9]{32}$/.test(mediaFingerprint.trim())} secondary />
            {searchResult ? (
              <View style={{ gap: 5 }}>
                <Text translate={false} style={ui.body}>{t("Créateur : compte {0}.", searchResult.creatorId)}</Text>
                <Text translate={false} style={ui.body}>{t("Date : {0}.", date(new Date(searchResult.timestamp)))}</Text>
                <Text translate={false} style={ui.body}>{t("État : {0}.", searchResult.status === "completed" ? t("terminée") : searchResult.status === "failed" ? t("à reprendre") : t("en cours"))}</Text>
                <Text selectable translate={false} style={ui.body}>{t("Description : ")}{searchResult.prompt}</Text>
              </View>
            ) : null}
            {searchNotice ? <InlineNotice tone={searchNoticeTone}>{searchNotice}</InlineNotice> : null}
          </GlassCard>

          <GlassCard>
            <View style={ui.spread}>
              <Text style={ui.cardTitle}>Créations et références</Text>
              <Pill tone="cyan">50 MAX.</Pill>
            </View>
            <Text style={ui.body}>Chaque création garde une référence de contrôle qui n’apparaît pas sur l’image ou la vidéo.</Text>
            <PrimaryButton title={projects.isFetching ? "Actualisation…" : "Actualiser la liste"} icon="refresh-outline" onPress={() => void projects.refetch()} disabled={projects.isFetching} secondary />
            {projects.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
            {projects.error ? <InlineNotice tone="warning">La liste ne peut pas être chargée. Vérifiez votre connexion et réessayez.</InlineNotice> : null}
            {projects.data?.length === 0 ? <InlineNotice tone="muted">Aucune création enregistrée pour le moment.</InlineNotice> : null}
            {projects.data?.map((project) => (
              <View key={project.id} style={{ gap: 7, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 12 }}>
                <View style={ui.spread}>
                  {project.title != null
                    ? <Text translate={false} style={ui.cardTitle}>{project.title}</Text>
                    : <Text style={ui.cardTitle}>{project.kind === "image" ? "Image" : project.kind === "video" ? "Vidéo" : "Musique"}</Text>}
                  <Pill tone={project.status === "completed" ? "success" : project.status === "failed" ? "warning" : "violet"}>{project.status === "completed" ? "TERMINÉE" : project.status === "failed" ? "À REPRENDRE" : "EN COURS"}</Pill>
                </View>
                <Text translate={false} style={ui.body}>{t("Référence {0} · compte {1}.", project.id, project.userId)}</Text>
                <Text translate={false} style={ui.body}>{t("Créé : {0} · version {1}.", date(new Date(project.createdAt)), project.auditAppVersion ?? t("non disponible"))}</Text>
                <Text selectable translate={false} style={{ color: KAM.cyan, fontSize: 12, lineHeight: 18, fontFamily: "monospace" }}>{t("Référence de contrôle : {0}", project.auditFingerprint ?? t("non disponible"))}</Text>
              </View>
            ))}
          </GlassCard>

          <InlineNotice tone="muted">Les droits des comptes restent protégés. Les crédits Airtel et Moov sont ajoutés seulement après votre vérification de la réception réelle.</InlineNotice>
        </>
      ) : null}
    </Screen>
  );
}
