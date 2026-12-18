import { useState } from "react";
import { ActivityIndicator, Image, Modal, ScrollView, StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import type { VideoImageProjectOption } from "@/components/video-inspiration";
import { MUSIC_MAX_REFERENCES } from "@/shared/music-references";

export type MusicReferenceChoice =
  | { key: string; kind: "upload"; asset: ImagePicker.ImagePickerAsset; title: string }
  | { key: string; kind: "project"; projectId: string; previewUrl: string; title: string };

export function MusicReferences({
  disabled = false,
  selectedReferences,
  imageProjects,
  projectsLoading,
  projectPickerEnabled,
  onAddPhoto,
  onRemoveReference,
  onPreviewProject,
  onAddProjectReference,
}: {
  disabled?: boolean;
  selectedReferences: MusicReferenceChoice[];
  imageProjects: VideoImageProjectOption[];
  projectsLoading: boolean;
  projectPickerEnabled: boolean;
  onAddPhoto: (asset: ImagePicker.ImagePickerAsset) => void;
  onRemoveReference: (key: string) => void;
  onPreviewProject: (projectId: string) => Promise<string>;
  onAddProjectReference: (project: VideoImageProjectOption, previewUrl: string) => void;
}) {
  const { t, number, isRTL } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const [projectModalVisible, setProjectModalVisible] = useState(false);
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const remaining = Math.max(0, MUSIC_MAX_REFERENCES - selectedReferences.length);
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

  return (
    <GlassCard style={styles.card}>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>Images de référence</Text>
        <Text style={styles.count}>{number(selectedReferences.length)}/{number(MUSIC_MAX_REFERENCES)}</Text>
      </View>
      <Text style={ui.body}>Ajoutez jusqu’à 10 photos pour inspirer votre musique avec Gemini Lyria.</Text>

      <View style={styles.actions}>
        <PrimaryButton title="Ajouter des photos" icon="images-outline" secondary onPress={() => void selectPhoto()} disabled={!hasRoom} style={styles.actionButton} />
        {projectPickerEnabled ? <PrimaryButton title="Mes images" icon="albums-outline" secondary onPress={() => setProjectModalVisible(true)} disabled={!hasRoom} style={styles.actionButton} /> : null}
      </View>

      {selectedReferences.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.selectedList}>
          {selectedReferences.map((reference) => (
            <View key={reference.key} style={styles.selectedItem}>
              <Image source={{ uri: reference.kind === "upload" ? reference.asset.uri : reference.previewUrl }} style={styles.selectedImage} resizeMode="cover" />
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
      {localNotice ? <InlineNotice tone="warning">{localNotice}</InlineNotice> : null}

      <Modal visible={projectModalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setProjectModalVisible(false)}>
        <View style={[styles.modal, isRTL && { direction: "rtl" }]}>
          <View style={ui.spread}>
            <Text style={ui.cardTitle}>Mes images</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={() => setProjectModalVisible(false)}>
              <Ionicons name="close" size={24} color={KAM.text} />
            </Pressable>
          </View>
          {projectsLoading ? <ActivityIndicator color={KAM.violet} /> : null}
          {!projectsLoading && imageProjects.length === 0 ? (
            <InlineNotice>Aucune image terminée pour le moment. Créez une image ou ajoutez une photo de votre appareil.</InlineNotice>
          ) : null}
          <ScrollView contentContainerStyle={styles.projectList}>
            {imageProjects.map((project) => (
              <Pressable
                key={project.id}
                accessibilityRole="button"
                disabled={Boolean(loadingProjectId)}
                onPress={() => void selectProject(project)}
                style={({ pressed }) => [styles.projectRow, pressed && styles.pressed]}
              >
                <Ionicons name="image-outline" size={20} color={KAM.violet} />
                <Text translate={false} numberOfLines={1} style={styles.projectTitle}>{project.title?.trim() || t("Image terminée")}</Text>
                {loadingProjectId === project.id ? <ActivityIndicator size="small" color={KAM.violet} /> : <Ionicons name="add-circle-outline" size={20} color={KAM.violet} />}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </GlassCard>
  );
}

const makeStyles = () => StyleSheet.create({
  card: { gap: 12 },
  count: { color: KAM.muted, fontSize: 13, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  actionButton: { flexGrow: 1, flexBasis: 140 },
  selectedList: { gap: 10, paddingVertical: 2 },
  selectedItem: { width: 76, gap: 4, position: "relative" },
  selectedImage: { width: 76, height: 76, borderRadius: 12, backgroundColor: KAM.surfaceStrong },
  removeButton: { position: "absolute", top: -6, right: -6, backgroundColor: KAM.surface, borderRadius: 12 },
  selectedTitle: { color: KAM.muted, fontSize: 11, textAlign: "center" },
  modal: { flex: 1, backgroundColor: KAM.background, padding: 20, gap: 14 },
  projectList: { gap: 10, paddingBottom: 24 },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surface,
  },
  projectTitle: { flex: 1, color: KAM.text, fontWeight: "600" },
  pressed: { opacity: 0.78 },
});
