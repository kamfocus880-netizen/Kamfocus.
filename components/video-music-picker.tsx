import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { KAM, PrimaryButton } from "@/components/kam-focus-ui";
import { VIDEO_MUSIC_MAX_BYTES, inferVideoMusicContentType } from "@/shared/video-music";
import type { VideoMusicSelection } from "@/lib/video-music-upload";

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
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

  const openPicker = () => {
    if (disabled) return;
    onError(null);
    if (Platform.OS !== "web" || typeof document === "undefined") {
      onError(t("L’import de musique depuis le stockage est disponible sur le navigateur."));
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

export function VideoMusicPreviewCard({
  music,
  disabled = false,
  onRemove,
}: {
  music: VideoMusicSelection;
  disabled?: boolean;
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
    if (Platform.OS !== "web" || typeof Audio === "undefined") return;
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
