import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { Badge, KIND_COLORS, KIND_ICONS, KIND_LABELS, STATUS_LABELS, T, fmt, formatNdj, statusColor, styles } from "./ui";

export type CreationItem = {
  id: string;
  kind: string;
  status: string;
  title: string | null;
  prompt: string | null;
  model: string | null;
  creditsSpent: number;
  createdAt: string | null;
  hasMedia: boolean;
  lastError: string | null;
  userId?: number;
  userName?: string | null;
};

/** Une création : type, statut, date/heure, crédits, compte, et lien temporaire vers le fichier. */
export function CreationRow({ item, onOpenUser }: { item: CreationItem; onOpenUser?: (userId: number) => void }) {
  const media = trpc.admin.creationMedia.useMutation();
  const [url, setUrl] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const color = KIND_COLORS[item.kind as keyof typeof KIND_COLORS] ?? KAM.violet;
  const loadMedia = async () => {
    try {
      const result = await media.mutateAsync({ projectId: item.id });
      setUrl(result.url);
    } catch {
      setUrl(null);
    }
  };
  return (
    <View style={styles.row()}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Ionicons name={KIND_ICONS[item.kind] ?? "sparkles-outline"} size={16} color={color} />
        <T style={[styles.strong(), { color }]}>{KIND_LABELS[item.kind] ?? item.kind}</T>
        <Badge label={STATUS_LABELS[item.status] ?? item.status} color={statusColor(item.status)} />
        <T style={styles.muted()}>{formatNdj(item.createdAt)}</T>
        <T style={styles.muted()}>{`${fmt(item.creditsSpent)} crédits`}</T>
      </View>
      {item.userId != null ? (
        <Pressable onPress={() => onOpenUser?.(item.userId!)} disabled={!onOpenUser} accessibilityRole="link">
          <T style={[styles.small(), { color: onOpenUser ? KAM.violet : KAM.text }]}>{`Compte n° ${item.userId} · ${item.userName?.trim() || "sans prénom"}`}</T>
        </Pressable>
      ) : null}
      {item.title || item.prompt ? (
        <Pressable onPress={() => setExpanded((value) => !value)} accessibilityRole="button">
          <T style={styles.small()} numberOfLines={expanded ? undefined : 2}>{item.title ? `${item.title} — ` : ""}{item.prompt ?? ""}</T>
        </Pressable>
      ) : null}
      {expanded ? <T style={styles.muted()}>{`Réf. ${item.id}${item.model ? ` · modèle ${item.model}` : ""}`}</T> : null}
      {item.lastError && item.status === "failed" ? <T style={[styles.muted(), { color: KAM.danger }]} numberOfLines={2}>{`Erreur : ${item.lastError}`}</T> : null}
      {item.hasMedia ? (
        <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
          {url ? (
            <Pressable onPress={() => void Linking.openURL(url)} accessibilityRole="link">
              <T style={{ color: KAM.success, fontWeight: "800", fontSize: 13 }}>Ouvrir le fichier ↗</T>
            </Pressable>
          ) : (
            <Pressable onPress={() => void loadMedia()} disabled={media.isPending} accessibilityRole="button">
              <T style={{ color: KAM.violet, fontWeight: "700", fontSize: 13 }}>{media.isPending ? "Préparation…" : "Voir le fichier"}</T>
            </Pressable>
          )}
          {media.isError ? <T style={[styles.muted(), { color: KAM.danger }]}>Fichier indisponible.</T> : null}
        </View>
      ) : null}
    </View>
  );
}
