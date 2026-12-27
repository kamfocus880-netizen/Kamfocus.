import Ionicons from "@expo/vector-icons/Ionicons";
import { useThemeContext } from "@/lib/theme-provider";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import type * as ImagePicker from "expo-image-picker";
import { openAuthModal } from "@/lib/auth-modal-store";
import { MonetizationSlot } from "@/components/monetization-slot";

import { GenerationProgress } from "@/components/generation-progress";
import { GeneratedMediaActions } from "@/components/generated-media-actions";
import { VideoImageProjectOption, VideoInspiration, VideoReferenceChoice } from "@/components/video-inspiration";
import { VideoSourcePicker } from "@/components/video-source-picker";
import { VideoMusicPickerButton, VideoMusicPreviewCard } from "@/components/video-music-picker";
import { VoiceRecorder } from "@/components/voice-recorder";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { prepareVideoReferenceUpload } from "@/lib/video-reference-upload";
import { prepareVideoSourceUpload } from "@/lib/video-source-upload";
import { prepareVideoMusicUpload, VideoMusicUploadError, type VideoMusicSelection } from "@/lib/video-music-upload";
import { trpc } from "@/lib/trpc";
import { MUSIC_PRICE_CREDITS, videoCreditsForDuration } from "@/shared/pricing";
import { VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE, VIDEO_SOURCE_NOTICE } from "@/shared/video-source";
import { VIDEO_MAX_REFERENCES, VIDEO_REFERENCE_NOTICE, type VideoReferenceInput, type VideoSuggestedId } from "@/shared/video-inspiration";
import { MAX_SINGLE_CLIP_SECONDS } from "@/shared/video-duration";
import { deriveVideoDuration } from "@/shared/video-auto-duration";

type Mode = "video" | "music";
function ComposeChoice({ label, items, selectedId, fallbackTitle, disabled, onSelect }: {
  label: string;
  items: { id: string; title: string | null }[];
  selectedId: string | null;
  fallbackTitle: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text translate={false} style={[ui.body, { fontWeight: "700" }]}>{label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {items.map((item) => {
          const selected = item.id === selectedId;
          const title = item.title?.trim() || fallbackTitle;
          return <Pressable
            key={item.id}
            accessibilityRole="radio"
            accessibilityLabel={title}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onSelect(item.id)}
            style={({ pressed }) => [{
              maxWidth: "100%",
              minHeight: 40,
              paddingHorizontal: 12,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: selected ? 2 : 1,
              borderColor: selected ? KAM.violet : KAM.border,
              backgroundColor: selected ? KAM.selection : KAM.surface,
              opacity: disabled ? 0.55 : pressed ? 0.78 : 1,
            }]}
          >
            <Text translate={false} numberOfLines={1} style={{ color: selected ? KAM.violetDark : KAM.text, fontWeight: selected ? "800" : "600" }}>{title.length > 36 ? `${title.slice(0, 35)}…` : title}</Text>
          </Pressable>;
        })}
      </View>
    </View>
  );
}

/**
 * Studio de création partagé par deux onglets :
 * - « videos » : création de vidéos (et assemblage vidéo + musique) ;
 * - « music » : onglet Musique, studio de génération de musique (voix + musique ou instrumental seul, chanson de référence).
 */
export function CreationStudio({ section }: { section: Mode }) {
  const musicSection = section === "music";
  useThemeContext();
  const { t, number, error: localizeError } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const [videoPrompt, setVideoPrompt] = useState("");
  const [musicLyrics, setMusicLyrics] = useState("");
  const [musicInstrumental, setMusicInstrumental] = useState(false);
  const [musicVoiceLanguage, setMusicVoiceLanguage] = useState<"auto" | "ar" | "fr" | "en" | "bn">("auto");
  const [musicVoiceGender, setMusicVoiceGender] = useState<"auto" | "male" | "female">("auto");
  // « Ma voix + mélodie » : la vraie voix de l’utilisateur (micro ou fichier) mixée sur la mélodie de référence.
  const [musicOwnVoice, setMusicOwnVoice] = useState(false);
  const [musicUserVoice, setMusicUserVoice] = useState<VideoMusicSelection | null>(null);
  const [musicReferenceAudio, setMusicReferenceAudio] = useState<VideoMusicSelection | null>(null);
  const mode: Mode = section;
  const [selectedReferences, setSelectedReferences] = useState<VideoReferenceChoice[]>([]);
  const selectedReferencesRef = useRef<VideoReferenceChoice[]>([]);
  const [sourceVideo, setSourceVideo] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [sourceConsent, setSourceConsent] = useState(false);
  const [backgroundMusic, setBackgroundMusic] = useState<VideoMusicSelection | null>(null);
  const submitLock = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [resultKind, setResultKind] = useState<"video" | "music" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const availability = trpc.providers.availability.useQuery();
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 15_000 : false });
  const projects = trpc.projects.list.useQuery(undefined, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated && jobId ? 10_000 : false });
  const createVideo = trpc.media.createVideo.useMutation();
  const createMusic = trpc.media.createMusic.useMutation();
  const composeVideo = trpc.media.composeVideo.useMutation();
  const download = trpc.projects.downloadUrl.useMutation();
  const job = trpc.projects.job.useQuery(
    { jobId: jobId ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: Boolean(serverAuthenticated && jobId), refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "completed" || status === "failed" ? false : 5_000;
    } },
  );
  const [selectedComposeVideoId, setSelectedComposeVideoId] = useState<string | null>(null);
  const [selectedComposeMusicId, setSelectedComposeMusicId] = useState<string | null>(null);
  const completedVideos = useMemo(() => projects.data?.filter((item) => item.kind === "video" && item.status === "completed") ?? [], [projects.data]);
  const completedMusic = useMemo(() => projects.data?.filter((item) => item.kind === "music" && item.status === "completed") ?? [], [projects.data]);
  const completedImageProjects = useMemo<VideoImageProjectOption[]>(
    () => projects.data?.filter((item) => item.kind === "image" && item.status === "completed" && item.hasMedia).map(({ id, title }) => ({ id, title })) ?? [],
    [projects.data],
  );
  const composeVideoProject = completedVideos.find((item) => item.id === selectedComposeVideoId) ?? completedVideos[0];
  const composeMusicProject = completedMusic.find((item) => item.id === selectedComposeMusicId) ?? completedMusic[0];
  // The duration is automatic: derived from the prompt and the sequences it describes (same rules as the server).
  // With a source clip it also covers that clip and stays within one 15 s call.
  const sourceClipSeconds = sourceVideo?.duration != null && Number.isFinite(sourceVideo.duration) ? sourceVideo.duration / 1_000 : null;
  const autoDuration = useMemo(
    () => deriveVideoDuration(videoPrompt, { hasSourceClip: Boolean(sourceVideo), sourceClipSeconds }),
    [videoPrompt, sourceVideo, sourceClipSeconds],
  );
  const durationLoweredForClip = Boolean(sourceVideo) && deriveVideoDuration(videoPrompt).durationSeconds > MAX_SINGLE_CLIP_SECONDS;
  const durationRaisedForClip = autoDuration.reason === "clip";
  const balance = wallet.data?.balanceCredits;
  const effectiveVideoDuration = autoDuration.durationSeconds;
  const longVideoParts = autoDuration.segments > 1 ? autoDuration.segments : 0;
  const videoCost = videoCreditsForDuration(effectiveVideoDuration);
  const musicCost = availability.data?.musicPriceCredits ?? MUSIC_PRICE_CREDITS;
  const currentCost = mode === "video" ? videoCost : musicCost;
  const insufficientBalance = balance !== undefined && balance < currentCost;
  const activeJob = Boolean(jobId && (!job.data || ["queued", "processing", "retry_wait"].includes(job.data.status)));
  const pending = preparing || createVideo.isPending || createMusic.isPending;
  const unavailable = mode === "video" ? availability.data?.video === false : availability.data?.music === false;

  useEffect(() => {
    selectedReferencesRef.current = selectedReferences;
  }, [selectedReferences]);

  useEffect(() => () => {
    if (backgroundMusic?.previewUrl) {
      try { URL.revokeObjectURL(backgroundMusic.previewUrl); } catch { /* ignore */ }
    }
  }, [backgroundMusic]);

  const replaceReferences = (next: VideoReferenceChoice[]) => {
    if (submitLock.current) return;
    selectedReferencesRef.current = next;
    setSelectedReferences(next);
    setSourceConsent(false);
  };

  const addReference = (candidate: VideoReferenceChoice) => {
    const existing = selectedReferencesRef.current;
    if (existing.some((reference) => reference.key === candidate.key)) return;
    if (existing.length >= VIDEO_MAX_REFERENCES) {
      setNotice(t("Vous pouvez choisir jusqu’à {0} références. Retirez-en une pour en ajouter une autre.", number(VIDEO_MAX_REFERENCES)));
      return;
    }
    replaceReferences([...existing, candidate]);
    setNotice(null);
  };

  const removeReference = (key: string) => {
    replaceReferences(selectedReferencesRef.current.filter((reference) => reference.key !== key));
  };

  const addSuggestedReference = (id: VideoSuggestedId, title: string) => {
    addReference({ key: `suggested:${id}`, kind: "suggested", id, title });
  };

  const selectSuggestion = (suggestion: (typeof import("@/shared/video-inspiration").VIDEO_SUGGESTIONS)[number]) => {
    setVideoPrompt(t(suggestion.prompt));
    setNotice(null);
    if (suggestion.referenceId) addSuggestedReference(suggestion.referenceId, t(suggestion.title));
  };

  const selectLocalPhoto = (asset: ImagePicker.ImagePickerAsset) => {
    addReference({
      key: `upload:${Date.now()}`,
      kind: "upload",
      asset,
      title: asset.fileName?.trim() || t("Photo personnelle"),
    });
  };

  const previewProject = async (selectedProjectId: string) => {
    const result = await download.mutateAsync({ projectId: selectedProjectId });
    return result.url;
  };

  const addProjectReference = (selectedProject: VideoImageProjectOption, previewUrl: string) => {
    addReference({
      key: `project:${selectedProject.id}`,
      kind: "project",
      projectId: selectedProject.id,
      previewUrl,
      title: selectedProject.title || t("Image terminée"),
    });
  };

  const submit = async () => {
    if (submitLock.current) return;
    if (!serverAuthenticated) {
      openAuthModal("signup");
      return;
    }
    if (insufficientBalance) {
      setNotice(t("Votre solde est insuffisant pour cette création ({0} crédits nécessaires).", number(currentCost)));
      return;
    }
    if (mode === "music" && musicOwnVoice && (!musicReferenceAudio || !musicUserVoice)) {
      setNotice(t("Pour « Ma voix + mélodie », ajoutez votre voix (micro ou fichier) et une chanson de référence."));
      return;
    }
    if (mode === "video" && selectedReferencesRef.current.length > VIDEO_MAX_REFERENCES) return;
    if (mode === "video" && sourceVideo && (!selectedReferencesRef.current.length || !sourceConsent)) {
      setNotice(t("Ajoutez une photo de personnage et confirmez votre autorisation pour ces contenus."));
      return;
    }
    submitLock.current = true;
    setPreparing(true);
    setNotice(null);
    try {
      if (mode === "video") {
        const references: VideoReferenceInput[] = await Promise.all(selectedReferencesRef.current.map(async (reference) => {
          if (reference.kind === "suggested") return { kind: "suggested", id: reference.id };
          if (reference.kind === "project") return { kind: "project", projectId: reference.projectId };
          return prepareVideoReferenceUpload(reference.asset);
        }));
        const preparedSource = sourceVideo ? await prepareVideoSourceUpload(sourceVideo) : undefined;
        const preparedMusic = backgroundMusic ? await prepareVideoMusicUpload(backgroundMusic) : undefined;
        const result = await createVideo.mutateAsync({
          prompt: videoPrompt,
          ...(references.length ? { references } : {}),
          ...(preparedSource ? { sourceVideo: preparedSource, sourceConsent: true } : {}),
          ...(preparedMusic ? { backgroundMusic: preparedMusic } : {}),
        });
        setJobId(result.jobId);
        setProjectId(result.projectId);
        setResultKind("video");
        setNotice(t("Votre demande est lancée. La création peut prendre quelques minutes."));
      } else {
        const preparedReferenceAudio = musicReferenceAudio ? await prepareVideoMusicUpload(musicReferenceAudio) : undefined;
        const preparedUserVoice = musicOwnVoice && musicUserVoice ? await prepareVideoMusicUpload(musicUserVoice) : undefined;
        // Un seul champ « Paroles et style » : le serveur sépare la description du style et les paroles.
        const result = await createMusic.mutateAsync({
          prompt: musicLyrics.trim(),
          ...(musicInstrumental ? { instrumental: true } : {}),
          ...(!musicInstrumental && !musicOwnVoice && musicVoiceLanguage !== "auto" ? { voiceLanguage: musicVoiceLanguage } : {}),
          ...(!musicInstrumental && !musicOwnVoice && musicVoiceGender !== "auto" ? { voiceGender: musicVoiceGender } : {}),
          ...(preparedReferenceAudio ? { referenceAudio: preparedReferenceAudio } : {}),
          ...(preparedUserVoice ? { userVoiceAudio: preparedUserVoice } : {}),
        });
        setJobId(result.jobId);
        setProjectId(result.projectId);
        setResultKind("music");
        setNotice(t("Votre demande est lancée. La création peut prendre quelques minutes."));
      }
    } catch (caught) {
      setNotice(caught instanceof VideoMusicUploadError || (caught instanceof Error && caught.message === VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE)
        ? localizeError(caught.message)
        : t("La création n’a pas pu commencer. Vérifiez votre solde ou réessayez plus tard."));
    } finally {
      submitLock.current = false;
      setPreparing(false);
    }
  };

  const compose = async () => {
    if (!serverAuthenticated) {
      openAuthModal("signup");
      return;
    }
    const video = composeVideoProject;
    const music = composeMusicProject;
    if (!video || !music) return;
    setNotice(null);
    try {
      const result = await composeVideo.mutateAsync({ videoProjectId: video.id, musicProjectId: music.id });
      setJobId(result.jobId);
      setProjectId(result.projectId);
      setResultKind("video");
      setNotice(t("Votre assemblage est lancé."));
    } catch {
      setNotice(t("L’assemblage n’a pas pu commencer. Réessayez plus tard."));
    }
  };

  const costLabel = mode === "video"
    ? sourceVideo
      ? t("Intégrer le personnage · {0} crédits", number(currentCost))
      : t("Créer la vidéo · {0} crédits", number(currentCost))
    : musicOwnVoice ? t("Mixer ma voix + mélodie · {0} crédits", number(currentCost)) : t("Créer la musique · {0} crédits", number(currentCost));

  return (
    <Screen>
      {musicSection
        ? <ScreenHeader eyebrow={t("VIDÉO ET MUSIQUE")} title={t("Musique")} subtitle={t("Créez une vidéo ou une musique et suivez son avancement ici.")} />
        : <ScreenHeader eyebrow={t("VIDÉO ET MUSIQUE")} title={t("Vidéos")} subtitle={t("Créez une vidéo ou une musique et suivez son avancement ici.")} />}
      {serverAuthLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {!serverAuthenticated && !serverAuthLoading ? <GlassCard>
        <InlineNotice tone="warning">Un compte connecté est nécessaire pour créer des vidéos ou de la musique, assembler et retrouver vos projets.</InlineNotice>
        <PrimaryButton title="Connexion ou créer un compte" icon="person-add-outline" onPress={() => openAuthModal("signup")} />
      </GlassCard> : null}
      {musicSection ? null : <PrimaryButton title="Créer une musique" icon="musical-notes-outline" secondary onPress={() => router.push("/(tabs)/music" as never)} />}
      {mode === "video" ? <VideoInspiration
        disabled={pending || composeVideo.isPending}
        selectedReferences={selectedReferences}
        imageProjects={completedImageProjects}
        projectsLoading={serverAuthenticated && projects.isLoading}
        projectPickerEnabled={serverAuthenticated}
        onUseSuggestion={selectSuggestion}
        onAddPhoto={selectLocalPhoto}
        onRemoveReference={removeReference}
        onPreviewProject={previewProject}
        onAddProjectReference={addProjectReference}
        sourceAction={<VideoSourcePicker
          compact
          disabled={pending || composeVideo.isPending}
          asset={sourceVideo}
          onChange={(asset) => { if (submitLock.current) return; setSourceVideo(asset); setSourceConsent(false); setNotice(null); }}
          onError={setNotice}
        />}
        musicAction={<VideoMusicPickerButton
          compact
          disabled={pending || composeVideo.isPending}
          music={backgroundMusic}
          onChange={(next) => { if (submitLock.current) return; setBackgroundMusic(next); setNotice(null); }}
          onError={setNotice}
        />}
        musicPreview={backgroundMusic ? <VideoMusicPreviewCard
          music={backgroundMusic}
          disabled={pending || composeVideo.isPending}
          onRemove={() => {
            if (submitLock.current) return;
            try { URL.revokeObjectURL(backgroundMusic.previewUrl); } catch { /* ignore */ }
            setBackgroundMusic(null);
          }}
        /> : null}
      /> : null}
      <GlassCard>
        <View style={ui.spread}>
          <Text style={ui.cardTitle}>{mode === "video" ? sourceVideo ? "Intégrer le personnage" : "Créer une vidéo" : "Créer une musique"}</Text>
          <Pill tone={serverAuthenticated ? "success" : "warning"}>{serverAuthenticated ? "COMPTE CONNECTÉ" : "CONNEXION REQUISE"}</Pill>
        </View>
        {mode === "video" ? <Field label={sourceVideo ? "Action du personnage" : "Description de la scène"} value={videoPrompt} onChangeText={setVideoPrompt} placeholder={sourceVideo ? "Le personnage de la première photo entre à droite et salue…" : "Décrivez la scène. Paroles exactes entre guillemets…"} multiline maxLength={3_000} /> : null}
        {mode === "music" ? <View style={{ gap: 10 }}>
          <View style={{ gap: 8 }}>
            <Text style={[ui.body, { fontWeight: "700" }]}>{musicOwnVoice ? "Chanson de référence audio (mélodie, obligatoire)" : "Chanson de référence audio (facultatif)"}</Text>
            <InlineNotice>{musicOwnVoice ? "Ajoutez la chanson de référence (MP3 ou M4A, 8 Mo max) : sa mélodie est conservée, le chanteur d’origine est retiré, et votre vraie voix est mixée par-dessus." : musicInstrumental ? "Importez une chanson de référence (MP3 ou M4A, 8 Mo max) pour guider le style et le rythme." : "Importez une chanson de référence (MP3 ou M4A, 8 Mo max) : avec « Voix IA + musique », sa mélodie exacte est conservée et une nouvelle voix est mixée par-dessus avec vos paroles."}</InlineNotice>
            <VideoMusicPickerButton
              disabled={pending || composeVideo.isPending}
              music={musicReferenceAudio}
              addLabel="Ajouter une chanson de référence"
              changeLabel="Changer la chanson de référence"
              onChange={(next) => { if (submitLock.current) return; setMusicReferenceAudio(next); setNotice(null); }}
              onError={setNotice}
            />
            {musicReferenceAudio ? <VideoMusicPreviewCard
              music={musicReferenceAudio}
              disabled={pending || composeVideo.isPending}
              onRemove={() => {
                if (submitLock.current) return;
                try { URL.revokeObjectURL(musicReferenceAudio.previewUrl); } catch { /* ignore */ }
                setMusicReferenceAudio(null);
              }}
            /> : null}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: !musicInstrumental && !musicOwnVoice, disabled: pending || composeVideo.isPending }}
              disabled={pending || composeVideo.isPending}
              onPress={() => { setMusicInstrumental(false); setMusicOwnVoice(false); }}
              style={{ flex: 1, minHeight: 40, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: !musicInstrumental && !musicOwnVoice ? KAM.violet : KAM.border, backgroundColor: !musicInstrumental && !musicOwnVoice ? KAM.selection : KAM.surfaceStrong }}
            >
              <Text style={[ui.body, { fontWeight: "700", color: !musicInstrumental && !musicOwnVoice ? KAM.text : KAM.muted }]}>Voix IA + musique</Text>
            </Pressable>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: musicInstrumental && !musicOwnVoice, disabled: pending || composeVideo.isPending }}
              disabled={pending || composeVideo.isPending}
              onPress={() => { setMusicInstrumental(true); setMusicOwnVoice(false); }}
              style={{ flex: 1, minHeight: 40, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: musicInstrumental && !musicOwnVoice ? KAM.violet : KAM.border, backgroundColor: musicInstrumental && !musicOwnVoice ? KAM.selection : KAM.surfaceStrong }}
            >
              <Text style={[ui.body, { fontWeight: "700", color: musicInstrumental && !musicOwnVoice ? KAM.text : KAM.muted }]}>Instrumental seul</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: musicOwnVoice, disabled: pending || composeVideo.isPending }}
            disabled={pending || composeVideo.isPending}
            onPress={() => { setMusicOwnVoice(true); setMusicInstrumental(false); setNotice(null); }}
            style={{ minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: musicOwnVoice ? 2 : 1, borderColor: musicOwnVoice ? KAM.violet : KAM.border, backgroundColor: musicOwnVoice ? KAM.selection : KAM.surfaceStrong }}
          >
            <Text style={[ui.body, { fontWeight: "700", color: musicOwnVoice ? KAM.text : KAM.muted }]}>Ma voix + mélodie</Text>
          </Pressable>
          <Text style={[ui.body, { color: KAM.muted }]}>{musicOwnVoice ? "Ma voix + mélodie : mixe votre propre voix (enregistrée au micro ou importée) sur la mélodie de la chanson de référence." : musicInstrumental ? "Instrumental seul : musique sans chant." : "Voix IA + musique : une voix du serveur (arabe, français, anglais ou bengali) chante vos paroles de façon fluide et mélodique, sans ralentissement."}</Text>
          {!musicInstrumental && !musicOwnVoice ? <View style={{ gap: 8 }}>
            <Text style={[ui.body, { fontWeight: "700" }]}>Voix du serveur</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {([
                { id: "auto", label: "Auto" },
                { id: "ar", label: "Voix arabe" },
                { id: "fr", label: "Voix française" },
                { id: "en", label: "Voix anglaise" },
                { id: "bn", label: "Voix bengalie" },
              ] as const).map((opt) => (
                <Pressable
                  key={opt.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: musicVoiceLanguage === opt.id, disabled: pending || composeVideo.isPending }}
                  disabled={pending || composeVideo.isPending}
                  onPress={() => setMusicVoiceLanguage(opt.id)}
                  style={{ flexGrow: 1, minWidth: 92, minHeight: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: musicVoiceLanguage === opt.id ? KAM.violet : KAM.border, backgroundColor: musicVoiceLanguage === opt.id ? KAM.selection : KAM.surfaceStrong }}
                >
                  <Text style={[ui.body, { fontWeight: "700", color: musicVoiceLanguage === opt.id ? KAM.text : KAM.muted }]}>{opt.label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {([
                { id: "auto", label: "Timbre auto" },
                { id: "male", label: "Homme" },
                { id: "female", label: "Femme" },
              ] as const).map((opt) => (
                <Pressable
                  key={opt.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: musicVoiceGender === opt.id, disabled: pending || composeVideo.isPending }}
                  disabled={pending || composeVideo.isPending}
                  onPress={() => setMusicVoiceGender(opt.id)}
                  style={{ flex: 1, minHeight: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: musicVoiceGender === opt.id ? KAM.violet : KAM.border, backgroundColor: musicVoiceGender === opt.id ? KAM.selection : KAM.surfaceStrong }}
                >
                  <Text style={[ui.body, { fontWeight: "700", color: musicVoiceGender === opt.id ? KAM.text : KAM.muted }]}>{opt.label}</Text>
                </Pressable>
              ))}
            </View>
          </View> : null}
          {musicOwnVoice ? <View style={{ gap: 8 }}>
            <Text style={[ui.body, { fontWeight: "700" }]}>Ma voix (obligatoire)</Text>
            <InlineNotice>Enregistrez votre voix au micro ou importez un fichier audio de votre voix (8 Mo max). Votre vraie voix est conservée et mixée en qualité studio sur la mélodie de la chanson de référence.</InlineNotice>
            <VoiceRecorder
              disabled={pending || composeVideo.isPending}
              onRecorded={(next) => {
                if (submitLock.current) return;
                if (musicUserVoice?.previewUrl && Platform.OS === "web") { try { URL.revokeObjectURL(musicUserVoice.previewUrl); } catch { /* ignore */ } }
                setMusicUserVoice(next);
                setNotice(null);
              }}
              onError={setNotice}
            />
            <VideoMusicPickerButton
              disabled={pending || composeVideo.isPending}
              music={musicUserVoice}
              addLabel="Importer un fichier de ma voix"
              changeLabel="Changer le fichier de ma voix"
              onChange={(next) => { if (submitLock.current) return; setMusicUserVoice(next); setNotice(null); }}
              onError={setNotice}
            />
            {musicUserVoice ? <VideoMusicPreviewCard
              music={musicUserVoice}
              disabled={pending || composeVideo.isPending}
              onRemove={() => {
                if (submitLock.current) return;
                try { URL.revokeObjectURL(musicUserVoice.previewUrl); } catch { /* ignore */ }
                setMusicUserVoice(null);
              }}
            /> : null}
          </View> : null}
          {musicOwnVoice ? <InlineNotice>Ma voix + mélodie : votre voix enregistrée (ou importée) est mixée telle quelle sur la mélodie. Chantez vous-même vos paroles en vous aidant du texte ci-dessous. Pour que vos paroles écrites soient chantées par une voix, choisissez « Voix IA + musique ».</InlineNotice> : null}
          <Field
            label={musicOwnVoice ? "Paroles à chanter (aide-mémoire pendant l’enregistrement)" : musicInstrumental ? "Style (facultatif)" : "Paroles et style (facultatif)"}
            value={musicLyrics}
            onChangeText={setMusicLyrics}
            placeholder={musicOwnVoice ? "Écrivez ici les paroles que vous allez chanter : elles restent affichées pendant que vous enregistrez votre voix…" : musicInstrumental ? "Décrivez le style ou l’ambiance souhaitée, ou utilisez seulement votre chanson de référence…" : "Écrivez vos paroles ou décrivez le style souhaité (laissez vide pour des paroles automatiques). Paroles en arabe : la chanson est chantée uniquement en arabe…"}
            multiline
            maxLength={3_000}
          />
        </View> : null}
        {mode === "video" ? <View style={{ gap: 8 }}>
          <Text style={[ui.body, { fontWeight: "700" }]}>{t("Durée de la vidéo")}</Text>
          <InlineNotice>La durée de la vidéo s’adapte automatiquement à votre description et aux séquences générées.</InlineNotice>
          <Text translate={false} style={ui.body}>{t("Durée estimée : {0} secondes · {1} séquence(s) · {2} crédits", number(effectiveVideoDuration), number(autoDuration.sequences), number(videoCost))}</Text>
          {longVideoParts > 0 ? <InlineNotice>{t("Vidéo longue : {0} parties de 15 secondes maximum, créées l’une après l’autre puis assemblées. Comptez environ {1} minutes.", number(longVideoParts), number(longVideoParts * 2))}</InlineNotice> : null}
          {durationLoweredForClip ? <InlineNotice>{t("Avec un clip source, la durée est limitée à 15 secondes.")}</InlineNotice> : null}
          {durationRaisedForClip ? <InlineNotice>{t("La durée a été ajustée à {0} secondes pour couvrir votre clip.", number(effectiveVideoDuration))}</InlineNotice> : null}
        </View> : null}
        {mode === "video" && sourceVideo ? <>
          <InlineNotice>{VIDEO_SOURCE_NOTICE}</InlineNotice>
          {!selectedReferences.length ? <InlineNotice tone="warning">Ajoutez une photo du personnage. La première photo guide le personnage principal.</InlineNotice> : null}
          <Pressable accessibilityRole="checkbox" accessibilityLabel="J’ai l’autorisation d’utiliser ces contenus et l’accord des personnes représentées." accessibilityState={{ checked: sourceConsent, disabled: pending }} disabled={pending} onPress={() => setSourceConsent((value) => !value)} style={{ paddingVertical: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}><Ionicons name={sourceConsent ? "checkbox" : "square-outline"} size={21} color={sourceConsent ? KAM.violet : KAM.muted} accessibilityElementsHidden importantForAccessibility="no" /><Text style={[ui.body, { flex: 1 }]}>J’ai l’autorisation d’utiliser ces contenus et l’accord des personnes représentées.</Text></View>
          </Pressable>
        </> : null}
        {mode === "video" && !sourceVideo && selectedReferences.length > 0 ? <InlineNotice>{VIDEO_REFERENCE_NOTICE}</InlineNotice> : null}
        <PrimaryButton title={preparing ? "Préparation…" : costLabel} icon={mode === "video" ? "play-outline" : "musical-note-outline"} onPress={() => void submit()} disabled={(serverAuthenticated && balance === undefined) || (mode === "video" ? videoPrompt.trim().length < 3 : musicOwnVoice ? (!musicReferenceAudio || !musicUserVoice) : musicLyrics.trim().length < 3 && !musicReferenceAudio) || pending || composeVideo.isPending || activeJob || Boolean(unavailable) || availability.data?.mediaWorker !== true || Boolean(mode === "video" && sourceVideo && (!selectedReferences.length || !sourceConsent))} />
        {unavailable ? <InlineNotice tone="warning">Cette création est momentanément indisponible. Réessayez plus tard.</InlineNotice> : null}
        {availability.data?.mediaWorker === false ? <InlineNotice tone="warning">Les créations sont momentanément en pause. Réessayez plus tard.</InlineNotice> : null}
        {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}
        {jobId && job.data ? <GenerationProgress status={job.data.status} progressPercent={job.data.progressPercent} progressLabel={job.data.progressLabel} createdAt={job.data.createdAt} failureMessage={job.data.failureMessage} /> : null}
        {jobId && job.data?.longVideo && ["queued", "processing", "retry_wait"].includes(job.data.status)
          ? <Text translate={false} style={ui.body}>{job.data.longVideo.segmentsDone >= job.data.longVideo.segmentCount
            ? t("Assemblage des {0} parties en une seule vidéo.", number(job.data.longVideo.segmentCount))
            : t("Partie {0} sur {1} en cours.", number(job.data.longVideo.segmentsDone + 1), number(job.data.longVideo.segmentCount))}</Text>
          : null}
        {projectId && resultKind && job.data?.status === "completed" ? <GeneratedMediaActions projectId={projectId} kind={resultKind} /> : null}
        {job.error ? <InlineNotice tone="warning">Le résultat n’a pas pu être actualisé. Consultez vos projets.</InlineNotice> : null}
      </GlassCard>
      {musicSection ? (<GlassCard>
        <Text style={ui.cardTitle}>Mes projets</Text>
        <Text style={ui.body}>Retrouvez ici vos images, vidéos et musiques. Cette liste reste privée.</Text>
        <PrimaryButton title={t("Voir mes créations")} icon="albums-outline" secondary onPress={() => router.push("/(tabs)/projects" as never)} />
      </GlassCard>) : (<GlassCard>
        <Text style={ui.cardTitle}>Assembler une vidéo et une musique</Text>
        <Text style={ui.body}>Pour assembler, il faut une vidéo terminée et une musique terminée enregistrées dans votre compte.</Text>
        {serverAuthenticated ? <Text style={ui.body}>{t("Prêts à assembler : {0} vidéo(s), {1} musique(s).", number(completedVideos.length), number(completedMusic.length))}</Text> : null}
        {serverAuthenticated && completedVideos.length > 0 ? <ComposeChoice
          label={t("Choisissez la vidéo")}
          items={completedVideos.slice(0, 8)}
          selectedId={composeVideoProject?.id ?? null}
          fallbackTitle={t("Vidéo sans titre")}
          disabled={composeVideo.isPending || activeJob}
          onSelect={setSelectedComposeVideoId}
        /> : null}
        {serverAuthenticated && completedMusic.length > 0 ? <ComposeChoice
          label={t("Choisissez la musique")}
          items={completedMusic.slice(0, 8)}
          selectedId={composeMusicProject?.id ?? null}
          fallbackTitle={t("Musique sans titre")}
          disabled={composeVideo.isPending || activeJob}
          onSelect={setSelectedComposeMusicId}
        /> : null}
        <Text style={ui.body}>La musique est mélangée au son d’origine de la vidéo.</Text>
        <PrimaryButton title={composeVideo.isPending ? "Préparation…" : "Assembler mes créations"} icon="film-outline" secondary onPress={() => void compose()} disabled={!composeVideoProject || !composeMusicProject || composeVideo.isPending || pending || activeJob || availability.data?.mediaWorker !== true} />
      </GlassCard>)}
      <MonetizationSlot />
</Screen>
  );
}
