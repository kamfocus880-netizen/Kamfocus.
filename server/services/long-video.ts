/**
 * Long videos (> 15 s, up to 120 s): one generation job whose request payload carries the state
 * of every segment. Segments are generated one after another. The previous part’s last still is
 * always sent as the continuity image (valid up to 15 s as a single starting frame). User
 * reference photos travel with that still only for clips of 10 s or less, because two images on
 * an 11–15 s clip can be treated as first/last-frame interpolation. Before every sequence an AI
 * reminder restates the canonical character bible and the pose/camera/action to continue from,
 * with a deterministic fallback if Gemini text is unavailable. FFmpeg then joins the parts.
 *
 * Resumable by design: every transition is persisted before the next provider call, a completed
 * segment is stored and never generated again, and a crash mid-start is not resubmitted blindly.
 */
import { eq } from "drizzle-orm";
import { generationJobs, projects } from "../../drizzle/schema";
import { getDb } from "../db";
import { storagePut } from "../storage";
import { ProviderError, pollGeminiOmniFlashVideo, startGeminiOmniFlashVideo } from "./media-providers";
import { loadVideoReferences } from "./video-references";
import { assembleLongVideo, extractLastFrame, LONG_VIDEO_JOIN_CROSSFADE_SECONDS } from "./ffmpeg-long-video";
import { assembleVideoWithMusic } from "./ffmpeg-assembly";
import { loadVideoMusic } from "./video-music";
import type { StoredVideoMusic } from "../../shared/video-music";
import { logResolutionFallback, preferredVideoResolution, resolutionRetryTarget, type VideoResolution } from "./video-resolution";
import { rewriteVideoPromptForSafety, VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE } from "./video-prompt-safety";
import { MAX_GEMINI_OMNI_WAIT_MS, MAX_VIDEO_ATTEMPTS, geminiRetryDelayMs } from "./video-job-policy";
import { isValidSegmentPlan, planVideoSegments, segmentContinuityPrompt, segmentScenePrompt, shouldAttachContinuityFrame, shouldSendUserReferencesWithContinuity } from "../../shared/video-segments";
import { videoPromptWithReferences, VIDEO_MAX_REFERENCES, type StoredVideoReference } from "../../shared/video-inspiration";
import { videoPromptWithOriginalDialogue } from "../../shared/video-dialogue";
import { appendContinuityReminder } from "../../shared/video-character-bible";
import { remindVideoContinuity } from "./video-continuity-reminder";

export const LONG_VIDEO_POLL_MS = 10_000;
/** Whole-job budget: each segment may use the single-clip wait plus some retry time. */
export const LONG_VIDEO_BUDGET_PER_SEGMENT_MS = MAX_GEMINI_OMNI_WAIT_MS + 15 * 60_000;
const SEGMENT_DOWNLOAD_MAX_BYTES = 60 * 1024 * 1024;
const FRAME_MAX_BYTES = 5 * 1024 * 1024;

export type LongVideoSegment = {
  seconds: number;
  status: "pending" | "starting" | "running" | "done";
  interactionId?: string;
  startedAt?: string;
  videoUri?: string | null;
  videoKey?: string;
  frameKey?: string;
  /** Provider-side failures (new interaction each time). */
  attempts: number;
  /** Local/transient errors while polling or storing (same interaction kept). */
  errors: number;
  /** Resolution used for this segment once it started. */
  resolution?: VideoResolution;
};
export type LongVideoState = {
  segments: LongVideoSegment[];
  assemblyErrors?: number;
  /** Once set to 720p after a fallback (or if forced by env), remaining segments use 720p. */
  videoResolution?: VideoResolution;
  resolutionFallbackUsed?: boolean;
  /** Canonical character bible reused by every later sequence reminder. */
  characterBible?: string;
};

export type LongVideoRequest = {
  prompt: string;
  durationSeconds?: number;
  reservedCredits?: number;
  videoReferences?: StoredVideoReference[];
  backgroundMusic?: StoredVideoMusic;
  longVideo?: LongVideoState;
  /** Set once the server automatically rewrote a blocked prompt so we retry at most once. */
  safetyPromptRewritten?: boolean;
  /** Original user prompt kept for diagnostics when safetyPromptRewritten is true. */
  originalPrompt?: string;
};

type Job = typeof generationJobs.$inferSelect;
type Project = typeof projects.$inferSelect;
export type LongVideoDeps = {
  failJob: (job: Job, project: Project, message: string, reservedCredits?: number) => Promise<void>;
  saveCompletedMedia: (jobId: string, projectId: string, fingerprint: string, userId: number, bytes: Buffer, contentType: string, providerUsage: unknown) => Promise<void>;
  downloadStoredMedia: (key: string, maxBytes: number) => Promise<Buffer>;
  now?: () => number;
};

export function initialLongVideoState(totalSeconds: number): LongVideoState {
  return { segments: planVideoSegments(totalSeconds).map((seconds) => ({ seconds, status: "pending", attempts: 0, errors: 0 })) };
}

/** Segment progress for the client: completed parts and total parts. */
export function longVideoProgress(requestPayload: string): { segmentsDone: number; segmentCount: number } | null {
  try {
    const request = JSON.parse(requestPayload) as LongVideoRequest;
    if (request.longVideo?.segments?.length) {
      return {
        segmentsDone: request.longVideo.segments.filter((segment) => segment.status === "done").length,
        segmentCount: request.longVideo.segments.length,
      };
    }
    if (typeof request.durationSeconds === "number" && request.durationSeconds > 15) {
      return { segmentsDone: 0, segmentCount: planVideoSegments(request.durationSeconds).length };
    }
  } catch { /* not a long video */ }
  return null;
}

export async function processLongVideoJob(job: Job, project: Project, request: LongVideoRequest, deps: LongVideoDeps): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const now = deps.now ?? Date.now;
  const total = request.durationSeconds ?? 0;
  const reserved = request.reservedCredits ?? 0;
  let state: LongVideoState;
  try { state = request.longVideo ?? initialLongVideoState(total); }
  catch { await deps.failJob(job, project, "La durée vidéo demandée n’est pas prise en charge.", reserved); return; }
  if (!isValidSegmentPlan(state.segments.map((segment) => segment.seconds), total)) {
    await deps.failJob(job, project, "Le découpage de la vidéo longue est invalide.", reserved);
    return;
  }
  const count = state.segments.length;

  const persist = async (values: { delayMs: number; label: string; percent?: number; attempts?: number }) => {
    await db.update(generationJobs).set({
      requestPayload: JSON.stringify({ ...request, longVideo: state }),
      status: "retry_wait",
      nextAttemptAt: new Date(now() + values.delayMs),
      lockedUntil: null,
      progressLabel: values.label.slice(0, 120),
      ...(values.percent === undefined ? {} : { progressPercent: Math.max(job.progressPercent, Math.min(95, Math.round(values.percent))) }),
      ...(values.attempts === undefined ? {} : { attempts: values.attempts }),
    }).where(eq(generationJobs.id, job.id));
  };
  const overall = (done: number, partial = 0) => 5 + ((done + partial) / count) * 80;

  if (now() - job.createdAt.getTime() > count * LONG_VIDEO_BUDGET_PER_SEGMENT_MS) {
    await deps.failJob(job, project, "Le rendu vidéo n’a pas abouti dans le délai autorisé.", reserved);
    return;
  }

  const index = state.segments.findIndex((segment) => segment.status !== "done");
  const part = `Partie ${index + 1}/${count}`;

  // ---- All parts ready: assemble once, store, complete. ----
  if (index === -1) {
    try {
      const parts: { data: Buffer; seconds: number }[] = [];
      for (const segment of state.segments) {
        parts.push({ data: await deps.downloadStoredMedia(segment.videoKey!, SEGMENT_DOWNLOAD_MAX_BYTES), seconds: segment.seconds });
      }
      const canvas: VideoResolution = state.segments.some((segment) => segment.resolution === "720p") || state.videoResolution === "720p"
        ? "720p" : "360p";
      let assembled = await assembleLongVideo(parts, total, {
        resolution: canvas,
        crossfadeSeconds: LONG_VIDEO_JOIN_CROSSFADE_SECONDS,
        trimContinuationStart: true,
      });
      if (request.backgroundMusic) {
        const musicBytes = await loadVideoMusic(job.userId, job.id, request.backgroundMusic);
        assembled = await assembleVideoWithMusic(assembled, musicBytes);
      }
      await deps.saveCompletedMedia(job.id, project.id, project.fingerprint, project.userId, assembled, "video/mp4", {
        longVideo: { segments: count, seconds: state.segments.map((segment) => segment.seconds), resolution: canvas },
        ...(request.backgroundMusic ? { backgroundMusicApplied: true, backgroundMusicFileName: request.backgroundMusic.fileName ?? null } : {}),
      });
    } catch (error) {
      state.assemblyErrors = (state.assemblyErrors ?? 0) + 1;
      const message = error instanceof Error ? error.message.slice(0, 300) : "Assemblage impossible.";
      console.warn(`[LongVideo] job ${job.id} assembly error ${state.assemblyErrors}: ${message}`);
      if (state.assemblyErrors >= MAX_VIDEO_ATTEMPTS) {
        await deps.failJob(job, project, `Assemblage de la vidéo longue impossible : ${message}`, reserved);
        return;
      }
      await persist({ delayMs: Math.min(120_000, 5_000 * 2 ** state.assemblyErrors), label: "Assemblage de votre vidéo, nouvelle tentative.", percent: overall(count) });
    }
    return;
  }

  const segment = state.segments[index];

  // A start was sent but its interaction ID was never saved: resubmitting could bill twice.
  if (segment.status === "starting") {
    await deps.failJob(job, project, `${part} : le démarrage a été interrompu avant l’enregistrement de son identifiant Google. Aucune nouvelle génération n’a été lancée afin d’éviter une double facturation.`, reserved);
    return;
  }

  if (segment.status === "pending") {
    const previous = index > 0 ? state.segments[index - 1] : null;
    let references: Awaited<ReturnType<typeof loadVideoReferences>>;
    let continuityFrame: { data: Buffer; contentType: "image/jpeg" } | undefined;
    try {
      references = await loadVideoReferences(job.userId, job.id, request.videoReferences);
      const attachFrame = Boolean(previous) && shouldAttachContinuityFrame(segment.seconds, references.length);
      if (attachFrame && !previous?.frameKey) {
        await deps.failJob(job, project, `${part} : l’image de continuité de la partie précédente est introuvable.`, reserved);
        return;
      }
      if (attachFrame && previous?.frameKey) continuityFrame = { data: await deps.downloadStoredMedia(previous.frameKey, FRAME_MAX_BYTES), contentType: "image/jpeg" };
    } catch (error) {
      // Nothing was sent to Google yet: retry the preparation later.
      segment.errors += 1;
      const message = error instanceof Error ? error.message.slice(0, 300) : "Erreur inconnue.";
      console.warn(`[LongVideo] job ${job.id} ${part} preparation error ${segment.errors}: ${message}`);
      if (segment.errors >= MAX_VIDEO_ATTEMPTS) {
        await deps.failJob(job, project, `${part} : ${message}`, reserved);
        return;
      }
      await persist({ delayMs: Math.min(120_000, 5_000 * 2 ** segment.errors), label: `${part} : nouvelle tentative prévue.` });
      return;
    }
    const sendUserReferences = !continuityFrame || shouldSendUserReferencesWithContinuity(segment.seconds, references.length);
    const usedReferences = sendUserReferences
      ? (continuityFrame ? references.slice(0, VIDEO_MAX_REFERENCES - 1) : references)
      : [];
    // Multi-scene scripts are split so each part only receives its own scenes (shared style kept on every part).
    const scenePrompt = segmentScenePrompt(request.prompt, index, count);
    const continuity = await remindVideoContinuity({
      fullPrompt: request.prompt,
      segmentPrompt: scenePrompt.prompt,
      index,
      count,
      continuityFrame: continuityFrame?.data,
      previousBible: state.characterBible,
    });
    if (continuity.bible) state.characterBible = continuity.bible;
    const prompt = videoPromptWithOriginalDialogue(appendContinuityReminder(segmentContinuityPrompt(
      videoPromptWithReferences(scenePrompt.prompt, usedReferences.length, {
        opensVideo: index === 0,
        continuityFrame: Boolean(continuityFrame) && usedReferences.length === 0,
      }), index, count, {
        continuityFrameAttached: Boolean(continuityFrame),
        referenceCount: usedReferences.length,
        segmentSeconds: state.segments.map((item) => item.seconds),
        scenesPartitioned: scenePrompt.partitioned,
      }), continuity.reminder));

    const resolution = state.videoResolution ?? preferredVideoResolution();
    segment.status = "starting";
    await db.update(generationJobs).set({ requestPayload: JSON.stringify({ ...request, longVideo: state }) }).where(eq(generationJobs.id, job.id));
    try {
      let started;
      try {
        started = await startGeminiOmniFlashVideo(prompt, resolution, usedReferences, undefined, segment.seconds, { continuityFrame, rawPrompt: true });
      } catch (error) {
        const retryResolution = error instanceof ProviderError
          ? resolutionRetryTarget(resolution, state.resolutionFallbackUsed === true, error)
          : null;
        if (retryResolution) {
          logResolutionFallback("LongVideo", `job ${job.id} ${part} HTTP ${(error as ProviderError).status}`, retryResolution);
          state.videoResolution = retryResolution;
          state.resolutionFallbackUsed = true;
          started = await startGeminiOmniFlashVideo(prompt, retryResolution, usedReferences, undefined, segment.seconds, { continuityFrame, rawPrompt: true });
        } else {
          throw error;
        }
      }
      Object.assign(segment, { status: "running", interactionId: started.interactionId, startedAt: new Date(now()).toISOString(), videoUri: started.videoUri, errors: 0, resolution: state.videoResolution ?? resolution });
      await persist({ delayMs: LONG_VIDEO_POLL_MS, label: `${part} en cours de création.`, percent: overall(index, 0.05) });
    } catch (error) {
      if (error instanceof ProviderError && (error.status === 429 || error.quota) && segment.attempts + 1 < MAX_VIDEO_ATTEMPTS) {
        segment.status = "pending";
        segment.attempts += 1;
        console.warn(`[LongVideo] job ${job.id} ${part} quota at start, retry ${segment.attempts}`);
        await persist({ delayMs: geminiRetryDelayMs("quota", segment.attempts - 1, error.retryAfterMs), label: `${part} : limite Google atteinte, nouvelle tentative prévue.` });
        return;
      }
      const message = error instanceof ProviderError && error.status >= 400 && error.status < 500
        ? `${part} : Google a refusé le démarrage de la génération vidéo. ${error.message}`
        : error instanceof ProviderError
          ? `${part} : ${error.message}`
          : `${part} : l’état du démarrage est incertain. Aucune nouvelle génération automatique n’a été lancée afin d’éviter une double facturation.`;
      await deps.failJob(job, project, message, reserved);
    }
    return;
  }

  // ---- segment.status === "running": poll the stored interaction, never start a new one here. ----
  try {
    const result = await pollGeminiOmniFlashVideo(segment.interactionId!, { creationUri: segment.videoUri ?? null });
    if (!result.done) {
      const startedAt = Date.parse(segment.startedAt ?? "") || job.createdAt.getTime();
      if (now() - startedAt >= MAX_GEMINI_OMNI_WAIT_MS) {
        await deps.failJob(job, project, `${part} : le rendu vidéo n’a pas abouti dans le délai autorisé.`, reserved);
        return;
      }
      const partial = Math.min(0.9, (now() - startedAt) / 120_000);
      await persist({ delayMs: LONG_VIDEO_POLL_MS, label: `${part} en cours de création.`, percent: overall(index, partial) });
      return;
    }
    if ("error" in result) {
      const currentResolution = segment.resolution ?? state.videoResolution ?? preferredVideoResolution();
      const retryResolution = resolutionRetryTarget(currentResolution, state.resolutionFallbackUsed === true, { resolutionRejected: result.resolutionRejected, message: result.error });
      if (retryResolution) {
        logResolutionFallback("LongVideo", `job ${job.id} ${part} interaction ${segment.interactionId}`, retryResolution);
        state.videoResolution = retryResolution;
        state.resolutionFallbackUsed = true;
        Object.assign(segment, { status: "pending", interactionId: undefined, startedAt: undefined, videoUri: undefined, resolution: retryResolution });
        await persist({ delayMs: 0, label: `${part} : nouvelle tentative en ${retryResolution}.` });
        return;
      }
      if (result.contentBlocked && !request.safetyPromptRewritten) {
        const rewritten = await rewriteVideoPromptForSafety(request.prompt);
        console.warn(`[LongVideo] job ${job.id} ${part} content_blocked on interaction ${segment.interactionId}; retrying once with adapted safe prompt (usedModel=${rewritten.usedModel}).`);
        request.originalPrompt = request.originalPrompt ?? request.prompt;
        request.prompt = rewritten.prompt;
        request.safetyPromptRewritten = true;
        Object.assign(segment, { status: "pending", interactionId: undefined, startedAt: undefined, videoUri: undefined });
        await persist({ delayMs: 0, label: `${part} : adaptation automatique de la scène et nouvelle tentative.` });
        return;
      }
      if (result.contentBlocked && request.safetyPromptRewritten) {
        await deps.failJob(job, project, `${part} : ${VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE}`, reserved);
        return;
      }
      if (result.retry && segment.attempts + 1 < MAX_VIDEO_ATTEMPTS) {
        segment.attempts += 1;
        Object.assign(segment, { status: "pending", interactionId: undefined, startedAt: undefined, videoUri: undefined });
        console.warn(`[LongVideo] job ${job.id} ${part} ${result.retry} failure, new attempt ${segment.attempts}: ${result.error}`);
        await persist({ delayMs: geminiRetryDelayMs(result.retry, segment.attempts - 1), label: `${part} : nouvelle tentative prévue.` });
        return;
      }
      await deps.failJob(job, project, `${part} : ${result.error}`, reserved);
      return;
    }

    const base = `kam-focus/${project.userId}/${project.id}/${job.id}/segment-${index + 1}`;
    const storedVideo = await storagePut(`${base}.mp4`, result.video.data, result.video.contentType);
    let frameKey: string | undefined;
    if (index < count - 1) {
      const frame = await extractLastFrame(result.video.data);
      frameKey = (await storagePut(`${base}-last.jpg`, frame, "image/jpeg")).key;
    }
    Object.assign(segment, { status: "done", videoKey: storedVideo.key, frameKey, errors: 0 });
    const done = index + 1;
    await persist({
      delayMs: 0,
      label: done === count ? "Assemblage de votre vidéo." : `Partie ${done}/${count} prête.`,
      percent: overall(done),
    });
  } catch (error) {
    // Network, storage or FFmpeg hiccup: keep the same interaction and try again later.
    segment.errors += 1;
    const message = error instanceof Error ? error.message.slice(0, 300) : "Erreur inconnue.";
    console.warn(`[LongVideo] job ${job.id} ${part} error ${segment.errors}: ${message}`);
    if (segment.errors >= MAX_VIDEO_ATTEMPTS) {
      await deps.failJob(job, project, `${part} : ${message}`, reserved);
      return;
    }
    await persist({ delayMs: Math.min(120_000, 5_000 * 2 ** segment.errors), label: `${part} : nouvelle tentative prévue.` });
  }
}
