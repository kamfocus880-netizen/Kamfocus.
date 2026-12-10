import { useState } from "react";
import { View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { BarChart, Chips, QueryState, RANGE_OPTIONS, SectionCard, StatGrid, StatTile, T, bucketSeries, fmt, styles, type Range } from "./ui";

function growthLabel(value: number | null | undefined): string {
  if (value === null) return "nouveau";
  if (!value) return "stable";
  return `${value > 0 ? "+" : ""}${value} %`;
}

export function AdminEvolution() {
  const [days, setDays] = useState<Range>(30);
  const evolution = trpc.admin.dashboardEvolution.useQuery({ days });
  const data = evolution.data;
  const series = data ? bucketSeries(data.series, ["users", "visits", "visitors", "completed", "failed", "spent", "added", "revenue"]) : [];
  const last = data?.series[data.series.length - 1];
  return (
    <>
      <SectionCard title="Évolution de l’application" right={<Chips<Range> options={RANGE_OPTIONS} value={days} onChange={setDays} />}
        subtitle="Croissance sur la période ; « tendance » compare la 2ᵉ moitié de la période à la 1ʳᵉ. Jours à l’heure de N’Djamena.">
        <QueryState loading={evolution.isLoading} error={evolution.error} onRetry={() => void evolution.refetch()} />
        {data ? (
          <StatGrid>
            <StatTile label="Nouveaux utilisateurs" value={data.totals.users} hint={`tendance ${growthLabel(data.growth.users)} · ${fmt(last?.totalUsers ?? 0)} comptes au total`} color={KAM.success} />
            <StatTile label="Visites" value={data.totals.visits} hint={`tendance ${growthLabel(data.growth.visits)}`} color={KAM.cyan} />
            <StatTile label="Créations réussies" value={data.totals.completed} hint={`tendance ${growthLabel(data.growth.creations)} · ${data.totals.failed} échec(s)`} />
            <StatTile label="Revenus validés" value={`${fmt(data.totals.revenue)} FCFA`} hint={`tendance ${growthLabel(data.growth.revenue)}`} color={KAM.success} />
            <StatTile label="Crédits ajoutés / dépensés" value={`${fmt(data.totals.added)} / ${fmt(data.totals.spent)}`} />
            <StatTile label="Taux d’échec" value={`${data.totals.completed + data.totals.failed ? Math.round((data.totals.failed / (data.totals.completed + data.totals.failed)) * 1000) / 10 : 0} %`} color={data.totals.failed ? KAM.danger : undefined} />
          </StatGrid>
        ) : null}
      </SectionCard>
      {data ? (
        <>
          <SectionCard title="Comptes (total cumulé)">
            <BarChart data={series} series={[{ key: "totalUsers", color: KAM.violet, label: "Comptes" }]} height={100} hideTotal />
          </SectionCard>
          <SectionCard title="Nouvelles inscriptions">
            <BarChart data={series} series={[{ key: "users", color: KAM.success, label: "Inscriptions" }]} height={90} />
          </SectionCard>
          <SectionCard title="Visites et visiteurs">
            <BarChart data={series} series={[{ key: "visitors", color: KAM.violet, label: "Visiteurs uniques" }]} height={90} />
            <BarChart data={series} series={[{ key: "visits", color: KAM.cyan, label: "Pages vues" }]} height={90} />
          </SectionCard>
          <SectionCard title="Créations réussies et échouées">
            <BarChart data={series} series={[{ key: "completed", color: KAM.violet, label: "Réussies" }, { key: "failed", color: KAM.danger, label: "Échouées" }]} height={90} />
          </SectionCard>
          <SectionCard title="Crédits et revenus">
            <View style={{ gap: 14 }}>
              <T style={styles.muted()}>Crédits dépensés (créations réussies)</T>
              <BarChart data={series} series={[{ key: "spent", color: KAM.warning, label: "Crédits dépensés" }]} height={80} />
              <T style={styles.muted()}>Crédits ajoutés (achats et bonus)</T>
              <BarChart data={series} series={[{ key: "added", color: KAM.success, label: "Crédits ajoutés" }]} height={80} />
              <T style={styles.muted()}>Revenus validés (FCFA)</T>
              <BarChart data={series} series={[{ key: "revenue", color: KAM.success, label: "FCFA" }]} height={80} />
            </View>
          </SectionCard>
        </>
      ) : null}
    </>
  );
}
