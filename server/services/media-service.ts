import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { generationJobs, projects } from "../../drizzle/schema";
import { createProjectAndJob, getDb, getProjectForUser, refundCreditsForJob } from "../db";
import { ENV } from "../_core/env";
import { notifyOwner } from "../_core/notification";
import { mixUserVoiceOverReferenceMelody, type MusicVoiceGender, type MusicVoiceLanguage } from "./mureka-music";
import { generateStudioMusic, studioMusicProviderHint } from "./hybrid-music";
import { notifyGenerationFinished } from "./notifications";
import { StorageUnavailableError, storageGetSignedUrl, storagePut } from "../storage";
import { assembleVideoWithMusic } from "./ffmpeg-assembly";
import { createFingerprint, embedFingerprint } from "./fingerprint";
import { clampInFlightProgress, estimateGenerationProgress } from "./generation-progress";
import { loadVideoReferences } from "./video-references";
import type { StoredVideoReference } from "../../shared/video-inspiration";
import { loadVideoSource } from "./video-source";
import type { StoredVideoSource } from "../../shared/video-source";
import { loadVideoMusic } from "./video-music";
import type { StoredVideoMusic } from "../../shared/video-music";
import { loadMusicReferences } from "./music-references";
import type { StoredMusicReference } from "../../shared/music-references";
import { DEFAULT_VIDEO_DURATION_SECONDS, isLongVideoDuration, MAX_SINGLE_CLIP_SECONDS, type VideoRequestDurationSeconds, type VideoResolution } from "../../shared/video-duration";
import { processLongVideoJob } from "./long-video";
import { preparePhotoEditInput, preparePhotoEditOriginal, loadPhotoEditImages } from "./photo-edit";
import type { PhotoEditMode, StoredPhotoEditReference } from "../../shared/photo-edit";
import { photoEditPrompt } from "../../shared/photo-edit";
import {
  huggingFaceImageModel,
  LYRIA_MODEL,
  GEMINI_OMNI_FLASH_MODEL,
  ProviderError,
  consumeMediaResponse,
  generateImageWithFallback,
  editImageWithFallback,
  generateLyriaMusic,
  pollGeminiOmniFlashVideo,
  startGeminiOmniFlashVideo,
  type GeminiRetryKind,
} from "./media-providers";
import {
  MAX_GEMINI_OMNI_WAIT_MS,
  MAX_VIDEO_ATTEMPTS,
  REFUND_PENDING_PREFIX,
  REFUND_RETRY_DELAY_MS,
  geminiRetryDelayMs,
  geminiWaitStartedAt,
  refundPendingMessage,
} from "./video-job-policy";
import { logResolutionFallback, preferredVideoResolution, resolutionRetryTarget } from "./video-resolution";
import { rewriteVideoPromptForSafety, VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE } from "./video-prompt-safety";
import { appendContinuityReminder } from "../../shared/video-character-bible";
import { remindVideoContinuity } from "./video-continuity-reminder";
import { parseMultiSceneScript } from "../../shared/video-segments";

const MAX_ATTEMPTS = MAX_VIDEO_ATTEMPTS;
const VIDEO_POLL_MS = 10_000;
const LOCK_MS = 10 * 60_000;
const VIDEO_START_PENDING = "__gemini_video_start_pending__";
const PHOTO_EDIT_START_PENDING = "__freeai_photo_edit_start_pending__";
let workerTimer: ReturnType<typeof setInterval> | null = null;
let workerBusy = false;

async function updateGenerationProgress(jobId: string, percent: number, label: string) {
  const db = await getDb();
  if (!db) return;
  const safePercent = clampInFlightProgress(percent);
  await db.update(generationJobs).set({
    progressPercent: sql`GREATEST(${generationJobs.progressPercent}, ${safePercent})`,
    progressLabel: label.slice(0, 120),
    updatedAt: new Date(),
  }).where(and(
    eq(generationJobs.id, jobId),
    inArray(generationJobs.status, ["processing", "retry_wait"]),
  ));
}

async function runEstimatedStage<T>(
  jobId: string,
  stage: { startPercent: number; maxPercent: number; estimatedDurationMs: number; label: string },
  action: (report: (percent: number, label: string) => Promise<void>) => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  let current = stage.startPercent;
  let writes = Promise.resolve();
  const report = async (percent: number, label: string) => {
    const safePercent = Math.max(current, Math.min(stage.maxPercent, clampInFlightProgress(percent)));
    if (safePercent === current && label === stage.label) return;
    current = safePercent;
    await updateGenerationProgress(jobId, current, label);
  };
  await report(current, stage.label);
  const timer = setInterval(() => {
    const estimate = estimateGenerationProgress(Date.now() - startedAt, stage);
    if (estimate > current) {
      current = estimate;
      writes = writes.then(() => updateGenerationProgress(jobId, current, stage.label));
    }
  }, 5_000);
  try {
    return await action(report);
  } finally {
    clearInterval(timer);
    await writes;
  }
}

export type MediaKind = "image" | "video" | "music";
export type MediaRequest = {
  prompt: string;
  aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3" | "3:4";
  reservedCredits?: number;
  durationSeconds?: VideoRequestDurationSeconds;
  /** Set once Gemini accepted the request: when it started and the Files URI if one came back. */
  providerStartedAt?: string;
  providerVideoUri?: string;
  composition?: { videoProjectId: string; musicProjectId: string };
  videoReferences?: StoredVideoReference[];
  sourceVideo?: StoredVideoSource;
  backgroundMusic?: StoredVideoMusic;
  musicReferences?: StoredMusicReference[];
  musicLyrics?: string;
  musicInstrumental?: boolean;
  musicVoiceLanguage?: MusicVoiceLanguage;
  musicVoiceGender?: MusicVoiceGender;
  musicReferenceAudio?: StoredVideoMusic;
  /** « Ma voix + mélodie » : voix réelle de l’utilisateur (micro ou import) mixée sur la mélodie de référence. */
  musicUserVoice?: StoredVideoMusic;
  photoEdit?: { mode: PhotoEditMode; prompt: string; references: StoredPhotoEditReference[]; consent?: boolean; consentedAt?: string };
  /** Resolution actually requested for this attempt (defaults to preferredVideoResolution()). */
  videoResolution?: VideoResolution;
  /** Set once the single retry after a 360p resolution rejection has been used (360p again by default, 720p if allowed). */
  resolutionFallbackUsed?: boolean;
  /** Set once the server automatically rewrote a blocked prompt so we retry at most once. */
  safetyPromptRewritten?: boolean;
  /** Original user prompt kept for diagnostics when safetyPromptRewritten is true. */
  originalPrompt?: string;
};

export function mediaProviderFor(kind: MediaKind) {
  if (kind === "image") return { provider: "huggingface", model: huggingFaceImageModel() };
  if (kind === "video") return { provider: "google-gemini", model: GEMINI_OMNI_FLASH_MODEL };
  if (ENV.murekaApiKey || ENV.geminiApiKey) return studioMusicProviderHint();
  return { provider: "google-gemini", model: LYRIA_MODEL };
}

export async function createVideoComposition(userId: number, videoProjectId: string, musicProjectId: string) {
  const [video, music] = await Promise.all([
    getProjectForUser(userId, videoProjectId),
    getProjectForUser(userId, musicProjectId),
  ]);
  if (!video || video.kind !== "video" || video.status !== "completed" || !video.mediaKey) {
    throw new Error("Choisissez une vidéo terminée qui appartient à votre compte.");
  }
  if (!music || music.kind !== "music" || music.status !== "completed" || !music.mediaKey) {
    throw new Error("Choisissez une piste musicale terminée qui appartient à votre compte.");
  }

  const projectId = randomUUID();
  const jobId = randomUUID();
  const fingerprint = createFingerprint();
  const prompt = `Assemblage audio — ${video.title || video.id} + ${music.title || music.id}`.slice(0, 3_000);
  await createProjectAndJob({
    projectId,
    jobId,
    userId,
    kind: "video",
    prompt,
    provider: "kam-focus-ffmpeg",
    model: "ffmpeg-audio-mix-v2",
    fingerprint,
    requestPayload: JSON.stringify({
      prompt,
      reservedCredits: 0,
      composition: { videoProjectId: video.id, musicProjectId: music.id },
    }),
  });
  return { jobId, projectId, status: "queued" as const };
}

export function startMediaWorker() {
  if (workerTimer) return;
  workerTimer = setInterval(() => void processNextJob(), 2_500);
  void processNextJob();
}

async function processNextJob() {
  if (workerBusy) return;
  workerBusy = true;
  try {
    const db = await getDb();
    if (!db) return;
    const now = new Date();
    const due = or(
      and(inArray(generationJobs.status, ["queued", "retry_wait"]), lte(generationJobs.nextAttemptAt, now)),
      and(eq(generationJobs.status, "processing"), or(isNull(generationJobs.lockedUntil), lte(generationJobs.lockedUntil, now))),
    );
    const claimed = await db.transaction(async (tx) => {
      const [candidate] = await tx.select().from(generationJobs).where(due).orderBy(asc(generationJobs.createdAt)).limit(1).for("update");
      if (!candidate) return null;
      const lease = new Date(Date.now() + LOCK_MS);
      await tx.update(generationJobs).set({
        status: "processing",
        lockedUntil: lease,
        progressPercent: sql`GREATEST(${generationJobs.progressPercent}, 5)`,
        progressLabel: "Votre création commence.",
      }).where(eq(generationJobs.id, candidate.id));
      await tx.update(projects).set({ status: "processing" }).where(eq(projects.id, candidate.projectId));
      return { ...candidate, status: "processing" as const, lockedUntil: lease };
    });
    if (claimed) await processClaimedJob(claimed);
  } catch (error) {
    console.warn("[MediaService] Queue tick failed; it will retry on the next interval.", error instanceof Error ? `${error.name}: ${error.message.slice(0, 300)}` : "unknown error");
  } finally {
    workerBusy = false;
  }
}

export async function processClaimedJob(job: typeof generationJobs.$inferSelect) {
  const db = await getDb();
  if (!db) return;
  const [project] = await db.select().from(projects).where(eq(projects.id, job.projectId)).limit(1);
  if (!project) {
    await db.update(generationJobs).set({ status: "failed", lastError: "Projet associé introuvable.", progressLabel: "La création n’a pas abouti.", lockedUntil: null }).where(eq(generationJobs.id, job.id));
    return;
  }
  let request: MediaRequest;
  try {
    request = JSON.parse(job.requestPayload) as MediaRequest;
  } catch {
    await failJob(job, project, "Paramètres du travail illisibles.");
    return;
  }

  // A previous failure refunded nothing yet (database hiccup): finish it before any provider call.
  const pendingFailure = refundPendingMessage(job.lastError);
  if (pendingFailure !== null) {
    await failJob(job, project, pendingFailure, request.reservedCredits ?? 0);
    return;
  }

  try {
    if (request.composition) {
      if (project.kind !== "video") throw new Error("Le type du projet ne permet pas un assemblage vidéo.");
      const [sourceVideo, sourceMusic] = await Promise.all([
        getProjectForUser(job.userId, request.composition.videoProjectId),
        getProjectForUser(job.userId, request.composition.musicProjectId),
      ]);
      if (!sourceVideo || sourceVideo.kind !== "video" || sourceVideo.status !== "completed" || !sourceVideo.mediaKey) {
        throw new Error("La vidéo source n’est plus disponible pour l’assemblage.");
      }
      if (!sourceMusic || sourceMusic.kind !== "music" || sourceMusic.status !== "completed" || !sourceMusic.mediaKey) {
        throw new Error("La piste musicale source n’est plus disponible pour l’assemblage.");
      }
      const assembled = await runEstimatedStage(job.id, {
        startPercent: 15,
        maxPercent: 82,
        estimatedDurationMs: 180_000,
        label: "Votre assemblage se prépare.",
      }, async () => {
        const [video, music] = await Promise.all([
          downloadStoredMedia(sourceVideo.mediaKey!, 150 * 1024 * 1024),
          downloadStoredMedia(sourceMusic.mediaKey!, 15 * 1024 * 1024),
        ]);
        return assembleVideoWithMusic(video, music);
      });
      await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, assembled, "video/mp4", {
        assembledWith: "ffmpeg",
        sourceVideoProjectId: sourceVideo.id,
        sourceMusicProjectId: sourceMusic.id,
      });
      return;
    }

    if (project.kind === "image") {
      if (request.photoEdit) {
        if (job.providerJobId === PHOTO_EDIT_START_PENDING) {
          await failJob(job, project, "L’état de la retouche est incertain. La demande n’a pas été relancée afin d’éviter une double utilisation du service.", 0);
          return;
        }
        if (request.photoEdit.consent !== true || !request.photoEdit.consentedAt) {
          await failJob(job, project, "L’accord pour retoucher les photos n’a pas été conservé.", 0);
          return;
        }
        const references = await loadPhotoEditImages(job.userId, job.id, request.photoEdit.references);
        const image = await preparePhotoEditInput(request.photoEdit.mode, references);
        // Merge: every face also goes to Gemini as its own image (the board panels are small).
        const originals = request.photoEdit.mode === "merge" ? await Promise.all(references.map((item) => preparePhotoEditOriginal(item))) : undefined;
        // Persist a no-retry marker before calling the credit-billed edit service.
        await db.update(generationJobs).set({ providerJobId: PHOTO_EDIT_START_PENDING }).where(eq(generationJobs.id, job.id));
        try {
          const result = await runEstimatedStage(job.id, {
            startPercent: 12,
            maxPercent: 76,
            estimatedDurationMs: 240_000,
            label: request.photoEdit.mode === "enhance" ? "Votre photo est améliorée." : "Vos photos sont fusionnées.",
          }, (report) => editImageWithFallback(
            request.photoEdit!.mode,
            image,
            photoEditPrompt(request.photoEdit!.mode, request.photoEdit!.prompt, references.length),
            report,
            originals,
          ));
          await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, result.data, result.contentType, result.usage);
        } catch {
          await failJob(job, project, "La retouche n’a pas abouti ou son état est incertain. Elle n’a pas été relancée automatiquement.", 0);
        }
        return;
      }
      const result = await runEstimatedStage(job.id, {
        startPercent: 12,
        maxPercent: 76,
        estimatedDurationMs: 180_000,
        label: "Votre image prend forme.",
      }, (report) => generateImageWithFallback(request.prompt, request.aspectRatio ?? "1:1", report));
      await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, result.data, result.contentType, result.usage);
      return;
    }

    if (project.kind === "video" && isLongVideoDuration(request.durationSeconds ?? 0)) {
      await processLongVideoJob(job, project, request, { failJob, saveCompletedMedia, downloadStoredMedia });
      return;
    }

    if (project.kind === "video") {
      if (!job.providerJobId) {
        // Prepare only authorized media before marking a potentially paid start.
        const references = await loadVideoReferences(job.userId, job.id, request.videoReferences);
        const sourceVideo = request.sourceVideo ? await loadVideoSource(job.userId, job.id, request.sourceVideo) : undefined;
        if (sourceVideo && !references.length) throw new Error("La photo du personnage n’est plus disponible.");
        // Persist first: if this process disappears after Google accepts the paid
        // request but before returning its ID, a later worker must not submit again.
        await db.update(generationJobs).set({ providerJobId: VIDEO_START_PENDING }).where(eq(generationJobs.id, job.id));
        try {
          const started = await runEstimatedStage(job.id, {
            startPercent: 10,
            maxPercent: 18,
            estimatedDurationMs: 30_000,
            label: "Votre vidéo commence.",
          }, async () => {
            const resolution = request.videoResolution ?? preferredVideoResolution();
            const durationSeconds = request.durationSeconds ?? DEFAULT_VIDEO_DURATION_SECONDS;
            const needsContinuityReminder = !sourceVideo && (
              durationSeconds >= MAX_SINGLE_CLIP_SECONDS || Boolean(parseMultiSceneScript(request.prompt))
            );
            const remindedPrompt = needsContinuityReminder
              ? appendContinuityReminder(request.prompt, (await remindVideoContinuity({
                fullPrompt: request.prompt,
                segmentPrompt: request.prompt,
                index: 0,
                count: 1,
              })).reminder)
              : request.prompt;
            try {
              return await startGeminiOmniFlashVideo(remindedPrompt, resolution, references, sourceVideo, durationSeconds);
            } catch (error) {
              const retryResolution = error instanceof ProviderError
                ? resolutionRetryTarget(resolution, request.resolutionFallbackUsed === true, error)
                : null;
              if (retryResolution) {
                logResolutionFallback("Video", `job ${job.id} HTTP ${(error as ProviderError).status}`, retryResolution);
                request.videoResolution = retryResolution;
                request.resolutionFallbackUsed = true;
                return await startGeminiOmniFlashVideo(remindedPrompt, retryResolution, references, sourceVideo, durationSeconds);
              }
              throw error;
            }
          });
          const startedPayload: MediaRequest = { ...request, providerStartedAt: new Date().toISOString(), videoResolution: request.videoResolution ?? preferredVideoResolution(), ...(started.videoUri ? { providerVideoUri: started.videoUri } : {}) };
          await db.update(generationJobs).set({ providerJobId: started.interactionId, requestPayload: JSON.stringify(startedPayload), status: "retry_wait", progressPercent: 20, progressLabel: "Votre vidéo se prépare.", nextAttemptAt: new Date(Date.now() + VIDEO_POLL_MS), lockedUntil: null, lastError: null }).where(eq(generationJobs.id, job.id));
        } catch (error) {
          // 429 is a rejection before any work started, so a new start cannot bill twice.
          if (error instanceof ProviderError && (error.status === 429 || error.quota) && job.attempts < MAX_ATTEMPTS) {
            await scheduleVideoRestart(job, request, "quota", error.message, error.retryAfterMs);
            return;
          }
          const message = error instanceof ProviderError && error.status >= 400 && error.status < 500
            ? `Google a refusé le démarrage de la génération vidéo. ${error.message}`
            : "L’état du démarrage de la vidéo est incertain. Aucune nouvelle génération automatique n’a été lancée afin d’éviter une double facturation.";
          await failJob(job, project, message, request.reservedCredits ?? 0);
        }
        return;
      }
      if (job.providerJobId === VIDEO_START_PENDING) {
        await failJob(
          job,
          project,
          "Le démarrage vidéo a été interrompu avant l’enregistrement de son identifiant Google. Le résultat ne peut pas être vérifié et aucune nouvelle génération ne sera lancée afin d’éviter une double facturation.",
          request.reservedCredits ?? 0,
        );
        return;
      }
      const result = await pollGeminiOmniFlashVideo(job.providerJobId, { creationUri: request.providerVideoUri });
      const waitStartedAt = geminiWaitStartedAt(job.createdAt, request.providerStartedAt);
      if (!result.done) {
        if (Date.now() - waitStartedAt >= MAX_GEMINI_OMNI_WAIT_MS) {
          await failJob(job, project, "Le rendu vidéo n’a pas abouti dans le délai autorisé.", request.reservedCredits ?? 0);
          return;
        }
        const estimate = estimateGenerationProgress(Date.now() - waitStartedAt, {
          startPercent: 20,
          maxPercent: 86,
          estimatedDurationMs: MAX_GEMINI_OMNI_WAIT_MS,
        });
        await db.update(generationJobs).set({ status: "retry_wait", progressPercent: Math.max(job.progressPercent, estimate), progressLabel: "Votre vidéo se prépare. Le temps peut varier.", nextAttemptAt: new Date(Date.now() + VIDEO_POLL_MS), lockedUntil: null }).where(eq(generationJobs.id, job.id));
        return;
      }
      if ("error" in result) {
        const currentResolution = request.videoResolution ?? preferredVideoResolution();
        const retryResolution = resolutionRetryTarget(currentResolution, request.resolutionFallbackUsed === true, { resolutionRejected: result.resolutionRejected, message: result.error });
        if (retryResolution) {
          logResolutionFallback("Video", `job ${job.id} interaction ${job.providerJobId}`, retryResolution);
          const { providerStartedAt: _startedAt, providerVideoUri: _videoUri, ...cleanRequest } = request;
          await db.update(generationJobs).set({
            providerJobId: null,
            requestPayload: JSON.stringify({ ...cleanRequest, videoResolution: retryResolution, resolutionFallbackUsed: true }),
            status: "retry_wait",
            progressLabel: `Nouvelle tentative en ${retryResolution}.`,
            nextAttemptAt: new Date(),
            lockedUntil: null,
            lastError: `360p rejeté ; nouvelle tentative en ${retryResolution}.`,
          }).where(eq(generationJobs.id, job.id));
          return;
        }
        if (result.contentBlocked && !request.safetyPromptRewritten) {
          const rewritten = await rewriteVideoPromptForSafety(request.prompt);
          console.warn(`[MediaService] job ${job.id} content_blocked on interaction ${job.providerJobId}; retrying once with adapted safe prompt (usedModel=${rewritten.usedModel}).`);
          const { providerStartedAt: _s, providerVideoUri: _u, ...cleanRequest } = request;
          await db.update(generationJobs).set({
            providerJobId: null,
            requestPayload: JSON.stringify({
              ...cleanRequest,
              prompt: rewritten.prompt,
              originalPrompt: request.originalPrompt ?? request.prompt,
              safetyPromptRewritten: true,
            }),
            status: "retry_wait",
            progressPercent: 15,
            progressLabel: "Adaptation automatique de la scène et nouvelle tentative.",
            nextAttemptAt: new Date(),
            lockedUntil: null,
            lastError: "Contenu bloqué par Google ; nouvelle tentative automatique avec description adaptée.",
          }).where(eq(generationJobs.id, job.id));
          return;
        }
        if (result.contentBlocked && request.safetyPromptRewritten) {
          await failJob(job, project, VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE, request.reservedCredits ?? 0);
          return;
        }
        // Google reported the interaction as failed (not billed): start a new one for
        // transient or quota errors, with bounded backoff, then refund once attempts run out.
        if (result.retry && job.attempts < MAX_ATTEMPTS) {
          await scheduleVideoRestart(job, request, result.retry, result.error, null);
          return;
        }
        await failJob(job, project, result.error, request.reservedCredits ?? 0);
        return;
      }
      let finalVideoBytes = result.video.data;
      let finalVideoType = result.video.contentType;
      let videoUsage: unknown = null;
      if (request.backgroundMusic) {
        await updateGenerationProgress(job.id, 90, "Ajout de votre musique à la vidéo.");
        const musicBytes = await loadVideoMusic(job.userId, job.id, request.backgroundMusic);
        finalVideoBytes = await assembleVideoWithMusic(finalVideoBytes, musicBytes);
        finalVideoType = "video/mp4";
        videoUsage = { backgroundMusicApplied: true, backgroundMusicFileName: request.backgroundMusic.fileName ?? null };
      }
      await updateGenerationProgress(job.id, 92, "Votre vidéo est prête, dernière étape.");
      await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, finalVideoBytes, finalVideoType, videoUsage);
      return;
    }

    if (request.musicUserVoice) {
      if (!request.musicReferenceAudio) throw new Error("Ajoutez la chanson de référence dont la mélodie sera utilisée.");
      if (!ENV.murekaApiKey) throw new Error("Le mixage de votre voix avec la mélodie n’est pas disponible pour le moment.");
      const [melodyData, voiceData] = await Promise.all([
        loadVideoMusic(job.userId, job.id, request.musicReferenceAudio),
        loadVideoMusic(job.userId, job.id, request.musicUserVoice),
      ]);
      const mixed = await runEstimatedStage(job.id, {
        startPercent: 12,
        maxPercent: 86,
        estimatedDurationMs: 60_000,
        label: "Votre voix est mixée sur la mélodie.",
      }, async (report) => mixUserVoiceOverReferenceMelody({
        referenceAudio: {
          data: melodyData,
          contentType: request.musicReferenceAudio!.contentType,
          fileName: request.musicReferenceAudio!.fileName,
        },
        userVoice: {
          data: voiceData,
          contentType: request.musicUserVoice!.contentType,
          fileName: request.musicUserVoice!.fileName,
        },
        report,
      }));
      await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, mixed.data, mixed.contentType, {
        provider: "kam-focus-studio",
        model: "user-voice+melody-mix",
        userVoice: true,
        userVoiceFileName: request.musicUserVoice.fileName ?? null,
        referenceAudioFileName: request.musicReferenceAudio.fileName ?? null,
        removedReferenceVocals: mixed.removedReferenceVocals,
        ...(mixed.voiceSeconds !== null ? { voiceSeconds: Math.round(mixed.voiceSeconds) } : {}),
      });
      return;
    }

    if (ENV.murekaApiKey || ENV.geminiApiKey) {
      const referenceAudioData = request.musicReferenceAudio
        ? await loadVideoMusic(job.userId, job.id, request.musicReferenceAudio)
        : undefined;
      const result = await runEstimatedStage(job.id, {
        startPercent: 12,
        maxPercent: 86,
        estimatedDurationMs: request.musicReferenceAudio ? 180_000 : 120_000,
        label: "Votre musique prend forme.",
      }, async (report) => generateStudioMusic({
        prompt: request.prompt,
        lyrics: request.musicLyrics,
        instrumental: request.musicInstrumental,
        voiceLanguage: request.musicVoiceLanguage,
        voiceGender: request.musicVoiceGender,
        referenceAudio: referenceAudioData && request.musicReferenceAudio ? {
          data: referenceAudioData,
          contentType: request.musicReferenceAudio.contentType,
          fileName: request.musicReferenceAudio.fileName,
        } : undefined,
        report,
      }));
      await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, result.data, result.contentType, {
        provider: result.provider,
        model: result.model,
        taskId: result.taskId,
        ...(result.title ? { title: result.title } : {}),
        ...(result.lyrics ? { lyrics: result.lyrics } : {}),
        ...(request.musicInstrumental ? { instrumental: true } : {}),
        ...(request.musicReferenceAudio?.fileName ? { referenceAudioFileName: request.musicReferenceAudio.fileName } : {}),
        ...(result.usedStemSeparation ? { stemSeparation: "mureka-audio-separation-3" } : {}),
        ...(result.fallbackFromLyria4 ? { fallbackFromLyria4: true } : {}),
      });
      return;
    }

    const musicRefs = request.musicReferences?.length
      ? await loadMusicReferences(job.userId, job.id, request.musicReferences)
      : [];
    const result = await runEstimatedStage(job.id, {
      startPercent: 12,
      maxPercent: 76,
      estimatedDurationMs: 240_000,
      label: "Votre musique prend forme.",
    }, async () => generateLyriaMusic(request.prompt, musicRefs));
    await saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, result.data, result.contentType, result.lyrics ? { lyrics: result.lyrics } : null);
  } catch (error) {
    await handleProviderFailure(job, project, request, error);
  }
}

async function downloadStoredMedia(key: string, maxBytes: number): Promise<Buffer> {
  const signedUrl = await storageGetSignedUrl(key);
  const parsedUrl = new URL(signedUrl);
  if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
    throw new Error("Le stockage a renvoyé une adresse de téléchargement non sécurisée.");
  }
  const response = await fetch(parsedUrl, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  let finalUrl: URL;
  try { finalUrl = new URL(response.url || parsedUrl.toString()); }
  catch { throw new Error("Le stockage a renvoyé une destination média invalide."); }
  if (finalUrl.protocol !== "https:" || finalUrl.username || finalUrl.password) {
    throw new Error("La destination de téléchargement n’est pas sécurisée.");
  }
  return (await consumeMediaResponse(response, maxBytes)).data;
}

const STORAGE_UPLOAD_TIMEOUT_MS = 120_000;

/** A hung storage upload must not hold the single worker loop (and the job) forever. */
async function withStorageTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StorageUnavailableError("L’enregistrement du média a dépassé le délai autorisé.")), STORAGE_UPLOAD_TIMEOUT_MS);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    operation.catch(() => undefined);
  }
}

async function saveCompletedMedia(
  jobId: string,
  projectId: string,
  fingerprint: string,
  userId: number,
  bytes: Buffer,
  contentType: string,
  providerUsage: unknown,
) {
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  await updateGenerationProgress(jobId, 94, "Votre média est prêt, enregistrement en cours.");
  const tagged = embedFingerprint(bytes, contentType, fingerprint);
  const extension = fileExtension(contentType);
  const stored = await withStorageTimeout(storagePut(`kam-focus/${userId}/${projectId}/${jobId}.${extension}`, tagged.data, contentType));
  const [project] = await db.select({ metadata: projects.metadata }).from(projects).where(eq(projects.id, projectId)).limit(1);
  let metadata: Record<string, unknown> = {};
  try { metadata = project?.metadata ? JSON.parse(project.metadata) as Record<string, unknown> : {}; } catch { metadata = {}; }
  metadata.fingerprintEmbedded = tagged.embedded;
  metadata.providerUsage = providerUsage;
  await db.transaction(async (tx) => {
    await tx.update(projects).set({ mediaKey: stored.key, status: "completed", metadata: JSON.stringify(metadata) }).where(eq(projects.id, projectId));
    await tx.update(generationJobs).set({ status: "completed", progressPercent: 100, progressLabel: "Votre création est prête.", lockedUntil: null, lastError: null }).where(eq(generationJobs.id, jobId));
  });
  notifyGenerationFinished({ userId, jobId, projectId, kind: contentType.startsWith("image/") ? "image" : contentType.startsWith("audio/") ? "music" : "video", success: true });
}

async function handleProviderFailure(job: typeof generationJobs.$inferSelect, project: typeof projects.$inferSelect, request: MediaRequest, error: unknown) {
  const db = await getDb();
  if (!db) return;
  const providerError = error instanceof ProviderError ? error : null;
  const isQuota = providerError?.quota ?? false;
  // fetch timeouts (AbortSignal.timeout) surface as DOMException "TimeoutError"/"AbortError", not TypeError.
  const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  const retryable = providerError ? providerError.status === 429 || providerError.status >= 500 : error instanceof TypeError || timedOut;
  const message = error instanceof Error ? error.message.slice(0, 500) : "Échec fournisseur non détaillé.";
  // A finished Gemini video stays retrievable (the interaction is stored), so a media-store outage
  // must not throw the paid result away: poll/download it again after a backoff instead of failing.
  // Music is regenerated by the retry (the provider result only lives in memory), which is
  // preferable to failing and refunding a creation because the storage had a temporary outage.
  const storageRetryable = error instanceof StorageUnavailableError
    && (project.kind === "music" || (project.kind === "video" && Boolean(job.providerJobId || request.composition)));
  console.warn(`[MediaService] job ${job.id} (${project.kind}, attempt ${job.attempts}) error: ${error instanceof Error ? error.name : "unknown"}${providerError ? ` HTTP ${providerError.status}` : ""} — ${message}`);

  if (isQuota) {
    try {
      await notifyOwner({
        title: "Kam Focus — limite de fournisseur IA",
        content: `Le fournisseur ${project.provider} a signalé un quota ou une limite de débit pour le job ${job.id}. Le traitement sera retenté selon la politique configurée.`,
      });
    } catch {
      console.warn("[MediaService] Quota notification could not be delivered.");
    }
  }

  if ((retryable || storageRetryable) && job.attempts < MAX_ATTEMPTS) {
    const exponentialDelay = Math.min(300_000, 1_000 * 2 ** Math.max(0, job.attempts - 1));
    const delay = providerError?.retryAfterMs ?? exponentialDelay;
    await db.update(generationJobs).set({ status: "retry_wait", progressLabel: "Une nouvelle tentative se prépare.", attempts: job.attempts + 1, nextAttemptAt: new Date(Date.now() + delay), lockedUntil: null, lastError: message }).where(eq(generationJobs.id, job.id));
    return;
  }
  await failJob(job, project, message, request.reservedCredits ?? 0);
}

/** Clears the failed interaction and queues a brand-new Gemini Omni Flash start after a backoff. */
async function scheduleVideoRestart(job: typeof generationJobs.$inferSelect, request: MediaRequest, kind: GeminiRetryKind, message: string, retryAfterMs: number | null) {
  const db = await getDb();
  if (!db) return;
  if (kind === "quota") {
    try {
      await notifyOwner({
        title: "Kam Focus — limite de fournisseur IA",
        content: `Google Gemini a signalé un quota ou une limite de débit pour le job ${job.id}. Une nouvelle tentative est planifiée.`,
      });
    } catch {
      console.warn("[MediaService] Quota notification could not be delivered.");
    }
  }
  const { providerStartedAt: _startedAt, providerVideoUri: _videoUri, ...cleanRequest } = request;
  const delay = geminiRetryDelayMs(kind, job.attempts, retryAfterMs);
  await db.update(generationJobs).set({
    providerJobId: null,
    requestPayload: JSON.stringify(cleanRequest),
    status: "retry_wait",
    attempts: job.attempts + 1,
    progressLabel: "Une nouvelle tentative se prépare.",
    nextAttemptAt: new Date(Date.now() + delay),
    lockedUntil: null,
    lastError: message.slice(0, 500),
  }).where(eq(generationJobs.id, job.id));
}

export async function failJob(job: typeof generationJobs.$inferSelect, project: typeof projects.$inferSelect, message: string, reservedCredits = project.creditsSpent) {
  const db = await getDb();
  if (!db) return;
  // Operators read this in the server logs: the stored message never contains secrets or provider bodies.
  console.warn(`[MediaService] job ${job.id} (${project.kind}) FAILED after ${job.attempts} attempt(s): ${message.slice(0, 500)}`);
  try {
    if (reservedCredits > 0) await refundCreditsForJob(job.userId, job.id, job.projectId, reservedCredits);
    let metadata: Record<string, unknown> = {};
    try { metadata = project.metadata ? JSON.parse(project.metadata) as Record<string, unknown> : {}; } catch { metadata = {}; }
    metadata.failure = message;
    await db.transaction(async (tx) => {
      await tx.update(projects).set({ status: "failed", creditsSpent: 0, metadata: JSON.stringify(metadata) }).where(eq(projects.id, job.projectId));
      await tx.update(generationJobs).set({ status: "failed", progressLabel: "La création n’a pas abouti.", lastError: message, lockedUntil: null }).where(eq(generationJobs.id, job.id));
    });
    notifyGenerationFinished({ userId: job.userId, jobId: job.id, projectId: job.projectId, kind: project.kind, success: false, refundedCredits: reservedCredits });
  } catch {
    // Never leave the job locked in `processing`: queue a retry of this exact failure. The refund
    // is idempotent (`refund:{jobId}`), so repeating it after a partial success is safe.
    console.warn("[MediaService] Credit refund or failure update is pending a database retry.");
    try {
      await db.update(generationJobs).set({
        status: "retry_wait",
        progressLabel: "La création n’a pas abouti. Le remboursement se termine.",
        nextAttemptAt: new Date(Date.now() + REFUND_RETRY_DELAY_MS),
        lockedUntil: null,
        lastError: `${REFUND_PENDING_PREFIX}${message}`.slice(0, 2_000),
      }).where(eq(generationJobs.id, job.id));
    } catch {
      // The lease (LOCK_MS) still expires on its own, after which the worker reclaims the job.
      console.warn("[MediaService] Failure retry marker could not be saved; the job lease will expire.");
    }
  }
}

function fileExtension(contentType: string): string {
  const mime = contentType.toLowerCase().split(";")[0].trim();
  const mapping: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
  };
  return mapping[mime] ?? "bin";
}
