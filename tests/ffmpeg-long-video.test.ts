import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LONG_VIDEO_FPS, LONG_VIDEO_HEIGHT, LONG_VIDEO_JOIN_CROSSFADE_SECONDS, LONG_VIDEO_WIDTH, assembleLongVideo, extractLastFrame } from "../server/services/ffmpeg-long-video";

const ffmpeg = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH?.trim() || "ffprobe";
const available = spawnSync(ffmpeg, ["-version"]).status === 0 && spawnSync(ffprobe, ["-version"]).status === 0;
const directory = mkdtempSync(path.join(tmpdir(), "kam-focus-long-test-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
  return result.stdout;
}
/** Synthetic clip: odd size/fps on purpose, optional audio, slightly off duration like real clips. */
function clip(name: string, seconds: number, opts: { audio?: boolean; size?: string; rate?: number; color?: string } = {}): Buffer {
  const file = path.join(directory, name);
  const source = opts.color ? `color=c=${opts.color}:size=${opts.size ?? "320x180"}:rate=${opts.rate ?? 24}:duration=${seconds}`
    : `testsrc=size=${opts.size ?? "320x180"}:rate=${opts.rate ?? 24}:duration=${seconds}`;
  run(ffmpeg, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", source,
    ...(opts.audio === false ? [] : ["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds + 0.04}`]),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(opts.audio === false ? [] : ["-c:a", "aac"]), file]);
  return readFileSync(file);
}
function probe(buffer: Buffer) {
  const file = path.join(directory, `out-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(file, buffer);
  const parsed = JSON.parse(run(ffprobe, ["-v", "error", "-show_entries",
    "stream=codec_type,codec_name,width,height,r_frame_rate,channels,sample_rate:format=duration", "-of", "json", file]));
  return { streams: parsed.streams as Record<string, string | number>[], duration: Number(parsed.format.duration) };
}

describe.skipIf(!available)("assemblage des vidéos longues (FFmpeg réel)", () => {
  it("concatène des segments hétérogènes en un MP4 uniforme de la durée exacte", async () => {
    const segments = [
      { data: clip("a.mp4", 3, { size: "640x360", rate: 24 }), seconds: 3 }, // native 360p clip
      { data: clip("b.mp4", 3, { size: "640x480", rate: 30, audio: false }), seconds: 3 },
      { data: clip("c.mp4", 2.6, { size: "1280x720", rate: 25 }), seconds: 3 }, // short clip: last frame held
    ];
    const out = probe(await assembleLongVideo(segments, 9));
    expect(Math.abs(out.duration - 9)).toBeLessThanOrEqual(0.25);
    const video = out.streams.find((s) => s.codec_type === "video")!;
    const audio = out.streams.find((s) => s.codec_type === "audio")!;
    // Gemini Omni Flash is requested at 360p: the assembly target is 640x360.
    expect([LONG_VIDEO_WIDTH, LONG_VIDEO_HEIGHT]).toEqual([640, 360]);
    expect(video).toMatchObject({ codec_name: "h264", width: LONG_VIDEO_WIDTH, height: LONG_VIDEO_HEIGHT, r_frame_rate: `${LONG_VIDEO_FPS}/1` });
    expect(audio).toMatchObject({ codec_name: "aac", channels: 2, sample_rate: "48000" });
  }, 120_000);

  it("normalise sur un canevas 720p lorsque c’est demandé", async () => {
    const segments = [
      { data: clip("p360.mp4", 3, { size: "640x360" }), seconds: 3 },
      { data: clip("p720.mp4", 3, { size: "1280x720" }), seconds: 3 },
    ];
    const out = probe(await assembleLongVideo(segments, 6, { resolution: "720p" }));
    expect(Math.abs(out.duration - 6)).toBeLessThanOrEqual(0.25);
    const video = out.streams.find((s) => s.codec_type === "video")!;
    expect(video).toMatchObject({ width: 1280, height: 720, r_frame_rate: `${LONG_VIDEO_FPS}/1` });
  }, 120_000);

  it("garde la durée exacte avec un fondu enchaîné aux jonctions", async () => {
    const segments = [
      { data: clip("x.mp4", 3), seconds: 3 },
      { data: clip("y.mp4", 3), seconds: 3 },
    ];
    const out = probe(await assembleLongVideo(segments, 6, { crossfadeSeconds: 0.3 }));
    expect(Math.abs(out.duration - 6)).toBeLessThanOrEqual(0.25);
  }, 120_000);

  it("assemble avec fondu court et retire l’image d’ouverture dupliquée des suites", async () => {
    const segments = [
      { data: clip("join-a.mp4", 3, { color: "blue" }), seconds: 3 },
      { data: clip("join-b.mp4", 3, { color: "red" }), seconds: 3 },
    ];
    const out = probe(await assembleLongVideo(segments, 6, {
      crossfadeSeconds: LONG_VIDEO_JOIN_CROSSFADE_SECONDS,
      trimContinuationStart: true,
    }));
    expect(Math.abs(out.duration - 6)).toBeLessThanOrEqual(0.25);
    const video = out.streams.find((s) => s.codec_type === "video")!;
    const audio = out.streams.find((s) => s.codec_type === "audio")!;
    expect(video).toMatchObject({ r_frame_rate: `${LONG_VIDEO_FPS}/1` });
    expect(audio).toMatchObject({ codec_name: "aac", channels: 2, sample_rate: "48000" });
  }, 120_000);

  it("extrait la dernière image d’un clip (JPEG)", async () => {
    // 2 s blue then 1 s red: the last frame must be red.
    const blue = clip("blue.mp4", 2, { color: "blue", audio: false });
    const red = clip("red.mp4", 1, { color: "red", audio: false });
    const joined = await assembleLongVideo([{ data: blue, seconds: 2 }, { data: red, seconds: 1 }], 3);
    const frame = await extractLastFrame(joined);
    expect(frame.subarray(0, 2).toString("hex")).toBe("ffd8");
    const file = path.join(directory, "frame.jpg");
    writeFileSync(file, frame);
    const rgb = spawnSync(ffmpeg, ["-loglevel", "error", "-i", file, "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout as Buffer;
    expect(rgb[0]).toBeGreaterThan(180); // red
    expect(rgb[2]).toBeLessThan(80);     // not blue
  }, 120_000);
});
