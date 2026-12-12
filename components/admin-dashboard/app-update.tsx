import { useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { LocalizedText as Text } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { SEMVER_PATTERN } from "@/shared/app-update";

/** Admin : publier une nouvelle version de l’APK et prévenir tous les appareils (Web Push + APK) en un geste. */
export function AdminAppUpdate({ allowed }: { allowed: boolean }) {
  const current = trpc.admin.appRelease.useQuery(undefined, { enabled: allowed });
  const publish = trpc.admin.publishAppUpdate.useMutation();
  const [version, setVersion] = useState("");
  const [code, setCode] = useState("");
  const [notes, setNotes] = useState("");
  const [mandatory, setMandatory] = useState(false);
  const [notify, setNotify] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [tone, setTone] = useState<"success" | "warning">("success");

  useEffect(() => {
    if (!current.data || version || code) return;
    const parts = current.data.latestVersion.split(".").map(Number);
    parts[2] = (parts[2] ?? 0) + 1;
    setVersion(parts.join("."));
    setCode(String(current.data.latestVersionCode + 1));
  }, [current.data, version, code]);

  if (!allowed) return null;
  const numericCode = /^\d+$/.test(code.trim()) ? Number(code.trim()) : 0;
  const ready = SEMVER_PATTERN.test(version.trim()) && Number.isSafeInteger(numericCode) && numericCode > 0;

  const submit = async () => {
    if (!ready || publish.isPending) return;
    setNotice(null);
    try {
      const result = await publish.mutateAsync({ latestVersion: version.trim(), latestVersionCode: numericCode, releaseNotes: notes.trim(), mandatory, notifyUsers: notify });
      setTone("success");
      setNotice(result.notified
        ? `Version v${result.latestVersion} (${result.latestVersionCode}) publiée. Notification envoyée à ${result.sent} appareil(s) sur ${result.totalSubscriptions} (${result.failed} échec(s), ${result.pruned} abonnement(s) expiré(s) supprimé(s)).`
        : `Version v${result.latestVersion} (${result.latestVersionCode}) publiée sans notification.`);
      void current.refetch();
    } catch {
      setTone("warning");
      setNotice("La publication a échoué. Vérifiez la version et le numéro de build, puis réessayez.");
    }
  };

  return (
    <GlassCard>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>Mise à jour APK & notification globale</Text>
        <Pill tone="violet">ANDROID</Pill>
      </View>
      <InlineNotice tone="muted">
        {current.data
          ? `Version annoncée actuellement : v${current.data.latestVersion} (build ${current.data.latestVersionCode})${current.data.mandatory ? " · obligatoire" : ""}. Publiez ici seulement après avoir mis le nouvel APK en ligne sur kamfocus.com/kamfocus.apk.`
          : "Chargement de la version annoncée…"}
      </InlineNotice>
      <Field label="Nouvelle version" value={version} onChangeText={(value) => setVersion(value.replace(/[^\d.]/g, "").slice(0, 14))} placeholder="Ex. 1.0.25" maxLength={14} />
      <Field label="Numéro de build (versionCode)" value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 10))} placeholder="Ex. 10025" keyboardType="number-pad" maxLength={10} />
      <Field label="Nouveautés" value={notes} onChangeText={(value) => setNotes(value.slice(0, 1000))} placeholder="Ex. Vidéos plus rapides, corrections" maxLength={1000} multiline />
      <View style={ui.spread}>
        <Text style={ui.body}>Obligatoire (pas de bouton « Plus tard »)</Text>
        <Switch value={mandatory} onValueChange={setMandatory} trackColor={{ true: KAM.violet }} />
      </View>
      <View style={ui.spread}>
        <Text style={ui.body}>Notifier tous les utilisateurs</Text>
        <Switch value={notify} onValueChange={setNotify} trackColor={{ true: KAM.violet }} />
      </View>
      <PrimaryButton
        title={publish.isPending ? "Publication…" : notify ? "Publier et notifier tous les utilisateurs" : "Publier la version"}
        icon="cloud-upload-outline"
        onPress={() => void submit()}
        disabled={!ready || publish.isPending}
      />
      {notice ? <InlineNotice tone={tone}>{notice}</InlineNotice> : null}
    </GlassCard>
  );
}
