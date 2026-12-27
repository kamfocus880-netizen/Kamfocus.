import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_VIDEO_RESOLUTION, VIDEO_RESOLUTION_SIZE, type VideoResolution } from "../../shared/video-duration";

/** Default canvas (360p). Assembly may switch to 720p when any segment was generated at 720p. */
export const LONG_VIDEO_WIDTH = VIDEO_RESOLUTION_SIZE[DEFAULT_VIDEO_RESOLUTION].width;
export const LONG_VIDEO_HEIGHT = VIDEO_RESOLUTION_SIZE[DEFAULT_VIDEO_RESOLUTION].height;
export const LONG_VIDEO_FPS = 24;
/** Short dissolve at each join: hides a residual pose mismatch without a long ghosted overlap. */
export const LONG_VIDEO_JOIN_CROSSFADE_SECONDS = 0.08;
const AUDIO_RATE = 48_000;
const MAX_SEGMENT_BYTES = 60 * 1024 * 1024;
const MAX_FRAME_BYTES = 5 * 1024 * 1024;
export const MAX_LONG_VIDEO_BYTES = 150 * 1024 * 1024;
const STEP_TIMEOUT_MS = 180_000;

function run(executable: string, args: string[], timeoutMs = STEP_TIMEOUT_MS, captureStdout = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ["ignore", captureStdout ? "pipe" : "ignore", "ignore"] });
    let stdout = "";
    child.stdout?.on("data", (chunk: Buffer) => { if (stdout.length < 1_000_000) stdout += chunk.toString("utf8"); });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("L’assemblage vidéo a dépassé le délai autorisé."));
    }, timeoutMs);
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      reject(error.code === "ENOENT"
        ? new Error("FFmpeg n’est pas installé dans le runtime serveur.")
        : new Error("Impossible de démarrer l’assembleur vidéo."));
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(stdout);
      else reject(new Error(`FFmpeg a refusé l’assemblage (code ${code ?? "inconnu"}).`));
    });
  });
}

const ffmpeg = (args: string[], timeoutMs?: number) =>
  run(process.env.FFMPEG_PATH?.trim() || "ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args], timeoutMs);

async function probe(file: string): Promise<{ duration: number; hasAudio: boolean }> {
  const out = await run(process.env.FFPROBE_PATH?.trim() || "ffprobe",
    ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file], 30_000, true);
  const parsed = JSON.parse(out) as { format?: { duration?: string }; streams?: { codec_type?: string }[] };
  return {
    duration: Number(parsed.format?.duration ?? NaN),
    hasAudio: Boolean(parsed.streams?.some((stream) => stream.codec_type === "audio")),
  };
}

async function withTempDir<T>(action: (dir: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "kam-focus-long-"));
  try { return await action(directory); }
  finally { await rm(directory, { recursive: true, force: true }).catch(() => undefined); }
}

/** Exact last frame of a clip as JPEG: the continuity image for the next segment. */
export async function extractLastFrame(video: Buffer): Promise<Buffer> {
  if (video.length === 0 || video.length > MAX_SEGMENT_BYTES) throw new Error("Le segment vidéo est vide ou trop volumineux.");
  return withTempDir(async (dir) => {
    const input = path.join(dir, "segment.mp4");
    const output = path.join(dir, "last.jpg");
    await writeFile(input, video);
    // Decode the whole clip and keep overwriting one JPEG so the file holds the true final frame.
    // Seeking with -sseof can land on a nearby keyframe and send a stale pose to the next sequence.
    await ffmpeg(["-i", input, "-an", "-q:v", "2", "-update", "1", output], 60_000);
    const frame = await readFile(output);
    if (frame.length === 0 || frame.length > MAX_FRAME_BYTES) throw new Error("La dernière image du segment n’a pas pu être extraite.");
    return frame;
  });
}

/**
 * Joins consecutive segments into one MP4 of exactly `targetSeconds`:
 * every segment is re-encoded to the same size/fps/pixel format and AAC stereo audio (silence when
 * a clip has no sound) and cut or padded (last frame held) to its planned length, then the parts
 * are concatenated. An optional crossfade blends each joint; padding keeps the total exact.
 */
export async function assembleLongVideo(
  segments: { data: Buffer; seconds: number }[],
  targetSeconds: number,
  options: { crossfadeSeconds?: number; resolution?: VideoResolution; trimContinuationStart?: boolean } = {},
): Promise<Buffer> {
  if (!segments.length) throw new Error("Aucun segment à assembler.");
  const canvas = VIDEO_RESOLUTION_SIZE[options.resolution ?? DEFAULT_VIDEO_RESOLUTION];
  if (segments.some((segment) => segment.data.length === 0 || segment.data.length > MAX_SEGMENT_BYTES)) {
    throw new Error("Un segment vidéo est vide ou trop volumineux.");
  }
  const crossfade = Math.max(0, Math.min(options.crossfadeSeconds ?? 0, 1));
  const trimContinuation = options.trimContinuationStart === true;
  return withTempDir(async (dir) => {
    const normalized: string[] = [];
    for (const [index, segment] of segments.entries()) {
      const input = path.join(dir, `in-${index}.mp4`);
      const output = path.join(dir, `norm-${index}.mp4`);
      await writeFile(input, segment.data);
      const { hasAudio } = await probe(input);
      // Drop the duplicated opening frame of a continuation clip: the previous part already ended on it.
      const trimFrames = trimContinuation && index > 0 ? 1 : 0;
      const trimSeconds = trimFrames / LONG_VIDEO_FPS;
      // With a crossfade each joint overlaps, so every part except the last is held a bit longer.
      const length = segment.seconds + (crossfade && index < segments.length - 1 ? crossfade : 0);
      const video = `[0:v]trim=start_frame=${trimFrames},setpts=PTS-STARTPTS,`
        + `scale=${canvas.width}:${canvas.height}:force_original_aspect_ratio=decrease,`
        + `pad=${canvas.width}:${canvas.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${LONG_VIDEO_FPS},format=yuv420p,`
        + `tpad=stop_mode=clone:stop_duration=${length}[v]`;
      const audio = hasAudio
        ? `[0:a]atrim=start=${trimSeconds},asetpts=PTS-STARTPTS,aresample=${AUDIO_RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,apad[a]`
        : `[1:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a]`;
      await ffmpeg([
        "-i", input,
        ...(hasAudio ? [] : ["-f", "lavfi", "-i", `anullsrc=r=${AUDIO_RATE}:cl=stereo`]),
        "-filter_complex", `${video};${audio}`,
        "-map", "[v]", "-map", "[a]", "-t", String(length),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "4M", "-bufsize", "8M",
        "-r", String(LONG_VIDEO_FPS), "-c:a", "aac", "-b:a", "160k", "-ar", String(AUDIO_RATE), "-ac", "2",
        "-fps_mode", "cfr", "-map_metadata", "-1", "-movflags", "+faststart", output,
      ]);
      normalized.push(output);
    }

    const joined = path.join(dir, "joined.mp4");
    if (crossfade && normalized.length > 1) {
      const inputs = normalized.flatMap((file) => ["-i", file]);
      const parts: string[] = [];
      let videoLabel = "[0:v]";
      let audioLabel = "[0:a]";
      let offset = 0;
      for (let index = 1; index < normalized.length; index += 1) {
        offset += segments[index - 1].seconds;
        const nextVideo = `[vx${index}]`;
        const nextAudio = `[ax${index}]`;
        parts.push(`${videoLabel}[${index}:v]xfade=transition=fade:duration=${crossfade}:offset=${offset}${nextVideo}`);
        parts.push(`${audioLabel}[${index}:a]acrossfade=d=${crossfade}:c1=tri:c2=tri${nextAudio}`);
        videoLabel = nextVideo;
        audioLabel = nextAudio;
      }
      await ffmpeg([
        ...inputs, "-filter_complex", parts.join(";"), "-map", videoLabel, "-map", audioLabel,
        "-t", String(targetSeconds), "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "4M", "-bufsize", "8M",
        "-r", String(LONG_VIDEO_FPS), "-fps_mode", "cfr",
        "-c:a", "aac", "-b:a", "160k", "-ar", String(AUDIO_RATE), "-ac", "2", "-movflags", "+faststart", joined,
      ], STEP_TIMEOUT_MS * 2);
    } else {
      const list = path.join(dir, "list.txt");
      await writeFile(list, normalized.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join("\n"));
      await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-t", String(targetSeconds), "-movflags", "+faststart", joined]);
    }

    const { duration } = await probe(joined);
    if (!Number.isFinite(duration) || Math.abs(duration - targetSeconds) > 0.5) {
      throw new Error("La vidéo assemblée n’a pas la durée demandée.");
    }
    const output = await readFile(joined);
    if (output.length === 0 || output.length > MAX_LONG_VIDEO_BYTES) throw new Error("La vidéo assemblée est vide ou trop volumineuse.");
    return output;
  });
}
