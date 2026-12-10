import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { trpc } from "@/lib/trpc";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { SaveMediaButton } from "@/components/save-media-button";
import { ShareLinkButtons } from "@/components/share-link-buttons";
import type { SaveMediaInput } from "@/lib/save-media-types";

type GeneratedMediaKind = "video" | "music";
type DownloadInfo = {
  url: string;
  fileName: string;
  contentType: string;
  expiresInSeconds: number;
  downloadPath?: string | null;
};

function VideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => { instance.loop = false; });
  return <VideoView player={player} style={{ width: "100%", height: 230, borderRadius: 16, backgroundColor: "#08050C" }} nativeControls contentFit="contain" />;
}

function formatTime(seconds: number, number: (value: number, options?: Intl.NumberFormatOptions) => string) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return `${number(minutes, { minimumIntegerDigits: 2, useGrouping: false })}:${number(remainder, { minimumIntegerDigits: 2, useGrouping: false })}`;
}

function AudioPreview({ uri }: { uri: string }) {
  const { t, number } = useLocalization();
  const player = useAudioPlayer(uri, { updateInterval: 500 });
  const status = useAudioPlayerStatus(player);
  return (
    <View style={{ gap: 8, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surfaceStrong, padding: 12 }}>
      <PrimaryButton
        title={status.playing ? "Mettre en pause" : "Lire la musique"}
        icon={status.playing ? "pause-outline" : "play-outline"}
        secondary={!status.playing}
        onPress={() => status.playing ? player.pause() : player.play()}
        disabled={!status.isLoaded}
      />
      <Text style={ui.body}>
        {status.isLoaded ? t("{0} / {1}", formatTime(status.currentTime, number), formatTime(status.duration, number)) : t("Chargement du média…")}
      </Text>
    </View>
  );
}

export function GeneratedMediaActions({ projectId, kind }: { projectId: string; kind: GeneratedMediaKind }) {
  const { t } = useLocalization();
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const getDownloadInfo = trpc.projects.downloadUrl.useMutation();

  const getInfo = () => getDownloadInfo.mutateAsync({ projectId }) as Promise<DownloadInfo>;

  const togglePreview = async () => {
    if (mediaUri) {
      setMediaUri(null);
      setNotice(null);
      return;
    }
    setBusy("preview");
    setNotice(null);
    try {
      const info = await getInfo();
      setMediaUri(info.url);
    } catch {
      setNotice(t("Le lecteur n’a pas pu démarrer. Réessayez."));
    } finally {
      setBusy(null);
    }
  };

  const getSaveSource = async (): Promise<SaveMediaInput> => {
    const info = await getInfo();
    return { url: info.url, downloadPath: info.downloadPath, fileName: info.fileName, contentType: info.contentType, kind: kind === "video" ? "video" : "music" };
  };

  return (
    <GlassCard style={{ gap: 12 }}>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>{kind === "video" ? "Lecteur vidéo" : "Lecteur musical"}</Text>
        {busy ? <ActivityIndicator color={KAM.violet} /> : null}
      </View>
      {mediaUri ? kind === "video" ? <VideoPreview uri={mediaUri} /> : <AudioPreview uri={mediaUri} /> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <PrimaryButton
          title={busy === "preview" ? "Ouverture…" : mediaUri ? "Fermer le lecteur" : kind === "video" ? "Lire la vidéo" : "Lire la musique"}
          icon={mediaUri ? "close-outline" : "play-outline"}
          secondary
          onPress={() => void togglePreview()}
          disabled={Boolean(busy)}
          style={{ flex: 1 }}
        />
      </View>
      <ShareLinkButtons source="project" id={projectId} disabled={Boolean(busy)} />
      <SaveMediaButton getSource={getSaveSource} disabled={Boolean(busy)} />
      <Text style={ui.body}>{t("Le partage envoie un lien kamfocus.com permanent avec un aperçu de votre création.")}</Text>
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}
    </GlassCard>
  );
}
