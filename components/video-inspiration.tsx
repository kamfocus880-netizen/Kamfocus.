import type { ReactNode } from "react";
import { useThemeContext } from "@/lib/theme-provider";
import { useState } from "react";
import { ActivityIndicator, Image, Modal, ScrollView, StyleSheet, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { VIDEO_CHARACTER_CATALOG } from "@/assets/video-characters/catalog";
import {
  VIDEO_MAX_REFERENCES,
  VIDEO_SUGGESTIONS,
  type VideoSuggestedId,
  type VideoSuggestion,
} from "@/shared/video-inspiration";

export type VideoReferenceChoice =
  | { key: string; kind: "suggested"; id: VideoSuggestedId; title: string }
  | { key: string; kind: "upload"; asset: ImagePicker.ImagePickerAsset; title: string }
  | { key: string; kind: "project"; projectId: string; previewUrl: string; title: string };

export type VideoImageProjectOption = { id: string; title: string | null };

function catalogImage(id: VideoSuggestedId) {
  const character = VIDEO_CHARACTER_CATALOG.find((item) => item.id === id);
  return character?.image ?? VIDEO_CHARACTER_CATALOG[0].image;
}

export function VideoInspiration({
  disabled = false,
  selectedReferences,
  imageProjects,
  projectsLoading,
  projectPickerEnabled,
  onUseSuggestion,
  onAddPhoto,
  onRemoveReference,
  onPreviewProject,
  onAddProjectReference,
  sourceAction,
  musicAction,
  musicPreview,
}: {
  disabled?: boolean;
  selectedReferences: VideoReferenceChoice[];
  imageProjects: VideoImageProjectOption[];
  projectsLoading: boolean;
  projectPickerEnabled: boolean;
  onUseSuggestion: (suggestion: VideoSuggestion) => void;
  onAddPhoto: (asset: ImagePicker.ImagePickerAsset) => void;
  onRemoveReference: (key: string) => void;
  onPreviewProject: (projectId: string) => Promise<string>;
  onAddProjectReference: (project: VideoImageProjectOption, previewUrl: string) => void;
  /** Optional small button(s) shown on the same row as the reference buttons, e.g. "Choisir une vidéo". */
  sourceAction?: ReactNode;
  /** Optional button to pick a background music file from device storage. */
  musicAction?: ReactNode;
  /** Optional preview card for the selected background music track. */
  musicPreview?: ReactNode;
}) {
  const { t, number, isRTL } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const [projectModalVisible, setProjectModalVisible] = useState(false);
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const remaining = Math.max(0, VIDEO_MAX_REFERENCES - selectedReferences.length);
  const hasRoom = !disabled && remaining > 0;

  const selectPhoto = async () => {
    setLocalNotice(null);
    if (!hasRoom) return;
    try {
      let permission = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!permission.granted) permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setLocalNotice(t("Autorisez les photos pour en choisir; vous pouvez aussi continuer sans image."));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 1,
      });
      if (!result.canceled) result.assets.slice(0, remaining).forEach(onAddPhoto);
    } catch {
      setLocalNotice(t("La galerie photo ne peut pas être ouverte. Réessayez ou continuez sans image."));
    }
  };

  const selectProject = async (project: VideoImageProjectOption) => {
    if (!hasRoom || loadingProjectId) return;
    setLoadingProjectId(project.id);
    setLocalNotice(null);
    try {
      const previewUrl = await onPreviewProject(project.id);
      onAddProjectReference(project, previewUrl);
      setProjectModalVisible(false);
    } catch {
      setLocalNotice(t("Cette image n’est pas disponible pour le moment."));
    } finally {
      setLoadingProjectId(null);
    }
  };

  const imageSourceFor = (reference: VideoReferenceChoice) => {
    if (reference.kind === "suggested") return catalogImage(reference.id);
    if (reference.kind === "upload") return { uri: reference.asset.uri };
    return { uri: reference.previewUrl };
  };

  return (
    <GlassCard style={styles.card}>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>Idées vidéo</Text>
        <Text style={styles.count}>{number(selectedReferences.length)}/{number(VIDEO_MAX_REFERENCES)}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions}>
        {VIDEO_SUGGESTIONS.map((suggestion) => {
          const imageId = suggestion.imageId ?? suggestion.referenceId;
          const active = suggestion.referenceId
            ? selectedReferences.some((reference) => reference.kind === "suggested" && reference.id === suggestion.referenceId)
            : false;
          const title = t(suggestion.title);
          return (
            <Pressable
              key={suggestion.id}
              accessibilityRole="button"
              accessibilityLabel={t("Idée vidéo : {0}", title)}
              accessibilityState={{ disabled, selected: active }}
              disabled={disabled}
              onPress={() => onUseSuggestion(suggestion)}
              style={({ pressed }) => [styles.suggestion, active && styles.suggestionActive, pressed && styles.pressed, disabled && styles.disabled]}
            >
              {imageId ? (
                <Image source={catalogImage(imageId)} style={styles.suggestionImage} resizeMode="cover" />
              ) : (
                <View style={styles.iconImage}><Ionicons name={suggestion.icon ?? "sparkles-outline"} size={29} color={KAM.cyan} /></View>
              )}
              <Text translate={false} numberOfLines={2} style={styles.suggestionTitle}>{title}</Text>
              {active ? <View style={styles.selectedMark}><Ionicons name="checkmark" size={12} color={KAM.onPrimary} /></View> : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.actions}>
        <PrimaryButton title="Ajouter des photos" icon="images-outline" secondary onPress={() => void selectPhoto()} disabled={!hasRoom} style={styles.actionButton} />
        {projectPickerEnabled ? <PrimaryButton title="Mes images" icon="albums-outline" secondary onPress={() => setProjectModalVisible(true)} disabled={!hasRoom} style={styles.actionButton} /> : null}
        {sourceAction ?? null}
        {musicAction ?? null}
      </View>

      {selectedReferences.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.selectedList}>
          {selectedReferences.map((reference) => (
            <View key={reference.key} style={styles.selectedItem}>
              <Image source={imageSourceFor(reference)} style={styles.selectedImage} resizeMode="cover" />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retirer"
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => onRemoveReference(reference.key)}
                style={styles.removeButton}
              >
                <Ionicons name="close-circle" size={22} color={KAM.text} />
              </Pressable>
              <Text translate={false} numberOfLines={1} style={styles.selectedTitle}>{reference.title}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {musicPreview ?? null}
      {localNotice ? <InlineNotice tone="warning">{localNotice}</InlineNotice> : null}

      <Modal visible={projectModalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setProjectModalVisible(false)}>
        <View style={[styles.modal, isRTL && { direction: "rtl" }]}>
          <View style={ui.spread}>
            <Text style={styles.modalTitle}>Mes images</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={() => setProjectModalVisible(false)} hitSlop={10} style={styles.modalClose}>
              <Ionicons name="close" size={22} color={KAM.text} />
            </Pressable>
          </View>
          {projectsLoading ? <ActivityIndicator color={KAM.violet} /> : null}
          {!projectsLoading && imageProjects.length === 0 ? <Text style={ui.body}>Aucune image terminée.</Text> : null}
          <ScrollView contentContainerStyle={styles.projectList}>
            {imageProjects.map((project) => (
              <Pressable
                key={project.id}
                accessibilityRole="button"
                accessibilityState={{ disabled: !hasRoom || Boolean(loadingProjectId) }}
                disabled={!hasRoom || Boolean(loadingProjectId)}
                onPress={() => void selectProject(project)}
                style={({ pressed }) => [styles.projectOption, pressed && styles.pressed, (!hasRoom || Boolean(loadingProjectId)) && styles.disabled]}
              >
                <View style={styles.projectIcon}><Ionicons name="image-outline" size={18} color={KAM.cyan} /></View>
                <Text translate={false} style={styles.projectTitle} numberOfLines={1}>{project.title || t("Image")}</Text>
                {loadingProjectId === project.id ? <ActivityIndicator color={KAM.violet} /> : <Ionicons name="chevron-forward" size={18} color={KAM.muted} />}
              </Pressable>
            ))}
          </ScrollView>
          <PrimaryButton title="Fermer" secondary onPress={() => setProjectModalVisible(false)} />
        </View>
      </Modal>
    </GlassCard>
  );
}

function makeStyles() {
  return StyleSheet.create({
  card: { gap: 9, padding: 14 },
  count: { color: KAM.cyan, fontSize: 12, fontWeight: "800" },
  suggestions: { gap: 9, paddingVertical: 2, paddingRight: 3 },
  suggestion: { width: 94, gap: 5, borderRadius: 13, overflow: "hidden", backgroundColor: KAM.surfaceStrong, borderWidth: 1, borderColor: KAM.border, padding: 5 },
  suggestionActive: { borderColor: KAM.violet },
  suggestionImage: { width: 82, height: 78, borderRadius: 9, backgroundColor: KAM.surfaceStrong },
  iconImage: { width: 82, height: 78, borderRadius: 9, backgroundColor: KAM.surfaceStrong, alignItems: "center", justifyContent: "center" },
  suggestionTitle: { color: KAM.text, fontSize: 11, fontWeight: "700", paddingHorizontal: 2, minHeight: 28 },
  selectedMark: { position: "absolute", top: 9, right: 9, width: 19, height: 19, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: KAM.violet },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actionButton: { flexGrow: 1, flexBasis: 130, minHeight: 42, paddingVertical: 9, paddingHorizontal: 10 },
  selectedList: { gap: 8, paddingVertical: 2 },
  selectedItem: { width: 66, gap: 3, position: "relative" },
  selectedImage: { width: 62, height: 62, borderRadius: 10, backgroundColor: KAM.surfaceStrong },
  removeButton: { position: "absolute", top: -5, right: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: "rgba(16,9,27,0.9)", alignItems: "center", justifyContent: "center" },
  selectedTitle: { color: KAM.muted, fontSize: 9, fontWeight: "600" },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
  modal: { flex: 1, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 24, gap: 14, backgroundColor: KAM.background },
  modalTitle: { color: KAM.text, fontSize: 20, fontWeight: "800" },
  modalClose: { width: 40, height: 40, borderRadius: 12, backgroundColor: KAM.surface, alignItems: "center", justifyContent: "center" },
  projectList: { gap: 9, paddingBottom: 10 },
  projectOption: { flexDirection: "row", alignItems: "center", gap: 11, minHeight: 58, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surface, borderRadius: 14, padding: 11 },
  projectIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: KAM.selection, alignItems: "center", justifyContent: "center" },
  projectTitle: { flex: 1, color: KAM.text, fontSize: 13, fontWeight: "600" },
});
}
