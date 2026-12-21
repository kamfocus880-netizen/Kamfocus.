import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { VIDEO_MUSIC_MAX_BYTES, inferVideoMusicContentType } from "@/shared/video-music";
import type { VideoMusicSelection } from "@/lib/video-music-upload";

/** Durée maximale d’un enregistrement de voix (10 minutes). */
const MAX_RECORDING_SECONDS = 600;

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);
  return minutes + ":" + String(seconds).padStart(2, "0");
}

function extensionOf(uri: string, mime: string): string {
  const clean = uri.split("?")[0].toLowerCase();
  const match = /\.([a-z0-9]{2,5})$/.exec(clean);
  if (match) return match[1];
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "m4a";
}

/** Lit le fichier réellement enregistré par le micro (aucun son généré). */
async function readRecordedFile(uri: string): Promise<{ file: File; mime: string; size: number }> {
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    const blob = await response.blob();
    const mime = blob.type || "audio/webm";
    const name = "ma-voix." + extensionOf(uri, mime);
    const file = new File([blob], name, { type: mime });
    return { file, mime, size: file.size };
  }
  const FileSystem = await import("expo-file-system/legacy");
  const info = await FileSystem.getInfoAsync(uri);
  const size = info.exists && "size" in info ? info.size ?? 0 : 0;
  const name = "ma-voix." + extensionOf(uri, "");
  // Sur mobile, le fichier est lu au moment de l’envoi (prepareVideoMusicUpload lit file.arrayBuffer()).
  const file = {
    name,
    size,
    type: "",
    arrayBuffer: async () => {
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    },
  } as unknown as File;
  return { file, mime: "", size };
}

/**
 * Enregistrement réel de la voix de l’utilisateur au micro (navigateur ou application),
 * via expo-audio. Le fichier enregistré est ensuite envoyé tel quel au serveur.
 */
export function VoiceRecorder({
  disabled = false,
  onRecorded,
  onError,
}: {
  disabled?: boolean;
  onRecorded: (selection: VideoMusicSelection) => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useLocalization();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const startedAt = useRef(0);

  const stop = async () => {
    if (!recording) return;
    setRecording(false);
    setBusy(true);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      const uri = recorder.uri;
      if (!uri) throw new Error("no uri");
      const { file, mime, size } = await readRecordedFile(uri);
      if (size <= 0) {
        onError(t("L’enregistrement est vide. Vérifiez votre micro et réessayez."));
        return;
      }
      if (size > VIDEO_MUSIC_MAX_BYTES) {
        onError(t("Cet enregistrement dépasse 8 Mo. Faites un enregistrement plus court."));
        return;
      }
      const name = (file as { name?: string }).name || "ma-voix." + extensionOf(uri, mime);
      if (!inferVideoMusicContentType(mime, name)) {
        onError(t("Le format de l’enregistrement n’est pas pris en charge."));
        return;
      }
      const previewUrl = Platform.OS === "web" ? URL.createObjectURL(file) : uri;
      onRecorded({ file, name, size, previewUrl });
      onError(null);
    } catch {
      onError(t("L’enregistrement n’a pas pu être récupéré. Réessayez."));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const elapsed = (Date.now() - startedAt.current) / 1000;
      setSeconds(elapsed);
      if (elapsed >= MAX_RECORDING_SECONDS) void stop();
    }, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const start = async () => {
    if (disabled || busy || recording) return;
    onError(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        onError(t("Autorisez l’accès au micro pour enregistrer votre voix, ou importez un fichier audio de votre voix."));
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true }).catch(() => undefined);
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setSeconds(0);
      setRecording(true);
    } catch {
      onError(t("Le micro n’a pas pu démarrer. Vérifiez l’autorisation du micro ou importez un fichier audio de votre voix."));
    }
  };

  return (
    <View style={{ gap: 6 }}>
      {recording ? (
        <PrimaryButton title={t("Arrêter l’enregistrement ({0})", formatSeconds(seconds))} icon="stop-circle-outline" onPress={() => void stop()} />
      ) : (
        <PrimaryButton title={busy ? t("Préparation…") : t("Enregistrer ma voix au micro")} icon="mic-outline" secondary disabled={disabled || busy} onPress={() => void start()} />
      )}
      {recording ? <Text style={[ui.body, { color: KAM.violet }]}>● Enregistrement en cours… chantez ou parlez, puis appuyez sur Arrêter.</Text> : null}
    </View>
  );
}
