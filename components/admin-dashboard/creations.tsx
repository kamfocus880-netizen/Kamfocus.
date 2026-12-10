import { useState } from "react";
import { Pressable, View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { CreationRow } from "./creation-row";
import { BarChart, Chips, KIND_COLORS, KIND_LABELS, QueryState, RANGE_OPTIONS, SectionCard, StatGrid, StatTile, T, bucketSeries, fmt, formatNdj, styles, type Range } from "./ui";

type Kind = "all" | "video" | "image" | "music";
type Status = "all" | "completed" | "failed" | "in_progress";

export function AdminCreations({ onOpenUser }: { onOpenUser: (userId: number) => void }) {
  const [days, setDays] = useState<Range>(30);
  const [kind, setKind] = useState<Kind>("all");
  const [status, setStatus] = useState<Status>("all");
  const creations = trpc.admin.dashboardCreations.useQuery({ days, kind: kind === "all" ? undefined : kind, status: status === "all" ? undefined : status }, { refetchInterval: 60_000 });
  const data = creations.data;
  const period = (k: string) => data?.periods.find((row) => row.kind === k);
  const stats = (k: string) => data?.byKind.find((row) => row.kind === k);
  const totalCompleted = data?.byKind.reduce((sum, row) => sum + row.completed, 0) ?? 0;
  const totalFailed = data?.byKind.reduce((sum, row) => sum + row.failed, 0) ?? 0;
  return (
    <>
      <SectionCard title="Créations" right={<Chips<Range> options={RANGE_OPTIONS} value={days} onChange={setDays} />} subtitle="Qui a créé quoi : vidéos, photos et musiques, avec statut, date/heure (N’Djamena) et crédits dépensés.">
        <QueryState loading={creations.isLoading} error={creations.error} onRetry={() => void creations.refetch()} />
        {data ? (
          <>
            <StatGrid>
              {(["video", "image", "music"] as const).map((k) => (
                <StatTile key={k} label={KIND_LABELS[k]!} value={stats(k)?.total ?? 0} color={KIND_COLORS[k]}
                  hint={`${stats(k)?.completed ?? 0} réussies · ${stats(k)?.failed ?? 0} échouées · ${fmt(stats(k)?.credits ?? 0)} crédits\nAujourd’hui ${period(k)?.today ?? 0} · 7 j ${period(k)?.week ?? 0} · 30 j ${period(k)?.month ?? 0} · total ${period(k)?.allTime ?? 0}`} />
              ))}
              <StatTile label="Taux d’échec" value={`${totalCompleted + totalFailed ? Math.round((totalFailed / (totalCompleted + totalFailed)) * 1000) / 10 : 0} %`} color={totalFailed ? KAM.danger : KAM.success} hint={`${totalFailed} échec(s) sur ${totalCompleted + totalFailed} terminée(s)`} />
            </StatGrid>
            <BarChart data={bucketSeries(data.series, ["video", "image", "music", "failed"])} series={[
              { key: "video", color: KIND_COLORS.video, label: "Vidéos" },
              { key: "image", color: KIND_COLORS.image, label: "Photos" },
              { key: "music", color: KIND_COLORS.music, label: "Musiques" },
            ]} />
          </>
        ) : null}
      </SectionCard>

      {data ? (
        <>
          <SectionCard title="Meilleurs créateurs" subtitle="Sur la période choisie.">
            {data.topCreators.length === 0 ? <T style={styles.muted()}>Aucune création sur la période.</T> : null}
            {data.topCreators.map((row, index) => (
              <Pressable key={row.userId} onPress={() => onOpenUser(row.userId)} accessibilityRole="button" style={styles.row()}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                  <T style={[styles.strong(), { color: KAM.violet, flex: 1 }]}>{`${index + 1}. Compte n° ${row.userId} · ${row.name?.trim() || "sans prénom"}`}</T>
                  <T style={styles.strong()}>{fmt(row.total)}</T>
                </View>
                <T style={styles.muted()}>{`${row.video} vidéo(s) · ${row.image} photo(s) · ${row.music} musique(s) · ${row.failed} échec(s) · ${fmt(row.credits)} crédits · dernière ${formatNdj(row.lastAt, "short")}`}</T>
              </Pressable>
            ))}
          </SectionCard>
          <SectionCard title="Dernières créations" subtitle="60 plus récentes (tous comptes).">
            <Chips<Kind> value={kind} onChange={setKind} options={[{ value: "all", label: "Tout" }, { value: "video", label: "Vidéos" }, { value: "image", label: "Photos" }, { value: "music", label: "Musiques" }]} />
            <Chips<Status> value={status} onChange={setStatus} options={[{ value: "all", label: "Tous statuts" }, { value: "completed", label: "Réussies" }, { value: "failed", label: "Échouées" }, { value: "in_progress", label: "En cours" }]} />
            {data.recent.length === 0 ? <T style={styles.muted()}>Aucune création.</T> : null}
            {data.recent.map((item) => <CreationRow key={item.id} item={item} onOpenUser={onOpenUser} />)}
          </SectionCard>
        </>
      ) : null}
    </>
  );
}
