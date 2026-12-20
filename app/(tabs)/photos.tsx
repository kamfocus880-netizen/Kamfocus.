import Ionicons from "@expo/vector-icons/Ionicons";
import { useThemeContext } from "@/lib/theme-provider";
import { LowCreditBanner, PaymentMethodsBadge } from "@/components/low-credit-banner";
import { MonetizationSlot } from "@/components/monetization-slot";

import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import type { ImagePickerAsset } from "expo-image-picker";
import { router } from "expo-router";
import { SaveMediaButton } from "@/components/save-media-button";
import { ShareLinkButtons } from "@/components/share-link-buttons";
import type { SaveMediaInput } from "@/lib/save-media-types";
import { GenerationProgress } from "@/components/generation-progress";
import { PhotoEditPicker } from "@/components/photo-edit-picker";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { preparePhotoEditUpload, PhotoEditUploadError } from "@/lib/photo-edit-upload";
import { trpc } from "@/lib/trpc";
import { PHOTO_EDIT_MAX_REFERENCES, PHOTO_EDIT_NOTICE, PHOTO_EDIT_TOTAL_MAX_BYTES, type PhotoEditMode } from "@/shared/photo-edit";
import * as Crypto from "expo-crypto";

type PhotoMode = "create" | PhotoEditMode;

function decodedBase64Size(encoded: string): number {
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
}

export default function PhotosScreen() {
  useThemeContext();
  const { t, error: localizeError } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const [mode, setMode] = useState<PhotoMode>("create");
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"1:1" | "16:9" | "9:16" | "4:3" | "3:4">("1:1");
  const [selectedPhotos, setSelectedPhotos] = useState<ImagePickerAsset[]>([]);
  const [consent, setConsent] = useState(false);
  const requestKeyRef = useRef<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "warning">("success");
  const availability = trpc.providers.availability.useQuery();
  const createImage = trpc.media.createImage.useMutation();
  const editPhoto = trpc.media.editPhoto.useMutation();
  const job = trpc.projects.job.useQuery(
    { jobId: jobId ?? "00000000-0000-0000-0000-000000000000" },
    {
      enabled: Boolean(serverAuthenticated && jobId),
      refetchInterval: (query) => {
        const status = query.state.data?.status;
        return status === "completed" || status === "failed" ? false : 3_000;
      },
    },
  );
  const download = trpc.projects.downloadUrl.useMutation();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewRequestedRef = useRef<string | null>(null);
  const activeJob = Boolean(jobId && job.data && ["queued", "processing", "retry_wait"].includes(job.data.status));
  const pending = preparing || createImage.isPending || editPhoto.isPending;
  const needsConsent = mode !== "create";
  const expectedPhotoCountValid = mode === "enhance"
    ? selectedPhotos.length === 1
    : mode === "merge" && selectedPhotos.length >= 2 && selectedPhotos.length <= PHOTO_EDIT_MAX_REFERENCES;

  const [ratioW, ratioH] = aspectRatio.split(":").map(Number);
  const previewAspect = ratioW / ratioH;
  const completedProjectId = projectId && job.data?.status === "completed" && job.data.hasResult ? projectId : null;
  const fetchPreview = download.mutate;
  useEffect(() => {
    if (!completedProjectId || previewRequestedRef.current === completedProjectId) return;
    previewRequestedRef.current = completedProjectId;
    fetchPreview({ projectId: completedProjectId }, { onSuccess: (result) => setPreviewUrl(result.url) });
  }, [completedProjectId, fetchPreview]);

  const changeMode = (next: PhotoMode) => {
    if (pending || activeJob) return;
    setMode(next);
    setSelectedPhotos([]);
    setConsent(false);
    requestKeyRef.current = null;
    setPrompt("");
    setNotice(null);
  };

  const submit = async () => {
    if (!serverAuthenticated) {
      router.push("/login" as never);
      return;
    }
    if (needsConsent && (!expectedPhotoCountValid || !consent)) {
      setNoticeTone("warning");
      setNotice(mode === "enhance"
        ? t("Choisissez une photo et confirmez son envoi pour traitement.")
        : t("Choisissez au moins deux photos et confirmez leur envoi pour traitement."));
      return;
    }

    setNotice(null);
    setNoticeTone("success");
    setPreparing(needsConsent);
    try {
      let result: { jobId: string; projectId: string };
      if (mode === "create") {
        if (prompt.trim().length < 3) throw new Error("Décrivez l’image à créer.");
        result = await createImage.mutateAsync({ prompt, aspectRatio });
      } else {
        const requestKey = requestKeyRef.current ?? Crypto.randomUUID();
        requestKeyRef.current = requestKey;
        const references = await Promise.all(selectedPhotos.map(preparePhotoEditUpload));
        const totalBytes = references.reduce((sum, reference) => sum + decodedBase64Size(reference.image.dataBase64), 0);
        if (totalBytes > PHOTO_EDIT_TOTAL_MAX_BYTES) throw new PhotoEditUploadError("Les photos dépassent la limite totale de 12 Mo. Choisissez des fichiers plus légers.");
        result = await editPhoto.mutateAsync({
          requestKey,
          mode,
          prompt: mode === "merge" ? prompt : "",
          references,
          consent: true,
          aspectRatio,
        });
      }
      requestKeyRef.current = null;
      setJobId(result.jobId);
      setProjectId(result.projectId);
      setNotice(needsConsent
        ? t("Votre photo est en cours de traitement. L’original reste séparé.")
        : t("Votre demande est lancée. La création peut prendre quelques minutes."));
    } catch (caught) {
      setNoticeTone("warning");
      setNotice(caught instanceof PhotoEditUploadError
        ? localizeError(caught.message)
        : mode === "create"
          ? t("La création n’a pas pu commencer. Vérifiez votre solde ou réessayez plus tard.")
          : t("La retouche n’a pas pu commencer. Réessayez plus tard."));
    } finally {
      setPreparing(false);
    }
  };

  const getImageSource = async (): Promise<SaveMediaInput> => {
    if (!projectId) throw new Error("download-failed");
    const result = await download.mutateAsync({ projectId });
    return { url: result.url, downloadPath: result.downloadPath, fileName: result.fileName, contentType: result.contentType, kind: "image" };
  };

  const modes: { id: PhotoMode; label: string }[] = [
    { id: "create", label: "Créer" },
    { id: "enhance", label: "Améliorer" },
    { id: "merge", label: "Fusionner" },
  ];

  return (
    <Screen>
      <ScreenHeader eyebrow={t("CRÉATION D’IMAGES")} title={t("Photos")} subtitle={t("Créez, améliorez ou fusionnez des photos.")} />
      <LowCreditBanner />
      {serverAuthLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {!serverAuthenticated && !serverAuthLoading ? <GlassCard>
        <InlineNotice tone="warning">Connectez-vous avec votre compte pour créer des images et retrouver vos créations.</InlineNotice>
        <PrimaryButton title="Recevoir mon lien de connexion" icon="mail-outline" onPress={() => router.push("/login" as never)} />
      </GlassCard> : null}
      <GlassCard>
        <View style={ui.spread}>
          <Text style={ui.cardTitle}>Photos</Text>
          <Pill tone={serverAuthenticated ? "success" : "warning"}>{serverAuthenticated ? "COMPTE CONNECTÉ" : "CONNEXION REQUISE"}</Pill>
        </View>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {modes.map((item) => {
            const active = mode === item.id;
            return <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: pending || activeJob }}
              disabled={pending || activeJob}
              onPress={() => changeMode(item.id)}
              style={{ borderRadius: 12, borderWidth: 1, borderColor: active ? KAM.violet : KAM.border, backgroundColor: active ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 12, paddingVertical: 10, opacity: pending || activeJob ? 0.55 : 1 }}
            >
              <Text style={{ color: active ? KAM.text : KAM.muted, fontSize: 12, fontWeight: "700" }}>{item.label}</Text>
            </Pressable>;
          })}
        </View>
        {mode === "create" ? <>
          <Field label="Votre idée" value={prompt} onChangeText={setPrompt} placeholder="Décrivez l’image à créer…" multiline maxLength={3_000} editable={!pending && !activeJob} />
          <Text style={ui.body}>Format</Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {(["1:1", "16:9", "9:16", "4:3", "3:4"] as const).map((ratio) => {
              const active = aspectRatio === ratio;
              return <Pressable
                key={ratio}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: pending || activeJob }}
                disabled={pending || activeJob}
                onPress={() => setAspectRatio(ratio)}
                style={{ borderRadius: 12, borderWidth: 1, borderColor: active ? KAM.violet : KAM.border, backgroundColor: active ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 12, paddingVertical: 10, opacity: pending || activeJob ? 0.55 : 1 }}
              >
                <Text style={{ color: active ? KAM.text : KAM.muted, fontSize: 12, fontWeight: "700" }}>{ratio}</Text>
              </Pressable>;
            })}
          </View>
        </> : <>
          <InlineNotice>{PHOTO_EDIT_NOTICE}</InlineNotice>
          <Text style={ui.body}>{mode === "enhance"
            ? "Réduit le bruit et améliore légèrement la netteté et les couleurs."
            : "Choisissez 2 à 6 photos. Elles seront réunies en références pour créer une seule scène."}</Text>
          <PhotoEditPicker
            mode={mode}
            disabled={pending || activeJob}
            assets={selectedPhotos}
            onChange={(assets) => { setSelectedPhotos(assets); setConsent(false); requestKeyRef.current = null; setNotice(null); }}
            onError={(message) => { setNoticeTone("warning"); setNotice(message); }}
          />
          {mode === "merge" ? <Field label="Décrivez la scène souhaitée (facultatif)" value={prompt} onChangeText={(value) => { setPrompt(value); requestKeyRef.current = null; }} placeholder="Réunir ces personnes dans un même paysage…" multiline maxLength={3_000} editable={!pending && !activeJob} /> : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel="J’autorise l’envoi de ces photos pour traitement et confirme avoir le droit de les utiliser."
            accessibilityState={{ checked: consent, disabled: pending }}
            disabled={pending}
            onPress={() => setConsent((checked) => !checked)}
            style={{ paddingVertical: 5 }}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}><Ionicons name={consent ? "checkbox" : "square-outline"} size={21} color={consent ? KAM.violet : KAM.muted} accessibilityElementsHidden importantForAccessibility="no" /><Text style={[ui.body, { flex: 1 }]}>J’autorise l’envoi de ces photos pour traitement et confirme avoir le droit de les utiliser.</Text></View>
          </Pressable>
          <InlineNotice tone="muted">L’original n’est pas remplacé. Un visage ou un détail peut changer; gardez votre photo source.</InlineNotice>
        </>}
        <PrimaryButton
          title={pending
            ? "Préparation…"
            : mode === "create" ? "Créer une image"
              : mode === "enhance" ? "Améliorer la photo"
                : "Fusionner les photos"}
          icon={mode === "merge" ? "git-merge-outline" : mode === "enhance" ? "sparkles-outline" : "image-outline"}
          onPress={() => void submit()}
          disabled={!serverAuthenticated || pending || activeJob || availability.data?.image === false || availability.data?.mediaWorker === false
            || (mode === "create" && prompt.trim().length < 3)
            || (needsConsent && (!expectedPhotoCountValid || !consent))}
        />
        {availability.data?.mediaWorker === false ? <InlineNotice tone="warning">La création est momentanément en pause. Réessayez plus tard.</InlineNotice> : null}
        {availability.data?.image === false ? <InlineNotice tone="warning">La création de photos est momentanément indisponible. Réessayez plus tard.</InlineNotice> : null}
        {notice ? <InlineNotice tone={noticeTone}>{notice}</InlineNotice> : null}
        {jobId && job.data ? <GenerationProgress status={job.data.status} progressPercent={job.data.progressPercent} progressLabel={job.data.progressLabel} createdAt={job.data.createdAt} failureMessage={job.data.failureMessage} /> : null}
        {jobId && job.data?.status === "completed" && previewUrl ? <Image
          source={{ uri: previewUrl }}
          accessibilityIgnoresInvertColors
          resizeMode="contain"
          style={{ width: "100%", aspectRatio: previewAspect, borderRadius: 14, backgroundColor: KAM.surfaceStrong }}
        /> : null}
        {jobId && job.data?.status === "completed" ? <SaveMediaButton getSource={getImageSource} disabled={!projectId} /> : null}
        {jobId && job.data?.status === "completed" && projectId ? <ShareLinkButtons source="project" id={projectId} /> : null}
        {job.error ? <InlineNotice tone="warning">Le résultat n’a pas pu être actualisé. Consultez vos projets.</InlineNotice> : null}
      </GlassCard>
      <MonetizationSlot />
    </Screen>
  );
}
