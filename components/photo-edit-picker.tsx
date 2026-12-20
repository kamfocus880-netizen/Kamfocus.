import { useThemeContext } from "@/lib/theme-provider";
import { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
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

const PICK_ERROR_MESSAGE =
  "La galerie photo ne peut pas être ouverte. Vérifiez l’autorisation puis réessayez.";
const PERMISSION_ERROR_MESSAGE =
  "Autorisez l’accès aux photos pour choisir une image.";
const MAX_REFERENCES = 6;

export function PhotoEditPicker({
  mode,
  disabled = false,
  assets,
  onChange,
  onError,
}: {
  mode: "enhance" | "merge";
  disabled?: boolean;
  assets: ImagePicker.ImagePickerAsset[];
  onChange: (assets: ImagePicker.ImagePickerAsset[]) => void;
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

  const choosePhotos = async () => {
    if (disabledRef.current || pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    setNotice(null);

    try {
      let permission = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      }
      if (!permission.granted) {
        showError(PERMISSION_ERROR_MESSAGE);
        return;
      }
      if (!mountedRef.current || disabledRef.current) return;

      const limit = mode === "enhance" ? 1 : MAX_REFERENCES;
      const remaining =
        mode === "enhance" ? 1 : Math.max(0, limit - assets.length);
      if (remaining < 1) return;

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        allowsMultipleSelection: mode === "merge" && remaining > 1,
        selectionLimit: remaining,
        quality: 1,
      });
      if (!mountedRef.current || disabledRef.current || result.canceled) return;

      const selected = result.assets.slice(0, remaining);
      if (selected.length === 0) return;
      setNotice(null);
      if (mode === "enhance") {
        onChange([selected[0]]);
        return;
      }

      const existingUris = new Set(assets.map((asset) => asset.uri));
      const additions = selected.filter(
        (asset) => !existingUris.has(asset.uri),
      );
      onChange([...assets, ...additions].slice(0, MAX_REFERENCES));
    } catch {
      showError(PICK_ERROR_MESSAGE);
    } finally {
      pickingRef.current = false;
      if (mountedRef.current) setPicking(false);
    }
  };

  const removePhoto = (index: number) => {
    if (disabledRef.current) return;
    setNotice(null);
    onChange(assets.filter((_, assetIndex) => assetIndex !== index));
  };

  const maxCount = mode === "enhance" ? 1 : MAX_REFERENCES;
  const canAdd = assets.length < maxCount;
  const title = t(picking
    ? "Ouverture…"
    : mode === "merge" && assets.length > 0
      ? "Ajouter des photos"
      : "Choisir une photo");

  return (
    <GlassCard style={styles.card}>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>
          {mode === "enhance" ? "Photo à améliorer" : "Photos à fusionner"}
        </Text>
        <Text translate={false} style={styles.count}>
          {number(assets.length)}/{number(maxCount)}
        </Text>
      </View>
      <Text style={styles.reminder}>
        Jusqu’à 10 Mo/photo · 12 Mo au total. Envoi uniquement à la demande.
      </Text>

      {assets.length > 0 ? (
        <View style={styles.thumbnails}>
          {assets.map((asset, index) => (
            <View
              key={`${asset.assetId ?? asset.uri}-${index}`}
              style={styles.thumbnailWrap}
            >
              <Image
                source={{ uri: asset.uri }}
                style={styles.thumbnail}
                resizeMode="cover"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Retirer la photo {0}", number(index + 1))}
                accessibilityHint="Retire cette photo de la sélection locale."
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => removePhoto(index)}
                style={({ pressed }) => [
                  styles.removeButton,
                  disabled && styles.disabled,
                  pressed && !disabled && styles.pressed,
                ]}
              >
                <Ionicons name="close" size={15} color={KAM.text} />
              </Pressable>
              {mode === "merge" ? (
                <View style={styles.orderBadge}>
                  <Text translate={false} style={styles.orderText}>{number(index + 1)}</Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {mode === "merge" && assets.length === 1 ? (
        <Text style={styles.reminder}>
          Ajoutez au moins une autre photo pour la fusion.
        </Text>
      ) : null}

      {canAdd ? (
        <PrimaryButton
          title={title}
          icon="images-outline"
          onPress={() => void choosePhotos()}
          disabled={disabled || picking}
          secondary={assets.length > 0}
          style={styles.chooseButton}
        />
      ) : null}
      {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
    </GlassCard>
  );
}

function makeStyles() {
  return StyleSheet.create({
  card: { gap: 9, padding: 14 },
  count: { color: KAM.cyan, fontSize: 11, fontWeight: "800" },
  reminder: { color: KAM.muted, fontSize: 11, lineHeight: 16 },
  thumbnails: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  thumbnailWrap: {
    width: 68,
    height: 68,
    borderRadius: 13,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surfaceStrong,
  },
  thumbnail: { width: "100%", height: "100%" },
  removeButton: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 23,
    height: 23,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(16,9,27,0.82)",
    borderWidth: 1,
    borderColor: KAM.border,
  },
  orderBadge: {
    position: "absolute",
    left: 4,
    bottom: 4,
    minWidth: 19,
    height: 19,
    paddingHorizontal: 4,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: KAM.cyan,
  },
  orderText: { color: KAM.onPrimary, fontSize: 10, fontWeight: "900" },
  chooseButton: { minHeight: 42, paddingVertical: 9, paddingHorizontal: 10 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.8 },
});
}
