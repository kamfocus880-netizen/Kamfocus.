import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { BarChart, KIND_COLORS, QueryState, SectionCard, StatGrid, StatTile, T, fmt, formatNdj, styles } from "./ui";

export function AdminOverview({ onOpen }: { onOpen: (tab: "users" | "visits" | "creations" | "evolution" | "payments") => void }) {
  const overview = trpc.admin.dashboardOverview.useQuery(undefined, { refetchInterval: 60_000 });
  const evolution = trpc.admin.dashboardEvolution.useQuery({ days: 30 });
  const data = overview.data;
  return (
    <>
      <SectionCard title="Vue d’ensemble" subtitle={data ? `Mis à jour à ${formatNdj(data.generatedAt, "time")} (heure de N’Djamena) · actualisation automatique chaque minute.` : undefined}>
        <QueryState loading={overview.isLoading} error={overview.error} onRetry={() => void overview.refetch()} />
        {data ? (
          <>
            <T style={styles.strong()}>Utilisateurs</T>
            <StatGrid>
              <StatTile icon="people-outline" label="Comptes actifs" value={data.users.total} hint={`${data.users.admins} admin · ${data.users.deleted} supprimés`} />
              <StatTile icon="person-add-outline" label="Nouveaux" value={data.users.newToday} hint={`aujourd’hui · ${data.users.new7d} en 7 j · ${data.users.new30d} en 30 j`} color={KAM.success} />
              <StatTile icon="pulse-outline" label="Actifs (24 h)" value={data.users.active1d} hint={`${data.users.active7d} en 7 j · ${data.users.active30d} en 30 j`} />
            </StatGrid>
            <T style={styles.strong()}>Visites du site</T>
            <StatGrid>
              <StatTile icon="eye-outline" label="Visites aujourd’hui" value={data.visits.today} hint={`${data.visits.visitorsToday} visiteurs uniques`} color={KAM.cyan} />
              <StatTile icon="calendar-outline" label="Visites 7 j / 30 j" value={`${fmt(data.visits.last7d)} / ${fmt(data.visits.last30d)}`} hint={`${fmt(data.visits.total)} au total`} />
              <StatTile icon="earth-outline" label="Pays" value={data.visits.countries} hint={data.visits.since ? `depuis le ${formatNdj(data.visits.since, "date")}` : "suivi démarré aujourd’hui"} />
            </StatGrid>
            <T style={styles.strong()}>Créations</T>
            <StatGrid>
              <StatTile icon="videocam-outline" label="Vidéos" value={data.creations.video} color={KIND_COLORS.video} />
              <StatTile icon="image-outline" label="Photos" value={data.creations.image} color={KIND_COLORS.image} />
              <StatTile icon="musical-notes-outline" label="Musiques" value={data.creations.music} color={KIND_COLORS.music} />
              <StatTile icon="checkmark-circle-outline" label="Réussies / échouées" value={`${fmt(data.creations.completed)} / ${fmt(data.creations.failed)}`} hint={`taux d’échec ${data.creations.failureRate} % · ${data.creations.inProgress} en cours`} />
              <StatTile icon="flash-outline" label="Aujourd’hui / 7 j" value={`${fmt(data.creations.today)} / ${fmt(data.creations.last7d)}`} hint={`${data.creations.creators} créateurs au total`} />
            </StatGrid>
            <T style={styles.strong()}>Crédits et paiements</T>
            <StatGrid>
              <StatTile icon="cash-outline" label="Revenus validés" value={`${fmt(data.revenue.totalXaf)} FCFA`} hint={`Airtel ${fmt(data.revenue.airtelXaf)} · Moov ${fmt(data.revenue.moovXaf)} · USDT ${fmt(data.revenue.cryptoXaf)}`} color={KAM.success} />
              <StatTile icon="wallet-outline" label="Crédits ajoutés / dépensés" value={`${fmt(data.credits.added)} / ${fmt(data.credits.spent)}`} hint={`${fmt(data.credits.refunded)} remboursés · ${fmt(data.credits.balance)} en portefeuilles`} />
              <StatTile icon="time-outline" label="Paiements à vérifier" value={data.revenue.pendingPayments} color={data.revenue.pendingPayments ? KAM.warning : undefined} hint="Airtel, Moov et USDT" />
            </StatGrid>
          </>
        ) : null}
      </SectionCard>

      <SectionCard title="30 derniers jours" subtitle="Visites, nouvelles inscriptions et créations par jour.">
        <QueryState loading={evolution.isLoading} error={evolution.error} />
        {evolution.data ? (
          <View style={{ gap: 16 }}>
            <T style={styles.muted()}>Visites</T>
            <BarChart data={evolution.data.series} series={[{ key: "visits", color: KAM.cyan, label: "Visites" }]} height={90} />
            <T style={styles.muted()}>Nouveaux utilisateurs</T>
            <BarChart data={evolution.data.series} series={[{ key: "users", color: KAM.success, label: "Inscriptions" }]} height={70} />
            <T style={styles.muted()}>Créations (réussies et échouées)</T>
            <BarChart data={evolution.data.series} series={[{ key: "completed", color: KAM.violet, label: "Réussies" }, { key: "failed", color: KAM.danger, label: "Échouées" }]} height={70} />
          </View>
        ) : null}
      </SectionCard>

      <SectionCard title="Accès rapide">
        <StatGrid>
          {([
            ["users", "Utilisateurs", "people-outline"],
            ["visits", "Visites", "earth-outline"],
            ["creations", "Créations", "color-palette-outline"],
            ["evolution", "Évolution", "trending-up-outline"],
            ["payments", "Paiements", "card-outline"],
          ] as const).map(([tab, label, icon]) => (
            <QuickLink key={tab} label={label} icon={icon} onPress={() => onOpen(tab)} />
          ))}
        </StatGrid>
      </SectionCard>
    </>
  );
}

function QuickLink({ label, icon, onPress }: { label: string; icon: "people-outline" | "earth-outline" | "color-palette-outline" | "trending-up-outline" | "card-outline"; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ flexGrow: 1, flexBasis: 120, flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surfaceStrong }}>
      <Ionicons name={icon} size={18} color={KAM.violet} />
      <T style={styles.strong()}>{label}</T>
    </Pressable>
  );
}
