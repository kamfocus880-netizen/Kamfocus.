import { useThemeContext } from "@/lib/theme-provider";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  GlassCard,
  InlineNotice,
  KAM,
  PrimaryButton,
  ui,
} from "@/components/kam-focus-ui";
import {
  VIDEO_SOURCE_MAX_BYTES,
  VIDEO_SOURCE_MAX_SECONDS,
} from "@/shared/video-source";

const TOO_LARGE_MESSAGE =
  "Cette vidéo dépasse 8 Mo. Choisissez un clip plus léger.";
const TOO_LONG_MESSAGE =
  "Cette vidéo dépasse 15 s. Choisissez un clip plus court, sans recadrage automatique.";
const INVALID_TYPE_MESSAGE = "Choisissez une vidéo MP4, MOV ou WebM.";
const PICK_ERROR_MESSAGE =
  "La galerie vidéo ne peut pas être ouverte. Réessayez.";

function filenameFor(asset: ImagePicker.ImagePickerAsset): string | null {
  const candidate = asset.fileName?.trim();
  if (candidate) return candidate.replace(/[/\\]+/g, " ");
  const path = asset.uri.split(/[?#]/, 1)[0].replace(/\\/g, "/");
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name || null;
}

function localAssetError(asset: ImagePicker.ImagePickerAsset): string | null {
  if (asset.type != null && asset.type !== "video") return INVALID_TYPE_MESSAGE;
  if (
    asset.duration != null &&
    Number.isFinite(asset.duration) &&
    asset.duration > VIDEO_SOURCE_MAX_SECONDS * 1_000
  ) {
    return TOO_LONG_MESSAGE;
  }
  const size = asset.fileSize ?? asset.file?.size;
  if (typeof size === "number" && size > VIDEO_SOURCE_MAX_BYTES)
    return TOO_LARGE_MESSAGE;
  return null;
}

export function VideoSourcePicker({
  disabled = false,
  asset,
  onChange,
  onError,
  compact = false,
}: {
  /** Render only the small action buttons (no card), to sit next to the reference buttons. */
  compact?: boolean;
  disabled?: boolean;
  asset: ImagePicker.ImagePickerAsset | null;
  onChange: (asset: ImagePicker.ImagePickerAsset | null) => void;
  onError?: (message: string) => void;
}) {
  const { t, number, error: localizeError } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const disabledRef = useRef(disabled);
  const pickingRef = useRef(false);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const showError = (message: string) => {
    if (!mountedRef.current || disabledRef.current) return;
    const localized = localizeError(message);
    setNotice(localized);
    onError?.(localized);
  };

  const chooseVideo = async () => {
    if (disabledRef.current || pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    setNotice(null);
    try {
      // Open immediately from the user's press; Expo's native picker handles its own permission flow.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["videos"],
        allowsMultipleSelection: false,
        selectionLimit: 1,
        quality: 1,
      });
      if (!mountedRef.current || disabledRef.current || result.canceled) return;
      const selected = result.assets[0];
      if (!selected) return;
      const validationError = localAssetError(selected);
      if (validationError) {
        showError(validationError);
        return;
      }
      setNotice(null);
      onChange(selected);
    } catch {
      showError(PICK_ERROR_MESSAGE);
    } finally {
      pickingRef.current = false;
      if (mountedRef.current) setPicking(false);
    }
  };

  const removeVideo = () => {
    if (disabledRef.current) return;
    setNotice(null);
    onChange(null);
  };

  const duration = asset?.duration;
  const durationLabel = duration == null || !Number.isFinite(duration) || duration < 0
    ? t("Durée à vérifier")
    : t("{0} s", number(duration / 1_000 < 10 ? Math.round(duration / 100) / 10 : Math.round(duration / 1_000), { maximumFractionDigits: 1 }));
  const filename = asset ? filenameFor(asset) : null;

  const actions = (
      <View style={styles.actions}>
        <PrimaryButton
          title={t(picking ? "Ouverture…" : asset ? "Remplacer" : "Choisir une vidéo")}
          icon="videocam-outline"
          onPress={() => void chooseVideo()}
          disabled={disabled || picking}
          secondary={compact || Boolean(asset)}
          style={compact ? styles.compactButton : styles.chooseButton}
        />
        {asset ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retirer la vidéo"
            accessibilityHint="Supprime le clip sélectionné avant l’envoi."
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={removeVideo}
            style={({ pressed }) => [
              styles.removeButton,
              disabled && styles.disabled,
              pressed && !disabled && styles.pressed,
            ]}
          >
            <Ionicons name="trash-outline" size={18} color={KAM.muted} />
            <Text style={styles.removeText}>Retirer</Text>
          </Pressable>
        ) : null}
      </View>
  );

  if (compact && !asset && !notice) return actions;

  return (
    <GlassCard style={styles.card}>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>Votre vidéo</Text>
        <Text style={styles.formats}>MP4 · MOV · WebM</Text>
      </View>
      {asset ? (
        <View style={styles.selected}>
          <View style={styles.filmIcon}>
            <Ionicons name="film-outline" size={20} color={KAM.cyan} />
          </View>
          <View style={styles.fileText}>
            <Text
              translate={false}
              style={styles.filename}
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {filename ?? t("Clip vidéo")}
            </Text>
            <Text translate={false} style={styles.duration}>{durationLabel}</Text>
          </View>
        </View>
      ) : null}
      {actions}
      {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
    </GlassCard>
  );
}

function makeStyles() {
  return StyleSheet.create({
  card: { gap: 9, padding: 14 },
  formats: { color: KAM.cyan, fontSize: 11, fontWeight: "700" },
  selected: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 9,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.selection,
  },
  filmIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: KAM.selection,
  },
  fileText: { flex: 1, gap: 3 },
  filename: { color: KAM.text, fontSize: 12, fontWeight: "700" },
  duration: { color: KAM.muted, fontSize: 11 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  compactButton: { minHeight: 42, paddingVertical: 9, paddingHorizontal: 12 },
  chooseButton: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 9,
    paddingHorizontal: 10,
  },
  removeButton: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surfaceStrong,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  removeText: { color: KAM.muted, fontSize: 12, fontWeight: "700" },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
}
