import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(),
}));
vi.mock("../server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/storage")>()),
  storagePut: vi.fn(async (key: string) => ({ key, url: `/media/${key}` })),
}));
vi.mock("../server/services/video-references", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/services/video-references")>()),
  loadVideoReferences: vi.fn(async () => []),
}));
vi.mock("../server/services/ffmpeg-long-video", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/services/ffmpeg-long-video")>()),
  extractLastFrame: vi.fn(async () => Buffer.from("jpeg-last-frame")),
  assembleLongVideo: vi.fn(async () => Buffer.from("assembled-mp4")),
}));
vi.mock("../server/services/video-continuity-reminder", async (importOriginal) => {
  const original = await importOriginal<typeof import("../server/services/video-continuity-reminder")>();
  return {
    ...original,
    remindVideoContinuity: vi.fn(async (input: { fullPrompt: string; index: number; count: number; continuityFrame?: Buffer }) => ({
      reminder: original.fallbackContinuityReminder({
        bible: original.extractCharacterBible(input.fullPrompt),
        index: input.index,
        count: input.count,
        continuityFrameAttached: Boolean(input.continuityFrame?.length),
      }),
      bible: original.extractCharacterBible(input.fullPrompt),
      usedModel: false,
    })),
  };
});

import { getDb } from "../server/db";
import { StorageUnavailableError, storagePut } from "../server/storage";
import { ENV } from "../server/_core/env";
import { generationJobs, projects } from "../drizzle/schema";
import { assembleLongVideo, extractLastFrame } from "../server/services/ffmpeg-long-video";
import { LONG_VIDEO_BUDGET_PER_SEGMENT_MS, initialLongVideoState, longVideoProgress, processLongVideoJob, type LongVideoDeps, type LongVideoState } from "../server/services/long-video";

type Job = typeof generationJobs.$inferSelect;
type Project = typeof projects.$inferSelect;
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const video = (label: string) => Buffer.from(`mp4-${label}`).toString("base64").replace(/=+$/, "").padEnd(Math.ceil(Buffer.from(`mp4-${label}`).toString("base64").replace(/=+$/, "").length / 4) * 4, "=");
const originalKey = ENV.geminiApiKey;
const originalResolution = ENV.videoResolution;
const originalAllow720p = ENV.allow720pFallback;

const project: Project = {
  id: "11111111-1111-4111-8111-111111111111", userId: 7, kind: "video", title: "t", prompt: "Lever de soleil", provider: "google-gemini",
  model: "gemini-omni-1.2-flash", status: "processing", mediaKey: null, fingerprint: "f".repeat(32), creditsSpent: 750,
  metadata: null, createdAt: new Date(), updatedAt: new Date(),
};

/** In-memory job row: updates are applied so the next tick sees the persisted state (like the real worker). */
function harness(state?: LongVideoState, overrides: Partial<Job> = {}) {
  const row: Job = {
    id: "22222222-2222-4222-8222-222222222222", projectId: project.id, userId: 7, providerJobId: null, status: "processing",
    attempts: 0, nextAttemptAt: new Date(), lockedUntil: null, lastError: null, progressPercent: 5, progressLabel: "x",
    requestPayload: JSON.stringify({ prompt: "Lever de soleil", durationSeconds: 30, reservedCredits: 750, ...(state ? { longVideo: state } : {}) }),
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  const updates: Record<string, unknown>[] = [];
  const db = {
    update: () => ({ set: (values: Record<string, unknown>) => { updates.push(values); Object.assign(row, values); return { where: () => Promise.resolve() }; } }),
  };
  vi.mocked(getDb).mockResolvedValue(db as never);
  const deps = {
    failJob: vi.fn(async () => undefined),
    saveCompletedMedia: vi.fn(async () => undefined),
    downloadStoredMedia: vi.fn(async (key: string) => Buffer.from(`stored:${key}`)),
    now: () => Date.now(),
  } satisfies LongVideoDeps;
  const tick = () => processLongVideoJob({ ...row }, project, JSON.parse(row.requestPayload), deps);
  const state_ = () => (JSON.parse(row.requestPayload) as { longVideo: LongVideoState }).longVideo;
  return { row, updates, deps, tick, state: state_ };
}

beforeEach(() => {
  vi.clearAllMocks();
  ENV.geminiApiKey = "unit-test-key-never-sent-to-network";
});
afterEach(() => {
  vi.unstubAllGlobals();
  ENV.geminiApiKey = originalKey;
  ENV.videoResolution = originalResolution;
  ENV.allow720pFallback = originalAllow720p;
});

describe("orchestration des vidéos longues (fournisseur simulé)", () => {
  it("30 s : 2 segments de 15 s créés à la suite, continuité par dernière image, puis assemblage unique", async () => {
    const h = harness();
    const starts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts.push(JSON.parse(String(init.body)));
        return json({ id: `v1_seg${starts.length}`, status: "in_progress" });
      }
      polls += 1;
      // Each interaction: first poll in progress, second completed with inline video.
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${starts.length}`) }] }] });
    }));

    for (let i = 0; i < 10 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();

    expect(starts).toHaveLength(2);
    expect(starts.map((body) => (body.response_format as { duration: string }).duration)).toEqual(["15s", "15s"]);
    expect(starts.map((body) => (body.response_format as { resolution: string }).resolution)).toEqual(["360p", "360p"]);
    expect(typeof starts[0].input).toBe("string");
    const second = starts[1].input as { type: string; mime_type?: string; text?: string }[];
    expect(second.at(-2)).toMatchObject({ type: "image", mime_type: "image/jpeg" });
    expect(second.at(-1)?.text).toContain("starting frame of this part");
    expect(second.at(-1)?.text).toContain("Character and visual continuity lock");
    expect(second.at(-1)?.text).toContain("same pose");
    expect(extractLastFrame).toHaveBeenCalledTimes(1); // not for the final segment
    expect(assembleLongVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(assembleLongVideo).mock.calls[0][1]).toBe(30);
    expect(vi.mocked(assembleLongVideo).mock.calls[0][0].map((part) => part.seconds)).toEqual([15, 15]);
    expect(vi.mocked(assembleLongVideo).mock.calls[0][2]).toMatchObject({ trimContinuationStart: true });
    expect(h.deps.saveCompletedMedia).toHaveBeenCalledTimes(1);
    expect(h.deps.failJob).not.toHaveBeenCalled();
    expect(longVideoProgress(h.row.requestPayload)).toEqual({ segmentsDone: 2, segmentCount: 2 });
  });

  it("30 s : la partie 1 commence directement par le prompt à la seconde 0 et la partie 2 ne rejoue pas le début", async () => {
    const h = harness();
    const starts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts.push(JSON.parse(String(init.body)));
        return json({ id: `v1_seg${starts.length}`, status: "in_progress" });
      }
      polls += 1;
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${starts.length}`) }] }] });
    }));

    for (let i = 0; i < 10 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();

    const first = starts[0].input as string;
    expect(first.startsWith("Lever de soleil\n\nOpening rule (English, highest priority)")).toBe(true);
    expect(first).toContain("This part covers seconds 0 to 15 of the 30-second video");
    expect(first).toContain("starts at second 0 exactly on the first action of the description");
    expect(first).not.toContain("Open the scene directly");
    const second = (starts[1].input as { text?: string }[]).at(-1)?.text ?? "";
    expect(second.startsWith("Lever de soleil\n\n")).toBe(true);
    expect(second).not.toContain("Opening rule");
    expect(second).toContain("This part covers seconds 15 to 30 of the 30-second video");
    expect(second).toContain("Do not restart the description from its beginning");
  });

  it("15 s + photo de référence : le segment suivant envoie la dernière image seule (pas d’interpolation à 2 images)", async () => {
    const { loadVideoReferences } = await import("../server/services/video-references");
    vi.mocked(loadVideoReferences).mockResolvedValue([{ data: Buffer.from("ref-jpeg"), contentType: "image/jpeg" }]);
    const h = harness();
    const starts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts.push(JSON.parse(String(init.body)));
        return json({ id: `v1_seg${starts.length}`, status: "in_progress" });
      }
      polls += 1;
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${starts.length}`) }] }] });
    }));

    for (let i = 0; i < 10 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();

    expect(starts).toHaveLength(2);
    const images = (body: Record<string, unknown>) => (body.input as { type: string }[]).filter((part) => part.type === "image");
    expect(images(starts[0])).toHaveLength(1);
    expect(images(starts[1])).toHaveLength(1);
    const firstImage = (starts[0].input as { type: string; data?: string }[]).find((part) => part.type === "image");
    const secondImage = (starts[1].input as { type: string; data?: string }[]).find((part) => part.type === "image");
    expect(firstImage?.data).toBe(Buffer.from("ref-jpeg").toString("base64"));
    expect(secondImage?.data).toBe(Buffer.from("stored:" + h.state().segments[0].frameKey).toString("base64"));
    const text = (starts[1].input as { type: string; text?: string }[]).at(-1)?.text ?? "";
    expect(text).toContain("starting frame of this part");
    expect(text).toContain("Continuity-frame identity lock");
    expect(text).toContain("Character and visual continuity lock");
    expect(text).not.toContain("There is no ending keyframe");
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("10 s + photo de référence : la dernière image est jointe, sans la décrire comme image clé finale", async () => {
    const { loadVideoReferences } = await import("../server/services/video-references");
    vi.mocked(loadVideoReferences).mockResolvedValue([{ data: Buffer.from("ref-jpeg"), contentType: "image/jpeg" }]);
    const state = initialLongVideoState(20);
    state.segments = [
      { seconds: 10, status: "done", attempts: 0, errors: 0, videoKey: "seg1.mp4", frameKey: "seg1.jpg" },
      { seconds: 10, status: "pending", attempts: 0, errors: 0 },
    ];
    const h = harness(state);
    const payload = JSON.parse(h.row.requestPayload) as { durationSeconds: number };
    payload.durationSeconds = 20;
    h.row.requestPayload = JSON.stringify(payload);
    const starts: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts.push(JSON.parse(String(init.body)));
        return json({ id: "v1_seg2", status: "in_progress" });
      }
      return json({ status: "in_progress" });
    }));
    await h.tick();
    expect(starts).toHaveLength(1);
    expect((starts[0].response_format as { duration: string }).duration).toBe("10s");
    const parts = starts[0].input as { type: string; text?: string }[];
    expect(parts.filter((part) => part.type === "image")).toHaveLength(2);
    expect(parts.at(-1)?.text).toContain("not first and last keyframes");
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("reprise après redémarrage : un segment terminé n’est jamais régénéré, seul le segment en cours est interrogé", async () => {
    const state = initialLongVideoState(30);
    Object.assign(state.segments[0], { status: "done", videoKey: "seg1.mp4", frameKey: "seg1.jpg" });
    Object.assign(state.segments[1], { status: "running", interactionId: "v1_seg2", startedAt: new Date().toISOString() });
    const h = harness(state);
    const fetchMock = vi.fn<MockFetch>(async () => json({ status: "in_progress" }));
    vi.stubGlobal("fetch", fetchMock);
    await h.tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/interactions/v1_seg2");
    expect(fetchMock.mock.calls[0][1]?.method ?? "GET").toBe("GET");
    expect(h.state().segments[0]).toMatchObject({ status: "done", videoKey: "seg1.mp4" });
    expect(h.row.status).toBe("retry_wait");
  });

  it("quota au démarrage d’un segment : attente ≥ 1 min, rien n’est perdu ni remboursé", async () => {
    const state = initialLongVideoState(30);
    Object.assign(state.segments[0], { status: "done", videoKey: "seg1.mp4", frameKey: "seg1.jpg" });
    const h = harness(state);
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => new Response("quota", { status: 429 })));
    await h.tick();
    expect(h.state().segments[1]).toMatchObject({ status: "pending", attempts: 1 });
    expect(h.state().segments[0].status).toBe("done");
    expect((h.row.nextAttemptAt as Date).getTime()).toBeGreaterThanOrEqual(Date.now() + 59_000);
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("échec asynchrone RESOURCE_EXHAUSTED : nouvelle interaction pour ce segment seulement", async () => {
    const state = initialLongVideoState(30);
    Object.assign(state.segments[0], { status: "running", interactionId: "v1_seg1", startedAt: new Date().toISOString() });
    const h = harness(state);
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ status: "failed", errors: [{ code: "RESOURCE_EXHAUSTED" }] })));
    await h.tick();
    expect(h.state().segments[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(h.state().segments[0].interactionId).toBeUndefined();
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("échec définitif (INVALID_ARGUMENT) : échec du travail avec remboursement intégral", async () => {
    const state = initialLongVideoState(30);
    Object.assign(state.segments[0], { status: "done", videoKey: "seg1.mp4", frameKey: "seg1.jpg" });
    Object.assign(state.segments[1], { status: "running", interactionId: "v1_seg2", startedAt: new Date().toISOString() });
    const h = harness(state);
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ status: "failed", errors: [{ code: "INVALID_ARGUMENT" }] })));
    await h.tick();
    expect(h.deps.failJob).toHaveBeenCalledTimes(1);
    const [, , message, credits] = h.deps.failJob.mock.calls[0] as unknown as [unknown, unknown, string, number];
    expect(message).toMatch(/^Partie 2\/2 : .*INVALID_ARGUMENT/);
    expect(credits).toBe(750);
  });

  it("démarrage interrompu (état « starting ») : pas de nouvel envoi payant, échec remboursé", async () => {
    const state = initialLongVideoState(30);
    state.segments[0].status = "starting";
    const h = harness(state);
    const fetchMock = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", fetchMock);
    await h.tick();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.deps.failJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.stringContaining("double facturation"), 750);
  });

  it("panne du stockage à l’enregistrement d’un segment : même interaction réessayée plus tard", async () => {
    const state = initialLongVideoState(30);
    Object.assign(state.segments[0], { status: "running", interactionId: "v1_seg1", startedAt: new Date().toISOString() });
    const h = harness(state);
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video("a") }] }] })));
    vi.mocked(storagePut).mockRejectedValueOnce(new StorageUnavailableError("La conservation des médias n’est pas disponible."));
    await h.tick();
    expect(h.state().segments[0]).toMatchObject({ status: "running", interactionId: "v1_seg1", errors: 1 });
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("dépassement du budget total (proportionnel au nombre de segments) : échec remboursé", async () => {
    const h = harness(undefined, { createdAt: new Date(Date.now() - 2 * LONG_VIDEO_BUDGET_PER_SEGMENT_MS - 1_000) });
    vi.stubGlobal("fetch", vi.fn<MockFetch>());
    await h.tick();
    expect(h.deps.failJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.stringContaining("délai autorisé"), 750);
  });
});

describe("vidéos longues : nouvelle tentative de résolution puis canevas unique", () => {
  it("par défaut, un refus de résolution sur la 1re partie relance en 360p (jamais en 720p) et reste en 360p ensuite", async () => {
    ENV.allow720pFallback = "";
    const h = harness();
    const posts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        if (posts.length === 1) {
          return new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Invalid resolution: 360p" } }), { status: 400, headers: { "content-type": "application/json" } });
        }
        return json({ id: `v1_seg${posts.length}`, status: "in_progress" });
      }
      polls += 1;
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${posts.length}`) }] }] });
    }));
    for (let i = 0; i < 12 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();
    expect(posts.length).toBe(3);
    expect(posts.every((body) => (body.response_format as { resolution: string }).resolution === "360p")).toBe(true);
    expect(h.state().videoResolution).toBe("360p");
    expect(h.state().resolutionFallbackUsed).toBe(true);
    expect(h.state().segments.every((segment) => segment.resolution !== "720p")).toBe(true);
    expect(vi.mocked(assembleLongVideo).mock.calls[0][2]).toMatchObject({ resolution: "360p" });
    expect(h.deps.saveCompletedMedia).toHaveBeenCalledTimes(1);
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("KAM_FOCUS_ALLOW_720P_FALLBACK=true : un refus de résolution sur la 1re partie relance en 720p et impose le 720p aux parties suivantes", async () => {
    ENV.allow720pFallback = "true";
    const h = harness();
    const starts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (body.response_format?.resolution === "360p") {
          return new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Invalid resolution: 360p" } }), { status: 400, headers: { "content-type": "application/json" } });
        }
        starts.push(body);
        return json({ id: `v1_seg${starts.length}`, status: "in_progress" });
      }
      polls += 1;
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${starts.length}`) }] }] });
    }));
    for (let i = 0; i < 12 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();
    expect(starts.length).toBe(2);
    expect(starts.every((body) => (body.response_format as { resolution: string }).resolution === "720p")).toBe(true);
    expect(h.state().videoResolution).toBe("720p");
    expect(h.state().resolutionFallbackUsed).toBe(true);
    expect(h.state().segments.every((segment) => segment.resolution === "720p")).toBe(true);
    expect(vi.mocked(assembleLongVideo).mock.calls[0][2]).toMatchObject({ resolution: "720p" });
    expect(h.deps.saveCompletedMedia).toHaveBeenCalledTimes(1);
    expect(h.deps.failJob).not.toHaveBeenCalled();
  });

  it("un échec de contenu n’entraîne pas de repli en 720p", async () => {
    const h = harness();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Request blocked by SAFETY filters" } }), { status: 400, headers: { "content-type": "application/json" } })));
    await h.tick();
    expect(h.deps.failJob).toHaveBeenCalledTimes(1);
    expect(h.state().resolutionFallbackUsed).toBeFalsy();
  });

  it("45 s, épisode à 7 scènes titrées : chaque partie ne reçoit que ses propres scènes, style partagé conservé", async () => {
    const script = [
      "Réaliste 3D cinématique, style Unreal Engine, forêt tropicale brumeuse.",
      "",
      "INTRODUCTION : Le groupe marche dans la forêt.",
      "",
      "DÉCOUVERTE : KAM apparaît dans la clairière.",
      "",
      "RÉACTION : Les jeunes crient et s’enfuient.",
      "",
      "CONTACT : KAM s’agenouille devant Focus.",
      "",
      "ÉVANOUISSEMENT : Focus s’évanouit dans les bras de KAM.",
      "",
      "FUITE : Les autres remontent dans leur voiture et démarrent.",
      "",
      "POURSUITE : KAM regarde la voiture disparaître.",
      "",
      "STYLE VISUEL : Réaliste simple, rythme cinématographique lent.",
    ].join("\n");
    const h = harness(initialLongVideoState(45), {
      requestPayload: JSON.stringify({ prompt: script, durationSeconds: 45, reservedCredits: 750, longVideo: initialLongVideoState(45) }),
    });
    const starts: Record<string, unknown>[] = [];
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts.push(JSON.parse(String(init.body)));
        return json({ id: `v1_seg${starts.length}`, status: "in_progress" });
      }
      polls += 1;
      if (polls % 2 === 1) return json({ status: "in_progress" });
      return json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video(`s${starts.length}`) }] }] });
    }));

    for (let i = 0; i < 14 && h.deps.saveCompletedMedia.mock.calls.length === 0; i += 1) await h.tick();

    expect(starts).toHaveLength(3);
    const textOf = (body: Record<string, unknown>) => typeof body.input === "string"
      ? body.input
      : ((body.input as { text?: string }[]).find((part) => typeof part.text === "string")?.text ?? "");
    const texts = starts.map(textOf);
    expect(texts[0]).toContain("INTRODUCTION :");
    expect(texts[0]).toContain("DÉCOUVERTE :");
    expect(texts[0]).not.toContain("FUITE :");
    expect(texts[0]).not.toContain("POURSUITE :");
    expect(texts[1]).toContain("RÉACTION :");
    expect(texts[1]).toContain("CONTACT :");
    expect(texts[1]).toContain("ÉVANOUISSEMENT :");
    expect(texts[1]).not.toContain("INTRODUCTION :");
    expect(texts[1]).not.toContain("FUITE :");
    expect(texts[1]).toContain("Depict ONLY the scenes below");
    expect(texts[2]).toContain("FUITE :");
    expect(texts[2]).toContain("POURSUITE :");
    expect(texts[2]).not.toContain("INTRODUCTION :");
    expect(texts[2]).not.toContain("DÉCOUVERTE :");
    for (const text of texts) {
      expect(text).toContain("Réaliste 3D cinématique, style Unreal Engine");
      expect(text).toContain("STYLE VISUEL :");
      expect(text).toContain("Character and visual continuity lock");
      expect(text).not.toContain("This part covers seconds");
    }
    expect(texts[1]).toContain("KAM s’agenouille");
    expect(h.state().characterBible).toContain("Réaliste 3D cinématique");
    expect(h.deps.saveCompletedMedia).toHaveBeenCalledTimes(1);
  });
});
