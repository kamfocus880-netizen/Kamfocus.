import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ShareKind } from "../../shared/share-links";

/**
 * Miniature (JPEG 1200 px, moins de ~200 Ko) utilisée par l’aperçu des liens (WhatsApp, Facebook…).
 * Photo : image réduite. Vidéo : une image extraite à ~1 s. Musique ou échec : visuel Kam Focus.
 * Gardée en mémoire (50 entrées) pour ne pas relancer ffmpeg à chaque exploration du lien.
 */
const CACHE_LIMIT = 50;
const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 20_000;
const cache = new Map<string, Buffer>();
let cover: Buffer | null = null;

export function shareCoverPath(): string {
  return path.resolve(process.cwd(), "assets/share/share-cover.jpg");
}

export async function shareCoverImage(): Promise<Buffer | null> {
  if (cover) return cover;
  try {
    cover = await readFile(shareCoverPath());
    return cover;
  } catch {
    return null;
  }
}

function runFfmpeg(args: string[]): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const executable = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
    let child;
    try {
      child = spawn(executable, args, { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: Buffer | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(null); }, TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) { child.kill("SIGKILL"); finish(null); return; }
      chunks.push(chunk);
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code === 0 && size > 0 ? Buffer.concat(chunks) : null));
  });
}

export function thumbnailArgs(kind: ShareKind, signedUrl: string): string[] {
  const common = ["-hide_banner", "-loglevel", "error", "-protocol_whitelist", "https,tls,tcp,crypto"];
  const scale = "scale='min(1200,iw)':-2";
  const output = ["-frames:v", "1", "-vf", scale, "-pix_fmt", "yuvj420p", "-q:v", "5", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"];
  return kind === "video"
    ? [...common, "-ss", "1", "-i", signedUrl, ...output]
    : [...common, "-i", signedUrl, ...output];
}

export async function shareThumbnail(id: string, kind: ShareKind, signedUrl: () => Promise<string>): Promise<Buffer | null> {
  if (kind === "music") return shareCoverImage();
  const cached = cache.get(id);
  if (cached) {
    cache.delete(id);
    cache.set(id, cached);
    return cached;
  }
  let image: Buffer | null = null;
  try {
    image = await runFfmpeg(thumbnailArgs(kind, await signedUrl()));
    // Vidéo très courte : repli sur la première image.
    if (!image && kind === "video") {
      const args = thumbnailArgs(kind, await signedUrl());
      args.splice(args.indexOf("-ss"), 2);
      image = await runFfmpeg(args);
    }
  } catch {
    image = null;
  }
  if (!image) return shareCoverImage();
  cache.set(id, image);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return image;
}
