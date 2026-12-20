/** Briques visuelles du tableau de bord Admin (texte en français, non traduit : écran réservé à l’Admin). */
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, TextInput, View, type TextStyle, type ViewStyle } from "react-native";
import { LocalizedText, type LocalizedTextProps } from "@/lib/localization/runtime";
import { GlassCard, InlineNotice, KAM, ui } from "@/components/kam-focus-ui";
import { getApiBaseUrl } from "@/constants/app";

export const KIND_COLORS = { video: "#D4AF37", image: "#9DB7E8", music: "#E08A1E" } as const;
export const KIND_LABELS: Record<string, string> = { video: "Vidéo", image: "Photo", music: "Musique" };
export const KIND_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = { video: "videocam-outline", image: "image-outline", music: "musical-notes-outline" };
export const STATUS_LABELS: Record<string, string> = { completed: "Réussie", failed: "Échouée", queued: "En attente", processing: "En cours" };

/** Texte brut (données, noms, villes) : jamais passé par la traduction automatique. */
export function T(props: LocalizedTextProps) {
  return <LocalizedText translate={false} {...props} />;
}

const NDJ_OFFSET_MS = 3600_000; // N’Djamena : UTC+1 toute l’année
const pad = (value: number) => String(value).padStart(2, "0");

/** Date/heure à l’heure de N’Djamena, ex. « 10/12/2026 07:31 ». */
export function formatNdj(value: string | null | undefined, mode: "datetime" | "date" | "time" | "short" = "datetime"): string {
  if (!value) return "—";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "—";
  const d = new Date(time + NDJ_OFFSET_MS);
  const date = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  if (mode === "date") return date;
  if (mode === "time") return clock;
  if (mode === "short") return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${clock}`;
  return `${date} ${clock}`;
}

/** « il y a 5 min », « il y a 3 h », « il y a 2 j ». */
export function timeAgo(value: string | null | undefined): string {
  if (!value) return "jamais";
  const diff = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diff)) return "—";
  if (diff < 60_000) return "à l’instant";
  if (diff < 3600_000) return `il y a ${Math.floor(diff / 60_000)} min`;
  if (diff < 86_400_000) return `il y a ${Math.floor(diff / 3600_000)} h`;
  return `il y a ${Math.floor(diff / 86_400_000)} j`;
}

/** Jour court « 10/12 » depuis « 2026-12-10 ». */
export const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/** Nombre avec espaces (12 345). */
export function fmt(value: number | null | undefined): string {
  const n = Math.round(Number(value ?? 0));
  const sign = n < 0 ? "-" : "";
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

const COUNTRY_FALLBACK: Record<string, string> = {
  TD: "Tchad", CM: "Cameroun", NE: "Niger", NG: "Nigeria", SD: "Soudan", CF: "Centrafrique", LY: "Libye", FR: "France",
  US: "États-Unis", SN: "Sénégal", CI: "Côte d’Ivoire", BE: "Belgique", CA: "Canada", DE: "Allemagne", GB: "Royaume-Uni",
  SA: "Arabie saoudite", AE: "Émirats arabes unis", EG: "Égypte", MA: "Maroc", DZ: "Algérie", TN: "Tunisie", BD: "Bangladesh",
  IN: "Inde", CN: "Chine", ML: "Mali", BF: "Burkina Faso", GA: "Gabon", CG: "Congo", CD: "RD Congo", BJ: "Bénin", TG: "Togo",
};

let regionNames: { of(code: string): string | undefined } | null | undefined;
export function countryName(code: string | null | undefined): string {
  if (!code) return "Pays inconnu";
  const upper = code.toUpperCase();
  if (regionNames === undefined) {
    try {
      const Display = (Intl as unknown as { DisplayNames?: new (locales: string[], options: { type: string }) => { of(code: string): string | undefined } }).DisplayNames;
      regionNames = Display ? new Display(["fr"], { type: "region" }) : null;
    } catch {
      regionNames = null;
    }
  }
  try {
    const name = regionNames?.of(upper);
    if (name && name !== upper) return name;
  } catch { /* repli */ }
  return COUNTRY_FALLBACK[upper] ?? upper;
}

export function flag(code: string | null | undefined): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return "🌍";
  return String.fromCodePoint(...code.toUpperCase().split("").map((char) => 0x1f1e6 + char.charCodeAt(0) - 65));
}

export function place(country: string | null | undefined, city?: string | null, region?: string | null): string {
  const parts = [city, region && region !== city ? region : null].filter(Boolean);
  return `${flag(country)} ${parts.length ? `${parts.join(", ")} · ` : ""}${countryName(country)}`;
}

export const styles = {
  muted: (): TextStyle => ({ color: KAM.muted, fontSize: 12, lineHeight: 17 }),
  small: (): TextStyle => ({ color: KAM.text, fontSize: 13, lineHeight: 18 }),
  strong: (): TextStyle => ({ color: KAM.text, fontSize: 14, fontWeight: "700" }),
  row: (): ViewStyle => ({ borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 10, gap: 3 }),
};

export function SectionCard({ title, right, children, subtitle }: { title: string; right?: ReactNode; subtitle?: string; children: ReactNode }) {
  return (
    <GlassCard>
      <View style={[ui.spread, { flexWrap: "wrap" }]}>
        <T style={ui.cardTitle}>{title}</T>
        {right}
      </View>
      {subtitle ? <T style={styles.muted()}>{subtitle}</T> : null}
      {children}
    </GlassCard>
  );
}

export function StatTile({ label, value, hint, color, icon }: { label: string; value: string | number; hint?: string; color?: string; icon?: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 140, minWidth: 130, padding: 12, borderRadius: 16, backgroundColor: KAM.surfaceStrong, borderWidth: 1, borderColor: KAM.border, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {icon ? <Ionicons name={icon} size={14} color={color ?? KAM.violet} /> : null}
        <T style={{ color: KAM.muted, fontSize: 11, fontWeight: "700", flexShrink: 1 }} numberOfLines={2}>{label}</T>
      </View>
      <T style={{ color: color ?? KAM.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.5 }}>{typeof value === "number" ? fmt(value) : value}</T>
      {hint ? <T style={{ color: KAM.muted, fontSize: 11, lineHeight: 15 }}>{hint}</T> : null}
    </View>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>{children}</View>;
}

export function Chips<V extends string | number>({ options, value, onChange }: { options: Array<{ value: V; label: string }>; value: V; onChange: (value: V) => void }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={{ paddingHorizontal: 11, paddingVertical: 7, borderRadius: 99, borderWidth: 1, borderColor: active ? KAM.violet : KAM.border, backgroundColor: active ? KAM.violet : KAM.surface }}
          >
            <T style={{ color: active ? KAM.onPrimary : KAM.text, fontSize: 12, fontWeight: "700" }}>{option.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export type Range = 7 | 30 | 90 | 365;
export const RANGE_OPTIONS: Array<{ value: Range; label: string }> = [
  { value: 7, label: "7 jours" },
  { value: 30, label: "30 jours" },
  { value: 90, label: "90 jours" },
  { value: 365, label: "1 an" },
];

/** Regroupe une série quotidienne par semaine (si > 120 points) pour rester lisible sur mobile. */
export function bucketSeries<E extends { day: string }>(series: E[], keys: Array<keyof E>): E[] {
  if (series.length <= 120) return series;
  const out: E[] = [];
  for (let index = 0; index < series.length; index += 7) {
    const chunk = series.slice(index, index + 7);
    const entry = { ...chunk[0]! };
    for (const key of keys) (entry as Record<string, unknown>)[key as string] = chunk.reduce((total, item) => total + Number(item[key] ?? 0), 0);
    out.push(entry);
  }
  return out;
}

function labelIndexes(length: number): number[] {
  if (length <= 0) return [];
  if (length <= 4) return Array.from({ length }, (_, index) => index);
  return [...new Set([0, Math.round((length - 1) / 3), Math.round(((length - 1) * 2) / 3), length - 1])];
}

/** Histogramme vertical simple (une ou plusieurs séries empilées). */
export function BarChart({ data, series, height = 120, hideTotal = false }: {
  data: Array<{ day: string } & Record<string, number | string>>;
  series: Array<{ key: string; color: string; label: string }>;
  height?: number;
  hideTotal?: boolean;
}) {
  const totals = data.map((entry) => series.reduce((sum, item) => sum + Number(entry[item.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const sum = totals.reduce((a, b) => a + b, 0);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <T style={styles.muted()}>{`max ${fmt(max)}`}</T>
        {hideTotal ? null : <T style={styles.muted()}>{`total ${fmt(sum)}`}</T>}
      </View>
      <View style={{ height, flexDirection: "row", alignItems: "flex-end", gap: data.length > 60 ? 1 : 2, borderBottomWidth: 1, borderBottomColor: KAM.border }}>
        {data.map((entry, index) => (
          <View key={entry.day} style={{ flex: 1, height: "100%", justifyContent: "flex-end" }} accessibilityLabel={`${entry.day} : ${totals[index]}`}>
            {series.map((item) => {
              const value = Number(entry[item.key] ?? 0);
              if (!value) return null;
              return <View key={item.key} style={{ height: Math.max(2, (value / max) * (height - 4)), backgroundColor: item.color, borderRadius: 2 }} />;
            })}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {labelIndexes(data.length).map((index) => (
          <T key={index} style={{ color: KAM.muted, fontSize: 10 }}>{shortDay(data[index]!.day)}</T>
        ))}
      </View>
      {series.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {series.map((item) => (
            <View key={item.key} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: item.color }} />
              <T style={styles.muted()}>{item.label}</T>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Classement en barres horizontales. */
export function HBarList({ items, color, empty = "Aucune donnée pour cette période." }: { items: Array<{ key: string; label: string; value: number; sub?: string }>; color?: string; empty?: string }) {
  if (!items.length) return <T style={styles.muted()}>{empty}</T>;
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <View style={{ gap: 8 }}>
      {items.map((item) => (
        <View key={item.key} style={{ gap: 3 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <T style={[styles.small(), { flex: 1 }]} numberOfLines={1}>{item.label}</T>
            <T style={styles.strong()}>{fmt(item.value)}</T>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: KAM.selection }}>
            <View style={{ width: `${Math.max(2, (item.value / max) * 100)}%`, height: 6, borderRadius: 3, backgroundColor: color ?? KAM.violet }} />
          </View>
          {item.sub ? <T style={styles.muted()}>{item.sub}</T> : null}
        </View>
      ))}
    </View>
  );
}

export function QueryState({ loading, error, onRetry }: { loading: boolean; error: unknown; onRetry?: () => void }) {
  if (loading) return <ActivityIndicator color={KAM.violet} />;
  if (error) {
    return (
      <View style={{ gap: 8 }}>
        <InlineNotice tone="warning">Les données ne peuvent pas être chargées pour le moment.</InlineNotice>
        {onRetry ? (
          <Pressable onPress={onRetry} accessibilityRole="button"><T style={{ color: KAM.violet, fontWeight: "700" }}>Réessayer</T></Pressable>
        ) : null}
      </View>
    );
  }
  return null;
}

export function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View style={{ alignSelf: "flex-start", borderRadius: 99, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: `${color}1A`, borderWidth: 1, borderColor: `${color}55` }}>
      <T style={{ color, fontSize: 10, fontWeight: "800" }}>{label}</T>
    </View>
  );
}

export function statusColor(status: string): string {
  return status === "completed" ? KAM.success : status === "failed" ? KAM.danger : KAM.warning;
}

export function Avatar({ url, name, size = 38 }: { url: string | null; name: string | null; size?: number }) {
  const initial = (name ?? "?").trim().charAt(0).toUpperCase() || "?";
  if (url) return <Image source={{ uri: url.startsWith("/") ? `${getApiBaseUrl()}${url}` : url }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: KAM.selection }} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: KAM.selection, alignItems: "center", justifyContent: "center" }}>
      <T style={{ color: KAM.violetDark, fontWeight: "800", fontSize: size * 0.42 }}>{initial}</T>
    </View>
  );
}

/** Bouton du tableau de bord (texte non traduit). */
export function AdminButton({ title, icon, onPress, disabled, style }: { title: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; disabled?: boolean; style?: ViewStyle }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [{ minHeight: 46, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surfaceStrong, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, style]}
    >
      {icon ? <Ionicons name={icon} size={17} color={KAM.text} /> : null}
      <T style={{ color: KAM.text, fontWeight: "800", fontSize: 14 }}>{title}</T>
    </Pressable>
  );
}

/** Champ de recherche (texte non traduit). */
export function SearchField({ value, onChangeText, placeholder }: { value: string; onChangeText: (value: string) => void; placeholder: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: KAM.border, borderRadius: 14, paddingHorizontal: 12, backgroundColor: KAM.surface, minHeight: 46 }}>
      <Ionicons name="search-outline" size={17} color={KAM.muted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={KAM.muted}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={80}
        accessibilityLabel={placeholder}
        style={{ flex: 1, color: KAM.text, fontSize: 15, paddingVertical: 10 }}
      />
    </View>
  );
}
