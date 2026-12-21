import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { inferVideoMusicContentType, videoMusicInputSchema } from "../shared/video-music";
import { loadVideoMusic, prepareVideoMusic } from "../server/services/video-music";
import * as storageModule from "../server/storage";
import { assembleVideoWithMusic } from "../server/services/ffmpeg-assembly";
import { generateLyriaMusic, LYRIA_MODEL } from "../server/services/media-providers";
import { decodeMusicImage } from "../server/services/music-references";
import { ENV } from "../server/_core/env";

type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Musique de fond vidéo depuis le stockage", () => {
  it("reconnaît le type MIME audio ou déduit depuis l’extension", () => {
    expect(inferVideoMusicContentType("audio/mpeg", "track.mp3")).toBe("audio/mpeg");
    expect(inferVideoMusicContentType("", "musique.mp3")).toBe("audio/mpeg");
    expect(inferVideoMusicContentType("application/octet-stream", "son.m4a")).toBe("audio/mp4");
    expect(inferVideoMusicContentType("", "clip.wav")).toBe("audio/wav");
    expect(inferVideoMusicContentType("image/png", "photo.png")).toBeNull();
  });

  it("valide une vraie piste audio avec ffprobe et rejette un fichier non audio", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "kf-test-music-"));
    try {
      const wavPath = path.join(dir, "tone.wav");
      const gen = spawnSync("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
        "-c:a", "pcm_s16le", wavPath,
      ], { stdio: "ignore" });
      expect(gen.status).toBe(0);
      const wavBytes = readFileSync(wavPath);
      const parsed = videoMusicInputSchema.parse({
        contentType: "audio/wav",
        dataBase64: wavBytes.toString("base64"),
        fileName: "tone.wav",
      });
      const prepared = await prepareVideoMusic(parsed, 42);
      expect(prepared.data.length).toBe(wavBytes.length);
      expect(prepared.fileName).toBe("tone.wav");

      await expect(prepareVideoMusic({
        contentType: "audio/mpeg",
        dataBase64: Buffer.from("not-real-audio-bytes").toString("base64"),
        fileName: "fake.mp3",
      }, 42)).rejects.toThrow(/lisible|audio/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("mixe la musique sur une vidéo et produit un MP4 avec flux vidéo et audio", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "kf-test-mux-"));
    try {
      const vidPath = path.join(dir, "v.mp4");
      const audPath = path.join(dir, "a.wav");
      expect(spawnSync("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=2",
        "-f", "lavfi", "-i", "sine=frequency=330:duration=2",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", vidPath,
      ], { stdio: "ignore" }).status).toBe(0);
      expect(spawnSync("ffmpeg", [
        "-y", "-f", "lavfi", "-i", "sine=frequency=660:duration=3",
        "-c:a", "pcm_s16le", audPath,
      ], { stdio: "ignore" }).status).toBe(0);

      const mixed = await assembleVideoWithMusic(readFileSync(vidPath), readFileSync(audPath));
      expect(mixed.length).toBeGreaterThan(1000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe("loadVideoMusic avec suffixe de stockage", () => {
  it("accepte une clé enregistrée par storagePut (suffixe _<8 hex>) et rejette une clé d’un autre job", async () => {
    const userId = 7;
    const jobId = "506b17a7-ef15-4073-a840-62ca00a3c8a8";
    const storedKey = `kam-focus/video-music/${userId}/${jobId}/11111111-2222-4333-8444-555555555555_a1b2c3d4.mp3`;
    const sampleBytes = Buffer.from("ID3-stored-audio");

    vi.spyOn(storageModule, "storageGetSignedUrl").mockResolvedValue("https://example.supabase.co/storage/v1/object/sign/media/audio.mp3?token=abc");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sampleBytes, { status: 200, headers: { "Content-Type": "audio/mpeg" } })));

    const loaded = await loadVideoMusic(userId, jobId, {
      key: storedKey,
      contentType: "audio/mpeg",
      bytes: sampleBytes.length,
    });
    expect(loaded).toEqual(sampleBytes);

    await expect(loadVideoMusic(userId, jobId, {
      key: `kam-focus/video-music/${userId}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/11111111-2222-4333-8444-555555555555_a1b2c3d4.mp3`,
      contentType: "audio/mpeg",
      bytes: sampleBytes.length,
    })).rejects.toThrow(/appartient pas/);

    await expect(loadVideoMusic(userId, jobId, {
      key: `kam-focus/video-music/${userId}/${jobId}/11111111-2222-4333-8444-555555555555_a1b2c3d4Xmp3`,
      contentType: "audio/mpeg",
      bytes: sampleBytes.length,
    })).rejects.toThrow(/appartient pas/);
  });
});

describe("Gemini Lyria avec images de référence", () => {
  it("envoie les images de référence en inline_data à generateContent et bascule si le modèle primaire renvoie 404", async () => {
    vi.spyOn(ENV, "geminiApiKey", "get").mockReturnValue("test-key");
    const sampleJpg = readFileSync(path.join(process.cwd(), "assets/video-characters/publicite-produit.jpg"));
    const decoded = decodeMusicImage({
      contentType: "image/jpeg",
      dataBase64: sampleJpg.toString("base64"),
    });
    expect(decoded.contentType).toBe("image/jpeg");

    const mockAudio = Buffer.from("ID3-mock-lyria-ref");
    const mockFetch = vi.fn<MockFetch>()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "not found" } }, 404))
      .mockResolvedValueOnce(jsonResponse({
        candidates: [{
          content: {
            parts: [
              { text: "Structure instrumentale" },
              { inlineData: { mimeType: "audio/mpeg", data: mockAudio.toString("base64") } },
            ],
          },
        }],
      }));
    vi.stubGlobal("fetch", mockFetch);

    const out = await generateLyriaMusic("Ambiance cinématique", [decoded]);
    expect(out).toEqual({
      data: mockAudio,
      contentType: "audio/mpeg",
      lyrics: "Structure instrumentale",
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0][0])).toContain(`/models/${LYRIA_MODEL}:generateContent`);
    expect(String(mockFetch.mock.calls[1][0])).toContain("/models/lyria-3-pro-preview:generateContent");
    const sentBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(sentBody.contents[0].parts).toHaveLength(2);
    expect(sentBody.contents[0].parts[0].inline_data.mime_type).toBe("image/jpeg");
    expect(sentBody.contents[0].parts[1].text).toBe("Ambiance cinématique");
  });
});
