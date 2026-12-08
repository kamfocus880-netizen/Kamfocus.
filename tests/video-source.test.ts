import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIDEO_SOURCE_MAX_BYTES } from "../shared/video-source";

const mocks = vi.hoisted(() => ({ put: vi.fn(), signed: vi.fn() }));
vi.mock("../server/storage", () => ({
  storagePut: mocks.put,
  storageGetSignedUrl: mocks.signed,
}));

import {
  loadVideoSource,
  prepareVideoSource,
  storeVideoSource,
} from "../server/services/video-source";

const JOB_ID = "00000000-0000-4000-8000-000000000123";
const VIDEO_FFMPEG_AVAILABLE =
  spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0 &&
  spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0;

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => vi.clearAllMocks());

function mp4Bytes(brand = "isom"): Buffer {
  const body = Buffer.concat([
    Buffer.from(brand, "ascii"),
    Buffer.from([0, 0, 0, 0]),
    Buffer.from("isomiso2", "ascii"),
  ]);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(header.length + body.length, 0);
  header.write("ftyp", 4, "ascii");
  return Buffer.concat([header, body]);
}

function inputFrom(
  data: Buffer,
  contentType: "video/mp4" | "video/quicktime" | "video/webm" = "video/mp4",
) {
  return { contentType, dataBase64: data.toString("base64") } as const;
}

async function runFfmpeg(args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: "ignore", windowsHide: true });
    const timeout = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`fixture ffmpeg exited with ${code}`));
    });
  });
}

async function createTinyMp4(
  durationSeconds = 1.2,
): Promise<{ directory: string; data: Buffer }> {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "kam-focus-video-source-test-"),
  );
  const target = path.join(directory, "fixture.mp4");
  await runFfmpeg([
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=320x180:r=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=44100",
    "-t",
    String(durationSeconds),
    "-threads",
    "1",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    target,
  ]);
  return { directory, data: await readFile(target) };
}

describe("sources vidéo", () => {
  it("rejette les types, encodages, signatures et tailles invalides avant tout traitement", async () => {
    await expect(
      prepareVideoSource(
        {
          contentType: "video/avi",
          dataBase64: mp4Bytes().toString("base64"),
        } as never,
        7,
      ),
    ).rejects.toThrow("MP4, MOV ou WebM");
    await expect(
      prepareVideoSource(
        { contentType: "video/mp4", dataBase64: "file:///etc/passwd" } as never,
        7,
      ),
    ).rejects.toThrow("base64 canonique");
    await expect(
      prepareVideoSource(inputFrom(Buffer.from([0])), 7),
    ).rejects.toThrow("en-tête MP4/MOV");
    await expect(
      prepareVideoSource(inputFrom(mp4Bytes("qt  ")), 7),
    ).rejects.toThrow("ne correspond pas");
    await expect(
      prepareVideoSource(
        inputFrom(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), "video/mp4"),
        7,
      ),
    ).rejects.toThrow("en-tête MP4/MOV");
    await expect(
      prepareVideoSource(inputFrom(mp4Bytes(), "video/webm"), 7),
    ).rejects.toThrow("WebM");

    const overLimitEncoded = "A".repeat(
      Math.ceil(VIDEO_SOURCE_MAX_BYTES / 3) * 4 + 4,
    );
    await expect(
      prepareVideoSource(
        { contentType: "video/mp4", dataBase64: overLimitEncoded },
        7,
      ),
    ).rejects.toThrow("base64 canonique");
    const overLimitBytes = Buffer.alloc(VIDEO_SOURCE_MAX_BYTES + 1).toString(
      "base64",
    );
    await expect(
      prepareVideoSource(
        { contentType: "video/mp4", dataBase64: overLimitBytes },
        7,
      ),
    ).rejects.toThrow("dépasse la limite de 8 Mo");
    await expect(
      prepareVideoSource({ contentType: "video/mp4", dataBase64: "AB==" }, 7),
    ).rejects.toThrow("base64 canonique");
  });

  it("conserve le base64 canonique exact et les limites de données du contrat", async () => {
    const oneByte = Buffer.alloc(1);
    expect(oneByte.toString("base64")).toBe("AA==");
    expect(Buffer.from("AB==", "base64").toString("base64")).not.toBe("AB==");
    expect(VIDEO_SOURCE_MAX_BYTES).toBe(8 * 1024 * 1024);
    await expect(prepareVideoSource(inputFrom(mp4Bytes()), 0)).rejects.toThrow(
      "compte utilisateur",
    );
    await expect(
      prepareVideoSource(inputFrom(mp4Bytes()), 7),
    ).rejects.toThrow();
  });

  it("refuse la clé d’un autre utilisateur/job avant tout accès au stockage", async () => {
    const key = `kam-focus/video-source/8/${JOB_ID}/00000000-0000-4000-8000-000000000124.mp4`;
    await expect(loadVideoSource(7, JOB_ID, { key })).rejects.toThrow(
      "n’appartient",
    );
    await expect(loadVideoSource(7, "not-a-job-id", { key })).rejects.toThrow(
      "ne correspond",
    );
    expect(mocks.signed).not.toHaveBeenCalled();

    const foreignKey = `kam-focus/video-source/7/00000000-0000-4000-8000-000000000124/00000000-0000-4000-8000-000000000125.mp4`;
    await expect(
      loadVideoSource(7, JOB_ID, { key: foreignKey }),
    ).rejects.toThrow("n’appartient");
  });

  it("n’accepte que l’URL HTTPS signée et refuse les ports explicites ou les redirections", async () => {
    const key = `kam-focus/video-source/7/${JOB_ID}/00000000-0000-4000-8000-000000000124.mp4`;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    mocks.signed.mockResolvedValueOnce("http://storage.example/video.mp4");
    await expect(loadVideoSource(7, JOB_ID, { key })).rejects.toThrow(
      "pas sécurisée",
    );
    mocks.signed.mockResolvedValueOnce(
      "https://storage.example:8443/video.mp4",
    );
    await expect(loadVideoSource(7, JOB_ID, { key })).rejects.toThrow(
      "pas sécurisée",
    );
    expect(mocks.signed).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stocke uniquement les octets MP4 sous une clé aléatoire liée au compte et au job", async () => {
    const data = mp4Bytes();
    mocks.put.mockImplementation(async (key: string) => ({ key }));
    const stored = await storeVideoSource(7, JOB_ID, {
      data,
      contentType: "video/mp4",
      durationSeconds: 1.25,
    });
    expect(stored.key).toMatch(
      new RegExp(
        `^kam-focus/video-source/7/${JOB_ID}/[0-9a-f-]{36}\\.mp4$`,
        "i",
      ),
    );
    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(mocks.put.mock.calls[0][1]).toBe(data);
    expect(mocks.put.mock.calls[0][2]).toBe("video/mp4");
    expect(mocks.put.mock.calls[0][3]).toBeInstanceOf(AbortSignal);
    await expect(
      storeVideoSource(7, JOB_ID, {
        data: Buffer.from("bad"),
        contentType: "video/mp4",
        durationSeconds: 1,
      }),
    ).rejects.toThrow("en-tête MP4/MOV");
  });

  it.skipIf(!VIDEO_FFMPEG_AVAILABLE)(
    "normalise un clip FFmpeg local réel, borne l’occupation, puis le recharge après reprobe",
    async () => {
      const fixture = await createTinyMp4();
      try {
        const clip = await prepareVideoSource(inputFrom(fixture.data), 7);
        expect(clip.contentType).toBe("video/mp4");
        expect(clip.data.length).toBeGreaterThan(0);
        expect(clip.data.length).toBeLessThanOrEqual(VIDEO_SOURCE_MAX_BYTES);
        expect(clip.durationSeconds).toBeGreaterThan(0);
        expect(clip.durationSeconds).toBeLessThanOrEqual(15);
        expect(clip.data.subarray(4, 8).toString("ascii")).toBe("ftyp");

        const concurrent = prepareVideoSource(inputFrom(fixture.data), 7);
        await expect(
          prepareVideoSource(inputFrom(fixture.data), 7),
        ).rejects.toThrow("déjà en cours");
        await concurrent;

        mocks.put.mockImplementation(async (key: string) => ({ key }));
        const stored = await storeVideoSource(7, JOB_ID, clip);
        mocks.signed.mockResolvedValue(
          "https://storage.example/source.mp4?sig=test",
        );
        const fetchMock = vi.fn(async (_url: URL, init?: RequestInit) => {
          expect(init?.redirect).toBe("error");
          const body = clip.data.buffer.slice(
            clip.data.byteOffset,
            clip.data.byteOffset + clip.data.byteLength,
          ) as ArrayBuffer;
          return new Response(body, {
            status: 200,
            headers: { "content-type": "video/mp4" },
          });
        });
        vi.stubGlobal("fetch", fetchMock);
        const loaded = await loadVideoSource(7, JOB_ID, stored);
        expect(loaded.data.equals(clip.data)).toBe(true);
        expect(loaded.durationSeconds).toBeCloseTo(clip.durationSeconds, 2);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        await rm(fixture.directory, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it.skipIf(!VIDEO_FFMPEG_AVAILABLE)(
    "refuse une vidéo trop longue selon ffprobe plutôt que la tronquer",
    async () => {
      const fixture = await createTinyMp4(15.3);
      try {
        await expect(
          prepareVideoSource(inputFrom(fixture.data), 17),
        ).rejects.toThrow("15 secondes");
      } finally {
        await rm(fixture.directory, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
