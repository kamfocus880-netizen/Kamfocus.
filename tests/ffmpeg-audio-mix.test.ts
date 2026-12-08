import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assembleVideoWithMusic } from "../server/services/ffmpeg-assembly";

const ffmpeg = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH?.trim() || "ffprobe";
const available = spawnSync(ffmpeg, ["-version"]).status === 0 && spawnSync(ffprobe, ["-version"]).status === 0;
const directory = mkdtempSync(path.join(tmpdir(), "kam-focus-mix-test-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
  return result.stdout;
}
function makeVideo(name: string, withAudio: boolean): Buffer {
  const file = path.join(directory, name);
  run(ffmpeg, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=2",
    ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=880:duration=2"] : []),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(withAudio ? ["-c:a", "aac", "-shortest"] : []), file]);
  return readFileSync(file);
}
function makeMusic(): Buffer {
  const file = path.join(directory, "music.wav");
  run(ffmpeg, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=1", file]);
  return readFileSync(file);
}
function probe(buffer: Buffer) {
  const file = path.join(directory, `out-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(file, buffer);
  const parsed = JSON.parse(run(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name:format=duration", "-of", "json", file]));
  return { streams: parsed.streams as { codec_type: string; codec_name: string }[], duration: Number(parsed.format.duration) };
}
// Mean volume of the output's audio, to prove the original sound is still present.
function meanVolume(buffer: Buffer, bandHz?: number): number {
  const file = path.join(directory, `vol-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(file, buffer);
  const result = spawnSync(ffmpeg, ["-i", file, "-af", bandHz ? `bandpass=f=${bandHz}:width_type=h:w=60,volumedetect` : "volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8" });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(result.stderr)?.[1] ?? NaN);
}

describe.skipIf(!available)("assemblage vidéo + musique (FFmpeg réel)", () => {
  it("mélange la musique au son d’origine : une piste audio AAC, vidéo copiée, durée de la vidéo", async () => {
    const source = makeVideo("with-audio.mp4", true);
    const sourceDuration = probe(source).duration;
    const output = await assembleVideoWithMusic(source, makeMusic());
    const { streams, duration } = probe(output);
    expect(streams.filter((s) => s.codec_type === "video")).toHaveLength(1);
    expect(streams.filter((s) => s.codec_type === "audio").map((s) => s.codec_name)).toEqual(["aac"]);
    // Keep the video length, not the 1 s music bed. This ffmpeg build trims a few tenths at the AAC join.
    expect(sourceDuration).toBeGreaterThan(1.5);
    expect(duration).toBeGreaterThan(sourceDuration - 0.45);
    expect(duration).toBeLessThan(sourceDuration + 0.45);
    expect(meanVolume(output)).toBeGreaterThan(-60);
  });

  it("le son d’origine (880 Hz) reste audible dans le mélange, contrairement à un simple remplacement", async () => {
    const music = makeMusic();
    const mixed = await assembleVideoWithMusic(makeVideo("with-audio-2.mp4", true), music);
    const replaced = await assembleVideoWithMusic(makeVideo("silent-0.mp4", false), music);
    // The 220 Hz music is the only sound in `replaced`; the 880 Hz tone exists only in the original audio.
    expect(meanVolume(mixed, 880)).toBeGreaterThan(meanVolume(replaced, 880) + 20);
    expect(meanVolume(mixed, 220)).toBeGreaterThan(-60);
  });

  it("utilise la musique seule quand la vidéo n’a pas de piste audio", async () => {
    const output = await assembleVideoWithMusic(makeVideo("silent-2.mp4", false), makeMusic());
    const { streams } = probe(output);
    expect(streams.filter((s) => s.codec_type === "audio")).toHaveLength(1);
    expect(meanVolume(output)).toBeGreaterThan(-60);
  });
});
