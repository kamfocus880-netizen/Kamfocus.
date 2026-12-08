import { useThemeContext } from "@/lib/theme-provider";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import type * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { GenerationProgress } from "@/components/generation-progress";
import { GeneratedMediaActions } from "@/components/generated-media-actions";
import { VideoImageProjectOption, VideoInspiration, VideoReferenceChoice } from "@/components/video-inspiration";
import { VideoSourcePicker } from "@/components/video-source-picker";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { prepareVideoReferenceUpload, VideoReferenceUploadError } from "@/lib/video-reference-upload";
import { prepareVideoSourceUpload } from "@/lib/video-source-upload";
import { trpc } from "@/lib/trpc";
import { MUSIC_PRICE_CREDITS, VIDEO_CREDITS_PER_SECOND, affordableVideoDurations, videoCreditsForDuration } from "@/shared/pricing";
import { VIDEO_DIALOGUE_NOTICE } from "@/shared/video-dialogue";
import { minimumVideoDurationForSource, VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE, VIDEO_SOURCE_NOTICE } from "@/shared/video-source";
import { VIDEO_MAX_REFERENCES, VIDEO_REFERENCE_NOTICE, type VideoReferenceInput, type VideoSuggestedId } from "@/shared/video-inspiration";
import { DEFAULT_VIDEO_DURATION_SECONDS, MAX_SINGLE_CLIP_SECONDS, VIDEO_REQUEST_DURATION_OPTIONS, isLongVideoDuration, type VideoRequestDurationSeconds } from "@/shared/video-duration";
import { planVideoSegments } from "@/shared/video-segments";

type Mode = "video" | "music";
const videoDurationLabels: Record<VideoRequestDurationSeconds, string> = {
  8: "8 secondes",
  10: "10 secondes",
  12: "12 secondes",
  15: "15 secondes",
  30: "30 secondes",
  45: "45 secondes",
  60: "1 minute",
  90: "1 min 30",
  120: "2 minutes",
};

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

export default function VideosScreen() {
  useThemeContext();
  const { t, number, error: localizeError } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const [videoPrompt, setVideoPrompt] = useState("");
  const [musicPrompt, setMusicPrompt] = useState("");
  const [mode, setMode] = useState<Mode>("video");
  const [videoDuration, setVideoDuration] = useState<VideoRequestDurationSeconds>(DEFAULT_VIDEO_DURATION_SECONDS);
  const [selectedReferences, setSelectedReferences] = useState<VideoReferenceChoice[]>([]);
  const selectedReferencesRef = useRef<VideoReferenceChoice[]>([]);
  const [sourceVideo, setSourceVideo] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [sourceConsent, setSourceConsent] = useState(false);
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
  // An edit must last at least as long as the clip it edits (checked again by the server).
  const sourceMinimumDuration = sourceVideo?.duration != null && Number.isFinite(sourceVideo.duration)
    ? minimumVideoDurationForSource(sourceVideo.duration / 1_000)
    : null;
  const durationRaisedForClip = sourceMinimumDuration !== null && videoDuration < sourceMinimumDuration;
  // A source clip is edited in one Gemini call: long durations are not available with it.
  const durationLoweredForClip = Boolean(sourceVideo) && isLongVideoDuration(videoDuration);
  const balance = wallet.data?.balanceCredits;
  // No minimum balance: a duration is available as soon as the balance covers its own price.
  const affordableDurations = balance === undefined ? null : affordableVideoDurations(balance);
  const longestAffordableDuration = affordableDurations?.at(-1) ?? null;
  const requestedVideoDuration: VideoRequestDurationSeconds = durationRaisedForClip && sourceMinimumDuration !== null
    ? sourceMinimumDuration : durationLoweredForClip ? MAX_SINGLE_CLIP_SECONDS : videoDuration;
  // The selection follows the balance: it never stays on a duration the balance cannot pay.
  const effectiveVideoDuration: VideoRequestDurationSeconds = affordableDurations && longestAffordableDuration !== null
    && !affordableDurations.includes(requestedVideoDuration) && longestAffordableDuration >= (sourceMinimumDuration ?? 0)
    ? longestAffordableDuration : requestedVideoDuration;
  const longVideoParts = isLongVideoDuration(effectiveVideoDuration) ? planVideoSegments(effectiveVideoDuration).length : 0;
  const videoCost = videoCreditsForDuration(effectiveVideoDuration);
  const musicCost = availability.data?.musicPriceCredits ?? MUSIC_PRICE_CREDITS;
  const currentCost = mode === "video" ? videoCost : musicCost;
  const currentPrompt = mode === "video" ? videoPrompt : musicPrompt;
  const setCurrentPrompt = mode === "video" ? setVideoPrompt : setMusicPrompt;
  const insufficientBalance = balance !== undefined && balance < currentCost;
  const activeJob = Boolean(jobId && (!job.data || ["queued", "processing", "retry_wait"].includes(job.data.status)));
  const pending = preparing || createVideo.isPending || createMusic.isPending;
  const unavailable = mode === "video" ? availability.data?.video === false : availability.data?.music === false;

  useEffect(() => {
    selectedReferencesRef.current = selectedReferences;
  }, [selectedReferences]);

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
      router.push("/login" as never);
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
        const result = await createVideo.mutateAsync({
          prompt: videoPrompt,
          durationSeconds: effectiveVideoDuration,
          ...(references.length ? { references } : {}),
          ...(preparedSource ? { sourceVideo: preparedSource, sourceConsent: true } : {}),
        });
        setJobId(result.jobId);
        setProjectId(result.projectId);
        setResultKind("video");
        setNotice(t("Votre demande est lancée. La création peut prendre quelques minutes."));
      } else {
        const result = await createMusic.mutateAsync({ prompt: musicPrompt });
        setJobId(result.jobId);
        setProjectId(result.projectId);
        setResultKind("music");
        setNotice(t("Votre demande est lancée. La création peut prendre quelques minutes."));
      }
    } catch (caught) {
      setNotice(caught instanceof VideoReferenceUploadError || (caught instanceof Error && caught.message === VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE)
        ? localizeError(caught.message)
        : t("La création n’a pas pu commencer. Vérifiez votre solde ou réessayez plus tard."));
    } finally {
      submitLock.current = false;
      setPreparing(false);
    }
  };

  const compose = async () => {
    if (!serverAuthenticated) {
      router.push("/login" as never);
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
    : t("Créer la musique · {0} crédits", number(currentCost));
  const displayedBalance = balance === undefined ? t("…") : number(balance);

  return (
    <Screen>
      <ScreenHeader eyebrow={t("VIDÉO ET MUSIQUE")} title={t("Vidéos")} subtitle={t("Créez une vidéo ou une musique et suivez son avancement ici.")} />
      {serverAuthLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {!serverAuthenticated && !serverAuthLoading ? <GlassCard>
        <InlineNotice tone="warning">Un compte connecté est nécessaire pour créer des vidéos ou de la musique, assembler et retrouver vos projets.</InlineNotice>
        <PrimaryButton title="Se connecter" icon="log-in-outline" onPress={() => router.push("/login" as never)} />
      </GlassCard> : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <PrimaryButton title="Vidéo" icon="videocam-outline" secondary={mode !== "video"} disabled={pending || composeVideo.isPending} onPress={() => setMode("video")} style={{ flex: 1 }} />
        <PrimaryButton title="Musique" icon="musical-notes-outline" secondary={mode !== "music"} disabled={pending || composeVideo.isPending} onPress={() => setMode("music")} style={{ flex: 1 }} />
      </View>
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
      /> : null}
      {mode === "video" ? <VideoSourcePicker
        disabled={pending || composeVideo.isPending}
        asset={sourceVideo}
        onChange={(asset) => { if (submitLock.current) return; setSourceVideo(asset); setSourceConsent(false); setNotice(null); }}
        onError={setNotice}
      /> : null}
      <GlassCard>
        <View style={ui.spread}>
          <Text style={ui.cardTitle}>{mode === "video" ? sourceVideo ? "Intégrer le personnage" : "Créer une vidéo" : "Créer une musique"}</Text>
          <Pill tone={serverAuthenticated ? "success" : "warning"}>{serverAuthenticated ? "COMPTE CONNECTÉ" : "CONNEXION REQUISE"}</Pill>
        </View>
        <Field label={mode === "video" ? sourceVideo ? "Action du personnage" : "Description de la scène" : "Ambiance musicale"} value={currentPrompt} onChangeText={setCurrentPrompt} placeholder={mode === "video" ? sourceVideo ? "Le personnage de la première photo entre à droite et salue…" : "Décrivez la scène. Paroles exactes entre guillemets…" : "Décrivez le genre et l’atmosphère…"} multiline maxLength={3_000} />
        {mode === "video" ? <View style={{ gap: 8 }}>
          <Text style={[ui.body, { fontWeight: "700" }]}>{t("Durée de la vidéo")}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {VIDEO_REQUEST_DURATION_OPTIONS.map((duration) => {
              const selected = effectiveVideoDuration === duration;
              const unaffordable = affordableDurations !== null && !affordableDurations.includes(duration);
              const tooShort = (sourceMinimumDuration !== null && duration < sourceMinimumDuration)
                || (Boolean(sourceVideo) && isLongVideoDuration(duration)) || unaffordable;
              return <Pressable
                key={duration}
                accessibilityRole="radio"
                accessibilityLabel={t("Durée de la vidéo : {0} secondes", number(duration))}
                accessibilityState={{ selected, disabled: pending || tooShort }}
                disabled={pending || tooShort}
                onPress={() => setVideoDuration(duration)}
                style={({ pressed }) => [{
                  minWidth: 82,
                  minHeight: 44,
                  paddingHorizontal: 14,
                  borderRadius: 14,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: selected ? 2 : 1,
                  borderColor: selected ? KAM.violet : KAM.border,
                  backgroundColor: selected ? KAM.selection : KAM.surface,
                  opacity: pending || tooShort ? 0.55 : pressed ? 0.78 : 1,
                }]}
              >
                <Text translate={false} style={{ color: selected ? KAM.violetDark : KAM.text, fontWeight: selected ? "800" : "600" }}>{t(videoDurationLabels[duration])}</Text>
                <Text translate={false} style={{ color: KAM.muted, fontSize: 11 }}>{t("{0} crédits", number(videoCreditsForDuration(duration)))}</Text>
              </Pressable>;
            })}
          </View>
          {affordableDurations !== null && affordableDurations.length < VIDEO_REQUEST_DURATION_OPTIONS.length ? <InlineNotice tone="warning">{longestAffordableDuration === null
            ? t("Votre solde ne couvre aucune durée : une vidéo coûte {0} crédits par seconde (au moins {1} crédits). Achetez des crédits : 1 FCFA = 1 crédit.", number(VIDEO_CREDITS_PER_SECOND), number(videoCreditsForDuration(VIDEO_REQUEST_DURATION_OPTIONS[0])))
            : t("Votre solde de {0} crédits couvre jusqu’à {1} secondes. Les durées plus longues sont grisées : achetez des crédits (1 FCFA = 1 crédit).", number(balance ?? 0), number(longestAffordableDuration))}</InlineNotice> : null}
          {longVideoParts > 0 ? <InlineNotice>{t("Vidéo longue : {0} parties de 15 secondes maximum, créées l’une après l’autre puis assemblées. Comptez environ {1} minutes.", number(longVideoParts), number(longVideoParts * 2))}</InlineNotice> : null}
          {durationLoweredForClip ? <InlineNotice>{t("Avec un clip source, la durée est limitée à 15 secondes.")}</InlineNotice> : null}
          {durationRaisedForClip && sourceMinimumDuration !== null ? <InlineNotice>{t("La durée a été ajustée à {0} secondes pour couvrir votre clip.", number(sourceMinimumDuration))}</InlineNotice> : null}
        </View> : null}
        {mode === "video" && sourceVideo ? <>
          <InlineNotice>{VIDEO_SOURCE_NOTICE}</InlineNotice>
          {!selectedReferences.length ? <InlineNotice tone="warning">Ajoutez une photo du personnage. La première photo guide le personnage principal.</InlineNotice> : null}
          <Pressable accessibilityRole="checkbox" accessibilityLabel="J’ai l’autorisation d’utiliser ces contenus et l’accord des personnes représentées." accessibilityState={{ checked: sourceConsent, disabled: pending }} disabled={pending} onPress={() => setSourceConsent((value) => !value)} style={{ paddingVertical: 8 }}>
            <Text style={ui.body}>{sourceConsent ? "☑" : "☐"} J’ai l’autorisation d’utiliser ces contenus et l’accord des personnes représentées.</Text>
          </Pressable>
        </> : null}
        {mode === "video" && !sourceVideo && selectedReferences.length > 0 ? <InlineNotice>{VIDEO_REFERENCE_NOTICE}</InlineNotice> : null}
        {mode === "video" ? <InlineNotice>{VIDEO_DIALOGUE_NOTICE}</InlineNotice> : null}
        <Text style={ui.body}>{t("{0} : {1} crédits par création.", t(mode === "video" ? "Vidéo" : "Musique"), number(currentCost))}</Text>
        {serverAuthenticated ? <Text style={ui.body}>{t("Solde : {0} crédits. Les crédits sont réservés quand la création commence.", displayedBalance)}</Text> : null}
        {insufficientBalance && serverAuthenticated ? <InlineNotice tone="warning">Votre solde ne suffit pas. Achetez des crédits avant de créer ce média.</InlineNotice> : null}
        {serverAuthenticated ? <PrimaryButton title="Acheter des crédits" icon="wallet-outline" secondary onPress={() => router.push("/credits" as never)} /> : null}
        <PrimaryButton title={preparing ? "Préparation…" : costLabel} icon={mode === "video" ? "play-outline" : "musical-note-outline"} onPress={() => void submit()} disabled={!serverAuthenticated || currentPrompt.trim().length < 3 || pending || composeVideo.isPending || activeJob || Boolean(unavailable) || availability.data?.mediaWorker !== true || balance === undefined || insufficientBalance || Boolean(mode === "video" && sourceVideo && (!selectedReferences.length || !sourceConsent))} />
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
      <GlassCard>
        <Text style={ui.cardTitle}>Vos créations</Text>
        <Text style={ui.body}>Vos demandes et leurs résultats sont conservés dans votre compte. L’avancement reste visible pendant la création.</Text>
      </GlassCard>
      <GlassCard>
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
        <PrimaryButton title={composeVideo.isPending ? "Préparation…" : "Assembler mes créations"} icon="film-outline" secondary onPress={() => void compose()} disabled={!serverAuthenticated || !composeVideoProject || !composeMusicProject || composeVideo.isPending || pending || activeJob || availability.data?.mediaWorker !== true} />
      </GlassCard>
    </Screen>
  );
}
