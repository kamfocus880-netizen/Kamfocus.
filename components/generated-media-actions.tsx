import { useState } from "react";
import { ActivityIndicator, Linking, Platform, View } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { trpc } from "@/lib/trpc";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";

type GeneratedMediaKind = "video" | "music";
type DownloadInfo = {
  url: string;
  fileName: string;
  contentType: string;
  expiresInSeconds: number;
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

async function downloadToCache(info: DownloadInfo, projectId: string): Promise<string> {
  if (!FileSystem.cacheDirectory) throw new Error("Le dossier temporaire de l’application est indisponible.");
  const filename = info.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const target = `${FileSystem.cacheDirectory}${projectId}-${filename}`;
  const result = await FileSystem.downloadAsync(info.url, target);
  return result.uri;
}

export function GeneratedMediaActions({ projectId, kind }: { projectId: string; kind: GeneratedMediaKind }) {
  const { t } = useLocalization();
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "download" | "share" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const getDownloadInfo = trpc.projects.downloadUrl.useMutation();

  const getInfo = () => getDownloadInfo.mutateAsync({ projectId }) as Promise<DownloadInfo>;
  const cleanup = async (uri: string) => {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  };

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

  const saveMedia = async () => {
    setBusy("download");
    setNotice(null);
    let cachedUri: string | null = null;
    try {
      const info = await getInfo();
      if (Platform.OS === "web") {
        if (typeof document === "undefined") throw new Error("Le navigateur n’est pas disponible.");
        const link = document.createElement("a");
        link.href = info.url;
        link.download = info.fileName;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setNotice(t("Le média est ouvert dans un nouvel onglet. Utilisez le contrôle de téléchargement du lecteur ou du navigateur."));
        return;
      }

      cachedUri = await downloadToCache(info, projectId);
      if (Platform.OS === "android") {
        const access = FileSystem.StorageAccessFramework;
        const startAt = access.getUriForDirectoryInRoot("Download");
        const permission = await access.requestDirectoryPermissionsAsync(startAt);
        if (!permission.granted || !permission.directoryUri) {
          setNotice(t("Le téléchargement a été annulé."));
          return;
        }
        const extension = /\.([^.]+)$/.exec(info.fileName)?.[1];
        const baseName = extension ? info.fileName.slice(0, -(extension.length + 1)) : info.fileName;
        const destination = await access.createFileAsync(permission.directoryUri, baseName, info.contentType);
        await FileSystem.copyAsync({ from: cachedUri, to: destination });
        setNotice(t("Le média a été enregistré dans le dossier choisi."));
        return;
      }

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        await Linking.openURL(info.url);
        setNotice(t("Le média est ouvert dans un nouvel onglet. Utilisez le contrôle de téléchargement du lecteur ou du navigateur."));
        return;
      }
      await Sharing.shareAsync(cachedUri, {
        mimeType: info.contentType,
        UTI: kind === "video" ? "public.movie" : "public.audio",
        dialogTitle: t("Enregistrer la création"),
      });
      setNotice(t("Dans le menu qui s’ouvre, choisissez « Enregistrer dans Fichiers » pour garder le média."));
    } catch {
      setNotice(t("La création ne peut pas être téléchargée pour le moment. Réessayez."));
    } finally {
      if (cachedUri) await cleanup(cachedUri);
      setBusy(null);
    }
  };

  const shareMedia = async () => {
    setBusy("share");
    setNotice(null);
    let cachedUri: string | null = null;
    try {
      const info = await getInfo();
      if (Platform.OS === "web") {
        const share = typeof navigator !== "undefined" ? navigator.share : undefined;
        if (share) {
          await share.call(navigator, { title: "Kam Focus", url: info.url });
          setNotice(t("Le lien de partage expire après une heure."));
          return;
        }
        const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
        if (clipboard?.writeText) {
          await clipboard.writeText(info.url);
          setNotice(t("Le lien signé a été copié; il expire après une heure."));
          return;
        }
        await Linking.openURL(info.url);
        setNotice(t("Le lien de partage expire après une heure."));
        return;
      }

      cachedUri = await downloadToCache(info, projectId);
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error("Le partage de fichier n’est pas disponible sur cet appareil.");
      await Sharing.shareAsync(cachedUri, {
        mimeType: info.contentType,
        UTI: kind === "video" ? "public.movie" : "public.audio",
        dialogTitle: t("Partager la création"),
      });
      setNotice(t("Le menu propose les applications compatibles installées sur votre appareil."));
    } catch {
      setNotice(t("La création ne peut pas être partagée pour le moment. Réessayez."));
    } finally {
      if (cachedUri) await cleanup(cachedUri);
      setBusy(null);
    }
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
        <PrimaryButton
          title={busy === "download" ? "Téléchargement…" : "Télécharger"}
          icon="download-outline"
          secondary
          onPress={() => void saveMedia()}
          disabled={Boolean(busy)}
          style={{ flex: 1 }}
        />
        <PrimaryButton
          title={busy === "share" ? "Préparation…" : "Partager"}
          icon="share-social-outline"
          secondary
          onPress={() => void shareMedia()}
          disabled={Boolean(busy)}
          style={{ flex: 1 }}
        />
      </View>
      <Text style={ui.body}>{t("Le partage ouvre les applications installées compatibles; la publication directe n’est pas automatique.")}</Text>
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}
    </GlassCard>
  );
}
