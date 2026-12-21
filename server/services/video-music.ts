import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { storageGetSignedUrl, storagePut } from "../storage";
import { consumeMediaResponse } from "./media-providers";
import {
  VIDEO_MUSIC_MAX_BYTES,
  VIDEO_MUSIC_TYPES,
  videoMusicExtension,
  type StoredVideoMusic,
  type VideoMusicInput,
  type VideoMusicTrack,
} from "../../shared/video-music";

const VIDEO_MUSIC_PREFIX = "kam-focus/video-music";
const PROBE_TIMEOUT_MS = 12_000;
const MAX_PROBE_STDOUT_BYTES = 64 * 1024;
const STORAGE_TIMEOUT_MS = 30_000;
const MAX_STORED_MUSIC_BYTES = 15 * 1024 * 1024;
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const JOB_ID_RE = new RegExp(`^${UUID_PATTERN}$`, "i");
const STORED_AUDIO_NAME_RE = new RegExp(`^${UUID_PATTERN}(?:_[0-9a-f]{8})?\\.(?:mp3|wav|m4a|aac|ogg|webm)$`, "i");

type ProbeJson = {
  format?: { duration?: string };
  streams?: Array<{ codec_type?: string; codec_name?: string; duration?: string }>;
};

function isCanonicalBase64(encoded: string): boolean {
  const length = encoded.length;
  if (length === 0 || length % 4 !== 0) return false;
  let end = length;
  if (encoded.charCodeAt(end - 1) === 61 /* = */) end -= 1;
  if (end === length - 1 && encoded.charCodeAt(end - 1) === 61) end -= 1;
  if (length - end > 2) return false;
  for (let i = 0; i < end; i += 1) {
    const c = encoded.charCodeAt(i);
    const ok = (c >= 65 && c <= 90)
      || (c >= 97 && c <= 122)
      || (c >= 48 && c <= 57)
      || c === 43
      || c === 47;
    if (!ok) return false;
  }
  return true;
}

function decodeVideoMusic(input: VideoMusicInput): VideoMusicTrack {
  if (
    !input
    || typeof input !== "object"
    || Array.isArray(input)
    || !(VIDEO_MUSIC_TYPES as readonly string[]).includes(input.contentType)
  ) {
    throw new Error("Choisissez un fichier audio MP3, WAV, M4A, AAC ou OGG.");
  }
  const encoded = input.dataBase64;
  const maxEncoded = Math.ceil(VIDEO_MUSIC_MAX_BYTES / 3) * 4;
  if (typeof encoded !== "string" || encoded.length === 0 || encoded.length > maxEncoded || !isCanonicalBase64(encoded)) {
    throw new Error("Les données du fichier audio ne sont pas valides.");
  }
  const data = Buffer.from(encoded, "base64");
  if (data.length === 0 || data.length > VIDEO_MUSIC_MAX_BYTES) {
    throw new Error("Le fichier audio est vide ou dépasse la limite de 8 Mo.");
  }
  if (data.toString("base64") !== encoded) {
    throw new Error("Les données du fichier audio ne sont pas valides.");
  }
  const fileName = typeof input.fileName === "string" && input.fileName.trim() ? input.fileName.trim().slice(0, 160) : undefined;
  return { data, contentType: input.contentType, ...(fileName ? { fileName } : {}) };
}

function probeAudioFile(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const executable = process.env.FFPROBE_PATH?.trim() || "ffprobe";
    const child = spawn(
      executable,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    let total = 0;
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("L’analyse du fichier audio a dépassé le délai autorisé."));
    }, PROBE_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total <= MAX_PROBE_STDOUT_BYTES) chunks.push(chunk);
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      reject(error.code === "ENOENT"
        ? new Error("FFprobe n’est pas installé dans le runtime serveur.")
        : new Error("Impossible d’analyser le fichier audio."));
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error("Ce fichier audio n’est pas lisible. Choisissez un MP3, WAV, M4A, AAC ou OGG valide."));
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProbeJson;
        const audioStreams = (parsed.streams ?? []).filter((stream) => stream.codec_type === "audio");
        if (audioStreams.length === 0) {
          reject(new Error("Ce fichier ne contient aucune piste audio exploitable."));
          return;
        }
        const duration = Number(parsed.format?.duration ?? audioStreams[0]?.duration ?? 0);
        if (!Number.isFinite(duration) || duration <= 0) {
          reject(new Error("La durée du fichier audio n’a pas pu être vérifiée."));
          return;
        }
        resolve();
      } catch {
        reject(new Error("Ce fichier audio n’est pas lisible."));
      }
    });
  });
}

export async function prepareVideoMusic(input: VideoMusicInput, userId: number): Promise<VideoMusicTrack> {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error("Le compte utilisateur n’est pas valide.");
  }
  const track = decodeVideoMusic(input);
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-music-probe-"));
  const ext = videoMusicExtension(track.contentType);
  const audioPath = path.join(dir, `input.${ext}`);
  try {
    await writeFile(audioPath, track.data);
    await probeAudioFile(audioPath);
    return track;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function storeVideoMusic(userId: number, jobId: string, track: VideoMusicTrack): Promise<StoredVideoMusic> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !JOB_ID_RE.test(jobId)) {
    throw new Error("Les identifiants de la piste musicale ne sont pas valides.");
  }
  const ext = videoMusicExtension(track.contentType);
  const key = `${VIDEO_MUSIC_PREFIX}/${userId}/${jobId}/${randomUUID()}.${ext}`;
  const target = await storagePut(key, track.data, track.contentType, AbortSignal.timeout(STORAGE_TIMEOUT_MS));
  return {
    key: target.key,
    contentType: track.contentType,
    ...(track.fileName ? { fileName: track.fileName } : {}),
    bytes: track.data.length,
  };
}

export async function loadVideoMusic(userId: number, jobId: string, stored: StoredVideoMusic): Promise<Buffer> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !JOB_ID_RE.test(jobId)) {
    throw new Error("Les identifiants de la piste musicale ne sont pas valides.");
  }
  const prefix = `${VIDEO_MUSIC_PREFIX}/${userId}/${jobId}/`;
  if (!stored.key.startsWith(prefix) || !STORED_AUDIO_NAME_RE.test(stored.key.slice(prefix.length))) {
    throw new Error("La piste musicale n’appartient pas à cette création.");
  }
  const signal = AbortSignal.timeout(STORAGE_TIMEOUT_MS);
  const signedUrl = new URL(await storageGetSignedUrl(stored.key, signal));
  if (signedUrl.protocol !== "https:" || signedUrl.username || signedUrl.password) {
    throw new Error("Le téléchargement de la piste musicale n’est pas sécurisé.");
  }
  const response = await fetch(signedUrl, { signal, redirect: "error" });
  const media = await consumeMediaResponse(response, MAX_STORED_MUSIC_BYTES);
  if (!media.data.length) throw new Error("La piste musicale enregistrée est vide.");
  return media.data;
}
