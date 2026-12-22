import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { KAM, PrimaryButton } from "@/components/kam-focus-ui";
import { VIDEO_MUSIC_MAX_BYTES, inferVideoMusicContentType } from "@/shared/video-music";
import type { VideoMusicSelection } from "@/lib/video-music-upload";

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function VideoMusicPickerButton({
  disabled = false,
  compact = false,
  music,
  onChange,
  onError,
  addLabel = "Ajouter une musique",
  changeLabel = "Changer la musique",
}: {
  disabled?: boolean;
  compact?: boolean;
  music: VideoMusicSelection | null;
  onChange: (next: VideoMusicSelection | null) => void;
  onError: (message: string | null) => void;
  addLabel?: string;
  changeLabel?: string;
}) {
  const { t } = useLocalization();
  useThemeContext();

  const openNativePicker = async () => {
    try {
      const DocumentPicker = await import("expo-document-picker");
      const result = await DocumentPicker.getDocumentAsync({
        type: ["audio/*", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/aac", "audio/ogg", "audio/webm"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (!asset?.uri) {
        onError(t("Impossible de lire ce fichier audio. Réessayez avec un autre fichier."));
        return;
      }
      const FileSystem = await import("expo-file-system/legacy");
      let size = typeof asset.size === "number" && asset.size > 0 ? asset.size : 0;
      if (size <= 0) {
        const info = await FileSystem.getInfoAsync(asset.uri);
        size = info.exists && "size" in info ? (info.size ?? 0) : 0;
      }
      if (size <= 0) {
        onError(t("Ce fichier audio est vide. Choisissez-en un autre."));
        return;
      }
      if (size > VIDEO_MUSIC_MAX_BYTES) {
        onError(t("Cette musique dépasse 8 Mo. Choisissez un fichier plus léger."));
        return;
      }
      const name = asset.name || t("Musique sélectionnée");
      const mimeType = asset.mimeType || "";
      const contentType = inferVideoMusicContentType(mimeType, name);
      if (!contentType) {
        onError(t("Format non pris en charge. Choisissez un fichier MP3, WAV, M4A, AAC ou OGG."));
        return;
      }
      const uri = asset.uri;
      const file = {
        name,
        size,
        type: contentType,
        arrayBuffer: async () => {
          const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
          return decodeBase64ToArrayBuffer(base64);
        },
      } as unknown as File;
      onChange({
        file,
        name,
        size,
        previewUrl: uri,
      });
      onError(null);
    } catch {
      onError(t("Impossible d’ouvrir les fichiers audio. Vérifiez les autorisations et réessayez."));
    }
  };

  const openPicker = () => {
    if (disabled) return;
    onError(null);
    if (Platform.OS !== "web" || typeof document === "undefined") {
      void openNativePicker();
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "audio/*,.mp3,.wav,.m4a,.aac,.ogg";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size <= 0) {
        onError(t("Ce fichier audio est vide. Choisissez-en un autre."));
        return;
      }
      if (file.size > VIDEO_MUSIC_MAX_BYTES) {
        onError(t("Cette musique dépasse 8 Mo. Choisissez un fichier plus léger."));
        return;
      }
      const contentType = inferVideoMusicContentType(file.type, file.name);
      if (!contentType) {
        onError(t("Format non pris en charge. Choisissez un fichier MP3, WAV, M4A, AAC ou OGG."));
        return;
      }
      if (music?.previewUrl) {
        try { URL.revokeObjectURL(music.previewUrl); } catch { /* ignore */ }
      }
      const previewUrl = URL.createObjectURL(file);
      onChange({
        file,
        name: file.name || t("Musique sélectionnée"),
        size: file.size,
        previewUrl,
      });
    };
    input.click();
  };

  return (
    <PrimaryButton
      title={music ? changeLabel : addLabel}
      icon="musical-notes-outline"
      secondary
      disabled={disabled}
      onPress={openPicker}
      style={compact ? { flexGrow: 1, flexBasis: 140 } : undefined}
    />
  );
}

function NativeAudioPreviewCard({
  music,
  disabled,
  onRemove,
}: {
  music: VideoMusicSelection;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const player = useAudioPlayer(music.previewUrl);
  const status = useAudioPlayerStatus(player);
  const playing = Boolean(status?.playing);

  const togglePlay = () => {
    try {
      if (playing) {
        player.pause();
      } else {
        if (status?.didJustFinish) {
          void player.seekTo(0);
        }
        player.play();
      }
    } catch {
      /* ignore native playback error */
    }
  };

  const handleRemove = () => {
    try { player.pause(); } catch { /* ignore */ }
    onRemove();
  };

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? t("Mettre en pause") : t("Écouter la musique")}
        onPress={togglePlay}
        style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
      >
        <Ionicons name={playing ? "pause" : "play"} size={18} color={KAM.onPrimary} />
      </Pressable>
      <View style={styles.info}>
        <Text translate={false} numberOfLines={1} style={styles.name}>{music.name}</Text>
        <Text translate={false} style={styles.meta}>
          {t("Musique de fond")} · {formatFileSize(music.size)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retirer"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={handleRemove}
        style={({ pressed }) => [styles.removeButton, pressed && styles.pressed, disabled && styles.disabled]}
      >
        <Ionicons name="close-circle" size={22} color={KAM.text} />
      </Pressable>
    </View>
  );
}

export function VideoMusicPreviewCard({
  music,
  disabled = false,
  onRemove,
}: {
  music: VideoMusicSelection;
  disabled?: boolean;
  onRemove: () => void;
}) {
  if (Platform.OS !== "web") {
    return <NativeAudioPreviewCard music={music} disabled={disabled} onRemove={onRemove} />;
  }
  return <WebAudioPreviewCard music={music} disabled={disabled} onRemove={onRemove} />;
}

function WebAudioPreviewCard({
  music,
  disabled,
  onRemove,
}: {
  music: VideoMusicSelection;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [music.previewUrl]);

  const togglePlay = () => {
    if (typeof Audio === "undefined") return;
    if (!audioRef.current) {
      const audio = new Audio(music.previewUrl);
      audio.onended = () => setPlaying(false);
      audio.onpause = () => setPlaying(false);
      audio.onplay = () => setPlaying(true);
      audioRef.current = audio;
    }
    if (playing) {
      audioRef.current.pause();
    } else {
      void audioRef.current.play().catch(() => setPlaying(false));
    }
  };

  const handleRemove = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlaying(false);
    onRemove();
  };

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? t("Mettre en pause") : t("Écouter la musique")}
        onPress={togglePlay}
        style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
      >
        <Ionicons name={playing ? "pause" : "play"} size={18} color={KAM.onPrimary} />
      </Pressable>
      <View style={styles.info}>
        <Text translate={false} numberOfLines={1} style={styles.name}>{music.name}</Text>
        <Text translate={false} style={styles.meta}>
          {t("Musique de fond")} · {formatFileSize(music.size)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retirer"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={handleRemove}
        style={({ pressed }) => [styles.removeButton, pressed && styles.pressed, disabled && styles.disabled]}
      >
        <Ionicons name="close-circle" size={22} color={KAM.text} />
      </Pressable>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: KAM.violet,
    backgroundColor: KAM.selection,
  },
  playButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: KAM.violet,
    alignItems: "center",
    justifyContent: "center",
  },
  info: {
    flex: 1,
    gap: 2,
  },
  name: {
    color: KAM.text,
    fontSize: 13,
    fontWeight: "700",
  },
  meta: {
    color: KAM.muted,
    fontSize: 12,
    fontWeight: "500",
  },
  removeButton: {
    padding: 2,
  },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.45 },
});
