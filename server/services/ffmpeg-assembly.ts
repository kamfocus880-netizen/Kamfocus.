import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Long (up to 120 s) assembled videos can reach ~60–90 MB.
const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
const ASSEMBLY_TIMEOUT_MS = 300_000;
const MUSIC_MIX_VOLUME = 0.35;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const executable = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
    const child = spawn(executable, args, { stdio: ["ignore", "ignore", "ignore"] });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("L’assemblage vidéo a dépassé le délai autorisé."));
    }, ASSEMBLY_TIMEOUT_MS);

    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      reject(error.code === "ENOENT"
        ? new Error("FFmpeg n’est pas installé dans le runtime serveur.")
        : new Error("Impossible de démarrer l’assembleur vidéo."));
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg a refusé l’assemblage (code ${code ?? "inconnu"}).`));
    });
  });
}

export async function assembleVideoWithMusic(video: Buffer, music: Buffer): Promise<Buffer> {
  if (video.length === 0 || video.length > MAX_VIDEO_BYTES) throw new Error("La vidéo source est vide ou dépasse la taille autorisée.");
  if (music.length === 0 || music.length > MAX_AUDIO_BYTES) throw new Error("La piste musicale est vide ou dépasse la taille autorisée.");

  const directory = await mkdtemp(path.join(tmpdir(), "kam-focus-ffmpeg-"));
  const videoPath = path.join(directory, "source.mp4");
  const musicPath = path.join(directory, "music-audio");
  const outputPath = path.join(directory, "assembled.mp4");

  try {
    await Promise.all([writeFile(videoPath, video), writeFile(musicPath, music)]);
    const common = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
    const tail = ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-map_metadata", "-1", "-shortest", "-movflags", "+faststart", "-f", "mp4", outputPath];
    try {
      // Keep the video's own audio (Gemini Omni Flash generates native sound) and lay the looped
      // music underneath it. The mix ends with the video's audio.
      await runFfmpeg([
        ...common,
        "-i", videoPath,
        "-stream_loop", "-1", "-i", musicPath,
        "-filter_complex", `[0:a]volume=1.0[voice];[1:a]volume=${MUSIC_MIX_VOLUME}[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
        "-map", "0:v:0",
        "-map", "[aout]",
        ...tail,
      ]);
    } catch (error) {
      // A video without an audio track (or an FFmpeg without `amix`) cannot be mixed: use the music alone.
      if (error instanceof Error && /FFmpeg n’est pas installé|délai autorisé/.test(error.message)) throw error;
      await runFfmpeg([
        ...common,
        "-i", videoPath,
        "-stream_loop", "-1", "-i", musicPath,
        "-map", "0:v:0",
        "-map", "1:a:0",
        ...tail,
      ]);
    }

    const output = await readFile(outputPath);
    if (output.length === 0 || output.length > MAX_OUTPUT_BYTES) throw new Error("Le résultat FFmpeg est vide ou dépasse la taille maximale autorisée.");
    return output;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
