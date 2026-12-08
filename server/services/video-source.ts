import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { storageGetSignedUrl, storagePut } from "../storage";
import {
  VIDEO_SOURCE_MAX_BYTES,
  VIDEO_SOURCE_MAX_SECONDS,
  VIDEO_SOURCE_TYPES,
  type StoredVideoSource,
  type VideoSourceClip,
  type VideoSourceInput,
} from "../../shared/video-source";

const MAX_VIDEO_DIMENSION = 4096;
const MAX_NORMALIZED_SIDE = 720;
const MAX_PROBE_STDOUT_BYTES = 64 * 1024;
const PROBE_TIMEOUT_MS = 12_000;
const FFMPEG_TIMEOUT_MS = 45_000;
const STORAGE_TIMEOUT_MS = 30_000;
const VIDEO_SOURCE_PREFIX = "kam-focus/video-source";
const UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const JOB_ID_RE = new RegExp(`^${UUID_PATTERN}$`, "i");
const STORED_FILENAME_RE = new RegExp(
  `^${UUID_PATTERN}(?:_[0-9a-f]{8})?\\.mp4$`,
  "i",
);

let activeVideoProcesses = 0;
const activeUserIds = new Set<number>();

type ProbeInfo = {
  durationSeconds: number;
  videoTracks: Array<{ width: number; height: number; codec: string }>;
  audioCodecs: string[];
};

type ProbeJson = {
  format?: { duration?: string; format_name?: string };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    duration?: string;
  }>;
};

function reserveVideoProcess<T>(
  userId: number,
  operation: () => Promise<T>,
): Promise<T> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    throw new Error("Le compte utilisateur n’est pas valide.");
  if (activeUserIds.has(userId)) {
    throw new Error(
      "Une vidéo est déjà en cours de traitement pour ce compte. Réessayez dans quelques instants.",
    );
  }
  if (activeVideoProcesses >= 2) {
    throw new Error(
      "Le service vidéo est momentanément occupé. Réessayez dans quelques instants.",
    );
  }
  activeVideoProcesses += 1;
  activeUserIds.add(userId);
  return (async () => {
    try {
      return await operation();
    } finally {
      activeVideoProcesses -= 1;
      activeUserIds.delete(userId);
    }
  })();
}

function decodeVideoSource(input: VideoSourceInput): {
  data: Buffer;
  contentType: VideoSourceInput["contentType"];
} {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) => key !== "contentType" && key !== "dataBase64",
    ) ||
    !(VIDEO_SOURCE_TYPES as readonly string[]).includes(input.contentType)
  ) {
    throw new Error("La vidéo doit être au format MP4, MOV ou WebM.");
  }
  const encoded = input.dataBase64;
  const maxEncodedLength = Math.ceil(VIDEO_SOURCE_MAX_BYTES / 3) * 4;
  if (
    typeof encoded !== "string" ||
    encoded.length === 0 ||
    encoded.length > maxEncodedLength ||
    !isCanonicalBase64Alphabet(encoded)
  ) {
    throw new Error(
      "Les données de la vidéo ne sont pas un base64 canonique valide.",
    );
  }
  const data = Buffer.from(encoded, "base64");
  if (data.length === 0 || data.length > VIDEO_SOURCE_MAX_BYTES) {
    throw new Error("La vidéo est vide ou dépasse la limite de 8 Mo.");
  }
  if (data.toString("base64") !== encoded) {
    throw new Error(
      "Les données de la vidéo ne sont pas un base64 canonique valide.",
    );
  }
  assertContainerMagic(data, input.contentType);
  return { data, contentType: input.contentType };
}

function isCanonicalBase64Alphabet(encoded: string): boolean {
  if (encoded.length % 4 !== 0) return false;
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const dataLength = encoded.length - padding;
  for (let index = 0; index < dataLength; index += 1) {
    const code = encoded.charCodeAt(index);
    if (
      !(
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        (code >= 48 && code <= 57) ||
        code === 43 ||
        code === 47
      )
    )
      return false;
  }
  for (let index = dataLength; index < encoded.length; index += 1) {
    if (encoded.charCodeAt(index) !== 61) return false;
  }
  return true;
}

function assertContainerMagic(
  data: Buffer,
  contentType: VideoSourceInput["contentType"],
): void {
  if (contentType === "video/webm") {
    if (
      data.length < 4 ||
      !data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    ) {
      throw new Error("Le contenu ne correspond pas au format WebM annoncé.");
    }
    return;
  }

  const ftypIndex = data.indexOf("ftyp", 0, "ascii");
  if (ftypIndex < 4 || ftypIndex + 8 > data.length) {
    throw new Error("Le contenu ne contient pas l’en-tête MP4/MOV attendu.");
  }
  const atomStart = ftypIndex - 4;
  const atomSize = data.readUInt32BE(atomStart);
  let brandOffset = ftypIndex + 4;
  let validAtomSize = atomSize;
  if (atomSize === 1) {
    if (ftypIndex + 16 > data.length)
      throw new Error("L’en-tête MP4/MOV est incomplet.");
    const extendedSize = data.readBigUInt64BE(ftypIndex + 4);
    if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error("L’en-tête MP4/MOV est invalide.");
    validAtomSize = Number(extendedSize);
    brandOffset = ftypIndex + 12;
  }
  const headerBytes = brandOffset - atomStart;
  if (
    validAtomSize < headerBytes + 8 ||
    validAtomSize > data.length - atomStart ||
    brandOffset + 4 > data.length
  ) {
    throw new Error("L’en-tête MP4/MOV est invalide.");
  }
  const brand = data.toString("ascii", brandOffset, brandOffset + 4);
  const isQuickTimeBrand = brand === "qt  ";
  if ((contentType === "video/quicktime") !== isQuickTimeBrand) {
    throw new Error("Le format MP4/MOV annoncé ne correspond pas au contenu.");
  }
}

function runProcess(
  executable: string,
  args: string[],
  timeoutMs: number,
  stdoutLimit = 0,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ["ignore", stdoutLimit > 0 ? "pipe" : "ignore", "ignore"],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let settled = false;
    let timedOut = false;
    let stdoutTooLarge = false;
    const finish = (error?: Error, output = Buffer.alloc(0)) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(output);
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    if (stdoutLimit > 0) {
      child.stdout?.on("data", (chunk: Buffer | Uint8Array) => {
        if (settled) return;
        const bytes = Buffer.from(chunk);
        stdoutBytes += bytes.length;
        if (stdoutBytes > stdoutLimit) {
          stdoutTooLarge = true;
          child.kill("SIGKILL");
          return;
        }
        chunks.push(bytes);
      });
    }
    child.once("error", (error: NodeJS.ErrnoException) => {
      finish(
        error.code === "ENOENT"
          ? new Error(
              "FFmpeg et ffprobe ne sont pas installés dans le runtime serveur.",
            )
          : new Error("Impossible de démarrer le traitement vidéo."),
      );
    });
    child.once("close", (code) => {
      if (timedOut)
        return finish(
          new Error("Le traitement vidéo a dépassé le délai autorisé."),
        );
      if (stdoutTooLarge)
        return finish(
          new Error("ffprobe a renvoyé des métadonnées trop volumineuses."),
        );
      if (code !== 0)
        return finish(new Error("Le fichier vidéo n’a pas pu être traité."));
      finish(undefined, Buffer.concat(chunks, stdoutBytes));
    });
  });
}

async function probeVideo(
  filePath: string,
  expectedType?: VideoSourceInput["contentType"],
): Promise<ProbeInfo> {
  const executable = process.env.FFPROBE_PATH?.trim() || "ffprobe";
  const output = await runProcess(
    executable,
    [
      "-hide_banner",
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-threads",
      "2",
      "-show_entries",
      "format=duration,format_name:stream=codec_type,codec_name,width,height,duration",
      "-of",
      "json",
      filePath,
    ],
    PROBE_TIMEOUT_MS,
    MAX_PROBE_STDOUT_BYTES,
  );

  let parsed: ProbeJson;
  try {
    parsed = JSON.parse(output.toString("utf8")) as ProbeJson;
  } catch {
    throw new Error("ffprobe n’a pas pu lire les métadonnées de la vidéo.");
  }
  if (
    !parsed.format ||
    typeof parsed.format.format_name !== "string" ||
    !Array.isArray(parsed.streams)
  ) {
    throw new Error("La vidéo ne contient pas de métadonnées exploitables.");
  }
  const formatNames = parsed.format.format_name.split(",");
  if (expectedType === "video/webm" && !formatNames.includes("webm")) {
    throw new Error(
      "Le conteneur réel ne correspond pas au format WebM annoncé.",
    );
  }
  if (
    (expectedType === "video/mp4" || expectedType === "video/quicktime") &&
    !formatNames.some((name) => name === "mov" || name === "mp4")
  ) {
    throw new Error(
      "Le conteneur réel ne correspond pas au format MP4/MOV annoncé.",
    );
  }
  if (
    !formatNames.includes("mov") &&
    !formatNames.includes("mp4") &&
    !formatNames.includes("webm")
  ) {
    throw new Error("Seuls les conteneurs MP4, MOV et WebM sont acceptés.");
  }

  const videos = parsed.streams.filter(
    (stream) => stream.codec_type === "video",
  );
  if (videos.length === 0)
    throw new Error("La vidéo ne contient aucune piste vidéo.");
  for (const stream of videos) {
    if (
      !Number.isInteger(stream.width) ||
      !Number.isInteger(stream.height) ||
      !stream.width ||
      !stream.height ||
      stream.width > MAX_VIDEO_DIMENSION ||
      stream.height > MAX_VIDEO_DIMENSION
    ) {
      throw new Error(
        "Les dimensions vidéo dépassent la limite de 4096 × 4096 ou sont invalides.",
      );
    }
  }
  const durationValues = [
    parsed.format.duration,
    ...parsed.streams.map((stream) => stream.duration),
  ]
    .filter((value): value is string => value !== undefined)
    .map(Number);
  if (
    durationValues.length === 0 ||
    durationValues.some(
      (duration) => !Number.isFinite(duration) || duration <= 0,
    )
  ) {
    throw new Error("La durée réelle de la vidéo n’a pas pu être vérifiée.");
  }
  const durationSeconds = Math.max(...durationValues);
  if (durationSeconds > VIDEO_SOURCE_MAX_SECONDS) {
    throw new Error(
      "La vidéo dépasse la durée maximale autorisée de 15 secondes.",
    );
  }
  return {
    durationSeconds,
    videoTracks: videos.map((stream) => ({
      width: stream.width!,
      height: stream.height!,
      codec: stream.codec_name ?? "",
    })),
    audioCodecs: parsed.streams
      .filter((stream) => stream.codec_type === "audio")
      .map((stream) => stream.codec_name ?? ""),
  };
}

function assertNormalizedProbe(info: ProbeInfo): void {
  if (
    info.videoTracks.length !== 1 ||
    info.videoTracks.some(
      (track) =>
        track.codec !== "h264" ||
        track.width > MAX_NORMALIZED_SIDE ||
        track.height > MAX_NORMALIZED_SIDE ||
        track.width % 2 !== 0 ||
        track.height % 2 !== 0,
    ) ||
    info.audioCodecs.length > 1 ||
    info.audioCodecs.some((codec) => codec !== "aac")
  ) {
    throw new Error(
      "La vidéo normalisée ne respecte pas les propriétés MP4 autorisées.",
    );
  }
}

async function normalizeVideo(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  const executable = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
  const scaleFilter =
    "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30";
  await runProcess(
    executable,
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-threads",
      "2",
      "-filter_threads",
      "1",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      inputPath,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-sn",
      "-dn",
      "-vf",
      scaleFilter,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "30",
      "-threads:v",
      "2",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-ac",
      "2",
      "-threads:a",
      "1",
      "-map_metadata",
      "-1",
      "-movflags",
      "+faststart",
      "-fs",
      String(VIDEO_SOURCE_MAX_BYTES + 1),
      "-f",
      "mp4",
      outputPath,
    ],
    FFMPEG_TIMEOUT_MS,
  );
}

function assertStoredSourceKey(
  userId: number,
  jobId: string,
  source: StoredVideoSource,
): string {
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    typeof jobId !== "string" ||
    !JOB_ID_RE.test(jobId) ||
    !source ||
    typeof source !== "object" ||
    typeof source.key !== "string"
  ) {
    throw new Error("La clé de la vidéo ne correspond pas à cette création.");
  }
  const prefix = `${VIDEO_SOURCE_PREFIX}/${userId}/${jobId}/`;
  const filename = source.key.startsWith(prefix)
    ? source.key.slice(prefix.length)
    : "";
  if (!STORED_FILENAME_RE.test(filename)) {
    throw new Error("La vidéo source n’appartient pas à cette création.");
  }
  return source.key;
}

function validateSignedStorageUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("L’adresse de téléchargement de la vidéo est invalide.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname
  ) {
    throw new Error(
      "L’adresse de téléchargement de la vidéo n’est pas sécurisée.",
    );
  }
  return url;
}

async function readBoundedVideoResponse(response: Response): Promise<Buffer> {
  if (!response.ok)
    throw new Error(
      `Téléchargement de la vidéo refusé (HTTP ${response.status}).`,
    );
  const contentType = (
    response.headers.get("content-type") ?? "application/octet-stream"
  )
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (
    contentType !== "video/mp4" &&
    contentType !== "application/octet-stream"
  ) {
    throw new Error("Le stockage n’a pas renvoyé une vidéo MP4.");
  }
  const contentLength = response.headers.get("content-length");
  if (
    contentLength &&
    /^\d+$/.test(contentLength) &&
    Number(contentLength) > VIDEO_SOURCE_MAX_BYTES
  ) {
    throw new Error("La vidéo stockée dépasse la limite de 8 Mo.");
  }
  if (!response.body) throw new Error("La vidéo stockée est vide.");

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > VIDEO_SOURCE_MAX_BYTES)
        throw new Error("La vidéo stockée dépasse la limite de 8 Mo.");
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (totalBytes === 0) throw new Error("La vidéo stockée est vide.");
  return Buffer.concat(chunks, totalBytes);
}

export async function prepareVideoSource(
  input: VideoSourceInput,
  userId: number,
): Promise<VideoSourceClip> {
  return reserveVideoProcess(userId, async () => {
    const decoded = decodeVideoSource(input);
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "kam-focus-video-source-"),
    );
    const inputPath = path.join(
      directory,
      decoded.contentType === "video/webm" ? "source.webm" : "source-video",
    );
    const outputPath = path.join(directory, "normalized.mp4");
    try {
      await writeFile(inputPath, decoded.data, { mode: 0o600 });
      await probeVideo(inputPath, decoded.contentType);
      await normalizeVideo(inputPath, outputPath);
      const outputStat = await stat(outputPath);
      if (outputStat.size === 0 || outputStat.size > VIDEO_SOURCE_MAX_BYTES) {
        throw new Error(
          "La vidéo normalisée est vide ou dépasse la limite de 8 Mo.",
        );
      }
      const data = await readFile(outputPath);
      if (
        data.length !== outputStat.size ||
        data.length > VIDEO_SOURCE_MAX_BYTES
      ) {
        throw new Error("La vidéo normalisée dépasse la limite de 8 Mo.");
      }
      assertContainerMagic(data, "video/mp4");
      const probedOutput = await probeVideo(outputPath, "video/mp4");
      assertNormalizedProbe(probedOutput);
      return {
        data,
        contentType: "video/mp4",
        durationSeconds: probedOutput.durationSeconds,
      };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  });
}

export async function storeVideoSource(
  userId: number,
  jobId: string,
  clip: VideoSourceClip,
): Promise<StoredVideoSource> {
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !JOB_ID_RE.test(jobId) ||
    !clip ||
    !Buffer.isBuffer(clip.data) ||
    clip.data.length === 0 ||
    clip.data.length > VIDEO_SOURCE_MAX_BYTES ||
    clip.contentType !== "video/mp4" ||
    !Number.isFinite(clip.durationSeconds) ||
    clip.durationSeconds <= 0 ||
    clip.durationSeconds > VIDEO_SOURCE_MAX_SECONDS
  ) {
    throw new Error(
      "La vidéo préparée est invalide ou dépasse les limites autorisées.",
    );
  }
  assertContainerMagic(clip.data, "video/mp4");
  const key = `${VIDEO_SOURCE_PREFIX}/${userId}/${jobId}/${randomUUID()}.mp4`;
  const target = await storagePut(
    key,
    clip.data,
    "video/mp4",
    AbortSignal.timeout(STORAGE_TIMEOUT_MS),
  );
  const stored: StoredVideoSource = { key: target.key };
  assertStoredSourceKey(userId, jobId, stored);
  return stored;
}

export async function loadVideoSource(
  userId: number,
  jobId: string,
  source: StoredVideoSource,
): Promise<VideoSourceClip> {
  const key = assertStoredSourceKey(userId, jobId, source);
  return reserveVideoProcess(userId, async () => {
    const signal = AbortSignal.timeout(STORAGE_TIMEOUT_MS);
    const url = validateSignedStorageUrl(
      await storageGetSignedUrl(key, signal),
    );
    const response = await fetch(url, { signal, redirect: "error" });
    const data = await readBoundedVideoResponse(response);
    assertContainerMagic(data, "video/mp4");

    const directory = await mkdtemp(
      path.join(os.tmpdir(), "kam-focus-video-source-load-"),
    );
    const inputPath = path.join(directory, "stored.mp4");
    try {
      await writeFile(inputPath, data, { mode: 0o600 });
      const probed = await probeVideo(inputPath, "video/mp4");
      assertNormalizedProbe(probed);
      return {
        data,
        contentType: "video/mp4",
        durationSeconds: probed.durationSeconds,
      };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  });
}
