import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { BarChart, Chips, HBarList, QueryState, RANGE_OPTIONS, SectionCard, StatGrid, StatTile, T, bucketSeries, countryName, flag, fmt, formatNdj, place, styles, type Range } from "./ui";

const DEVICE_LABELS: Record<string, string> = { mobile: "Téléphone", tablet: "Tablette", desktop: "Ordinateur" };

export function AdminVisits({ onOpenUser }: { onOpenUser: (userId: number) => void }) {
  const [days, setDays] = useState<Range>(30);
  const visits = trpc.admin.dashboardVisits.useQuery({ days }, { refetchInterval: 60_000 });
  const data = visits.data;
  return (
    <>
      <SectionCard title="Visites du site" right={<Chips<Range> options={RANGE_OPTIONS} value={days} onChange={setDays} />}
        subtitle="Pages vues sur kamfocus.com. Sans cookie ni adresse IP conservée ; pays et ville estimés côté serveur. Heures de N’Djamena.">
        <QueryState loading={visits.isLoading} error={visits.error} onRetry={() => void visits.refetch()} />
        {data ? (
          <>
            <StatGrid>
              <StatTile icon="eye-outline" label="Pages vues" value={data.totals.visits} color={KAM.cyan} />
              <StatTile icon="person-outline" label="Visiteurs uniques" value={data.totals.visitors} hint="comptés par jour" />
              <StatTile icon="people-outline" label="Membres connectés" value={data.totals.members} hint={`${fmt(data.totals.anonymous)} vues sans compte`} />
              <StatTile icon="earth-outline" label="Pays" value={data.countries.filter((row) => row.country).length} />
            </StatGrid>
            {data.totals.since ? <T style={styles.muted()}>{`Première visite enregistrée : ${formatNdj(data.totals.since)}. Le suivi a démarré le 10/12/2026 : aucun historique avant.`}</T>
              : <T style={styles.muted()}>Aucune visite sur la période. Le suivi a démarré le 10/12/2026 : aucun historique avant.</T>}
            <T style={styles.muted()}>Pages vues</T>
            <BarChart data={bucketSeries(data.series, ["visits", "visitors"])} series={[{ key: "visits", color: KAM.cyan, label: "Pages vues" }]} height={100} />
            <T style={styles.muted()}>Visiteurs uniques</T>
            <BarChart data={bucketSeries(data.series, ["visits", "visitors"])} series={[{ key: "visitors", color: KAM.violet, label: "Visiteurs uniques" }]} height={80} />
          </>
        ) : null}
      </SectionCard>

      {data ? (
        <>
          <SectionCard title="Pays des visiteurs">
            <HBarList items={data.countries.map((row) => ({ key: row.country ?? "?", label: `${flag(row.country)} ${countryName(row.country)}`, value: row.visits, sub: `${fmt(row.visitors)} visiteur(s) unique(s) / jour` }))} />
          </SectionCard>
          <SectionCard title="Villes">
            <HBarList color={KAM.cyan} items={data.cities.map((row) => ({
              key: `${row.country}-${row.city}-${row.region}`, label: place(row.country, row.city, row.region), value: row.visits,
              sub: `dernière visite ${formatNdj(row.lastAt)}`,
            }))} empty="Aucune ville identifiée pour cette période." />
          </SectionCard>
          <SectionCard title="Dernières visites" subtitle="60 plus récentes, avec date et heure (N’Djamena).">
            {data.recent.length === 0 ? <T style={styles.muted()}>Aucune visite enregistrée pour le moment.</T> : null}
            {data.recent.map((visit) => (
              <View key={visit.id} style={styles.row()}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <T style={[styles.strong(), { flex: 1 }]} numberOfLines={1}>{place(visit.country, visit.city, visit.region)}</T>
                  <T style={styles.muted()}>{formatNdj(visit.createdAt, "short")}</T>
                </View>
                <T style={styles.small()}>{`${visit.path} · ${DEVICE_LABELS[visit.deviceType ?? ""] ?? "?"} · ${visit.browser ?? "?"} / ${visit.os ?? "?"}${visit.referrer ? ` · depuis ${visit.referrer}` : ""}`}</T>
                {visit.userId != null ? (
                  <Pressable onPress={() => onOpenUser(visit.userId!)} accessibilityRole="link">
                    <T style={[styles.small(), { color: KAM.violet }]}>{`Compte n° ${visit.userId} · ${visit.userName?.trim() || "sans prénom"}`}</T>
                  </Pressable>
                ) : <T style={styles.muted()}>{`Visiteur anonyme ${visit.visitor}`}</T>}
              </View>
            ))}
          </SectionCard>
          <SectionCard title="Pages les plus vues">
            <HBarList items={data.pages.map((row) => ({ key: row.path, label: row.path, value: row.visits }))} />
          </SectionCard>
          <SectionCard title="Appareils, navigateurs, systèmes">
            <HBarList items={data.devices.map((row) => ({ key: row.label, label: DEVICE_LABELS[row.label] ?? row.label, value: row.visits }))} />
            <HBarList color={KAM.cyan} items={data.browsers.map((row) => ({ key: row.label, label: row.label, value: row.visits }))} />
            <HBarList color={KAM.success} items={data.systems.map((row) => ({ key: row.label, label: row.label, value: row.visits }))} />
          </SectionCard>
          <SectionCard title="Provenance">
            <HBarList items={data.referrers.map((row) => ({ key: row.label, label: row.label, value: row.visits }))} />
          </SectionCard>
          <Pressable onPress={() => void Linking.openURL("https://db-ip.com")} accessibilityRole="link">
            <T style={[styles.muted(), { textAlign: "center", textDecorationLine: "underline" }]}>IP Geolocation by DB-IP</T>
          </Pressable>
        </>
      ) : null}
    </>
  );
}
