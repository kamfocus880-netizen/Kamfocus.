import { useEffect, useState } from "react";
import { View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { GlassCard, KAM, SmallLabel, ui } from "@/components/kam-focus-ui";

type GenerationStatus = "queued" | "processing" | "retry_wait" | "completed" | "failed";

export function GenerationProgress({
  status,
  progressPercent,
  progressLabel,
  createdAt,
  failureMessage,
}: {
  status: GenerationStatus;
  progressPercent: number;
  progressLabel: string;
  createdAt?: Date | string;
  /** Safe, already-French explanation of why a failed job failed (from the server). */
  failureMessage?: string | null;
}) {
  const { t, number } = useLocalization();
  const [now, setNow] = useState(() => Date.now());
  const finished = status === "completed" || status === "failed";
  useEffect(() => {
    if (finished) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [finished]);

  const start = createdAt instanceof Date ? createdAt.getTime() : createdAt ? Date.parse(createdAt) : now;
  const elapsedSeconds = Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1_000)) : 0;
  const elapsed = elapsedSeconds < 60
    ? t("{0} s", number(elapsedSeconds))
    : t("{0} min {1} s", number(Math.floor(elapsedSeconds / 60)), number(elapsedSeconds % 60));
  const percent = status === "completed" ? 100 : Math.max(0, Math.min(99, Math.floor(progressPercent)));
  const label = status === "queued"
    ? t("Votre demande attend son tour.")
    : status === "retry_wait"
      ? progressLabel ? t(progressLabel) : t("Votre création reprend bientôt.")
      : status === "completed"
        ? t("Votre création est prête.")
        : status === "failed"
          ? t(failureMessage || "La création n’a pas abouti. Réessayez plus tard.")
          : progressLabel ? t(progressLabel) : t("Votre création se prépare.");
  const statusLabel = status === "completed"
    ? t("CRÉATION TERMINÉE")
    : status === "failed" ? t("À REPRENDRE") : t("VOTRE CRÉATION");

  return (
    <GlassCard>
      <View style={ui.spread}>
        <SmallLabel>{statusLabel}</SmallLabel>
        {!finished ? <Text translate={false} style={{ color: KAM.cyan, fontSize: 15, fontWeight: "800" }}>{number(percent)} %</Text> : null}
      </View>
      <Text translate={false} style={ui.cardTitle}>{label}</Text>
      {status !== "failed" ? (
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }} style={{ height: 9, borderRadius: 99, overflow: "hidden", backgroundColor: KAM.surfaceStrong }}>
          <View style={{ width: `${percent}%`, height: 9, borderRadius: 99, backgroundColor: status === "completed" ? KAM.success : KAM.violet }} />
        </View>
      ) : null}
      {status === "completed" ? <Text style={ui.body}>100 % · Le fichier est prêt dans vos projets.</Text> : null}
      {!finished ? <Text translate={false} style={ui.body}>{t("Avancement estimé · le temps peut varier · temps écoulé : {0}", elapsed)}</Text> : null}
    </GlassCard>
  );
}
