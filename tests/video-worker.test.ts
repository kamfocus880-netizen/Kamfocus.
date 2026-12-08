import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(),
  refundCreditsForJob: vi.fn(),
}));
vi.mock("../server/_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));
vi.mock("../server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/storage")>()),
  storagePut: vi.fn(),
  storageGetSignedUrl: vi.fn(),
}));

import { getDb, refundCreditsForJob } from "../server/db";
import { notifyOwner } from "../server/_core/notification";
import { StorageUnavailableError, storagePut } from "../server/storage";
import { ENV } from "../server/_core/env";
import { generationJobs, projects } from "../drizzle/schema";
import { processClaimedJob } from "../server/services/media-service";
import { REFUND_PENDING_PREFIX } from "../server/services/video-job-policy";

type Job = typeof generationJobs.$inferSelect;
type Project = typeof projects.$inferSelect;
type Update = { table: unknown; values: Record<string, unknown> };
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const originalKey = ENV.geminiApiKey;
const originalResolution = ENV.videoResolution;
const originalAllow720p = ENV.allow720pFallback;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(project: Partial<Project> = {}) {
  const updates: Update[] = [];
  const row: Project = {
    id: "11111111-1111-4111-8111-111111111111", userId: 7, kind: "video", title: "t", prompt: "Une scène", provider: "google-gemini",
    model: "gemini-omni-1.2-flash", status: "processing", mediaKey: null, fingerprint: "f".repeat(32), creditsSpent: 200,
    metadata: null, createdAt: new Date(), updatedAt: new Date(), ...project,
  };
  const db: Record<string, unknown> = {
    select: () => {
      const chain: Record<string, unknown> = {
        from: () => chain, where: () => chain, limit: () => chain,
        then: (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve([row]).then(resolve, reject),
      };
      return chain;
    },
    update: (table: unknown) => ({ set: (values: Record<string, unknown>) => { updates.push({ table, values }); return { where: () => Promise.resolve() }; } }),
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
  vi.mocked(getDb).mockResolvedValue(db as never);
  return { updates, jobUpdates: () => updates.filter((u) => u.table === generationJobs).map((u) => u.values) };
}

function job(overrides: Partial<Job> = {}, request: Record<string, unknown> = {}): Job {
  return {
    id: "22222222-2222-4222-8222-222222222222", projectId: "11111111-1111-4111-8111-111111111111", userId: 7,
    providerJobId: "v1_abc", status: "processing", attempts: 0, nextAttemptAt: new Date(), lockedUntil: new Date(Date.now() + 600_000),
    requestPayload: JSON.stringify({ prompt: "Une scène", durationSeconds: 8, reservedCredits: 200, ...request }),
    lastError: null, progressPercent: 20, progressLabel: "x", createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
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

describe("worker vidéo Gemini Omni Flash", () => {
  it("démarre avec la durée par défaut, mémorise l’identifiant, l’heure de départ et l’URI de création", async () => {
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async () => json({
      id: "v1_new", status: "in_progress",
      steps: [{ type: "model_output", content: [{ type: "video", uri: "https://generativelanguage.googleapis.com/v1beta/files/gen42:download?alt=media" }] }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const payload = JSON.stringify({ prompt: "Une scène", reservedCredits: 200 });
    await processClaimedJob(job({ providerJobId: null, requestPayload: payload }));

    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).response_format.duration).toBe("8s");
    const saved = jobUpdates().find((values) => values.providerJobId === "v1_new");
    expect(saved).toBeDefined();
    const stored = JSON.parse(String(saved?.requestPayload));
    expect(stored).toMatchObject({ prompt: "Une scène", reservedCredits: 200, providerVideoUri: "files/gen42" });
    expect(Date.parse(stored.providerStartedAt)).toBeGreaterThan(Date.now() - 5_000);
    expect(saved).toMatchObject({ status: "retry_wait", lockedUntil: null });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("un 429 au démarrage planifie un nouveau départ sans rembourser ni échouer", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => new Response("quota", { status: 429, headers: { "retry-after": "5" } })));
    await processClaimedJob(job({ providerJobId: null, requestPayload: JSON.stringify({ prompt: "Une scène", reservedCredits: 200 }) }));
    const retry = jobUpdates().at(-1)!;
    expect(retry).toMatchObject({ providerJobId: null, status: "retry_wait", attempts: 1, lockedUntil: null });
    expect((retry.nextAttemptAt as Date).getTime()).toBeGreaterThanOrEqual(Date.now() + 55_000);
    expect(notifyOwner).toHaveBeenCalledTimes(1);
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("garde l’interaction et attend quand Google annonce « queued »", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "queued" })));
    await processClaimedJob(job());
    expect(jobUpdates().at(-1)).toMatchObject({ status: "retry_wait", lockedUntil: null });
    expect(jobUpdates().some((values) => "providerJobId" in values)).toBe(false);
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("quota asynchrone : relance une nouvelle interaction avec attente, sans rembourser", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "failed", errors: [{ code: "RESOURCE_EXHAUSTED" }] })));
    await processClaimedJob(job({ attempts: 1 }, { providerStartedAt: new Date().toISOString(), providerVideoUri: "files/old" }));
    const retry = jobUpdates().at(-1)!;
    expect(retry).toMatchObject({ providerJobId: null, status: "retry_wait", attempts: 2, lockedUntil: null });
    expect((retry.nextAttemptAt as Date).getTime()).toBeGreaterThanOrEqual(Date.now() + 119_000);
    const cleaned = JSON.parse(String(retry.requestPayload));
    expect(cleaned).not.toHaveProperty("providerVideoUri");
    expect(cleaned).not.toHaveProperty("providerStartedAt");
    expect(cleaned).toMatchObject({ reservedCredits: 200, durationSeconds: 8 });
    expect(notifyOwner).toHaveBeenCalledTimes(1);
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("erreur temporaire : relance ; épuisement des tentatives : échec et remboursement", async () => {
    const first = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "failed", errors: [{ code: "UNAVAILABLE" }] })));
    await processClaimedJob(job());
    expect(first.jobUpdates().at(-1)).toMatchObject({ providerJobId: null, status: "retry_wait", attempts: 1 });
    expect(refundCreditsForJob).not.toHaveBeenCalled();

    const last = setup();
    await processClaimedJob(job({ attempts: 5 }));
    expect(refundCreditsForJob).toHaveBeenCalledWith(7, "22222222-2222-4222-8222-222222222222", "11111111-1111-4111-8111-111111111111", 200);
    expect(last.jobUpdates().at(-1)).toMatchObject({ status: "failed", lockedUntil: null });
  });

  it("erreur définitive (argument invalide) : échec immédiat et remboursement", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "failed", errors: [{ code: "INVALID_ARGUMENT" }] })));
    await processClaimedJob(job());
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "failed" });
  });

  it("le délai maximal part du démarrage de l’interaction courante, pas de la création du travail", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "in_progress" })));
    const old = new Date(Date.now() - 31 * 60_000);

    const retried = setup();
    await processClaimedJob(job({ createdAt: old }, { providerStartedAt: new Date(Date.now() - 60_000).toISOString() }));
    expect(retried.jobUpdates().at(-1)).toMatchObject({ status: "retry_wait" });
    expect(refundCreditsForJob).not.toHaveBeenCalled();

    const expired = setup();
    await processClaimedJob(job({ createdAt: old }, { providerStartedAt: old.toISOString() }));
    expect(expired.jobUpdates().at(-1)).toMatchObject({ status: "failed" });
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
  });
});

describe("échec de remboursement", () => {
  it("ne laisse pas le travail verrouillé en « processing » et reprend le remboursement ensuite", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "failed", errors: [{ code: "INVALID_ARGUMENT" }] })));
    vi.mocked(refundCreditsForJob).mockRejectedValueOnce(new Error("db down"));

    await processClaimedJob(job());
    const parked = jobUpdates().at(-1)!;
    expect(parked).toMatchObject({ status: "retry_wait", lockedUntil: null });
    expect(String(parked.lastError).startsWith(REFUND_PENDING_PREFIX)).toBe(true);
    expect((parked.nextAttemptAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(jobUpdates().some((values) => values.status === "failed")).toBe(false);

    // Next worker pass: the marker triggers the refund again, without calling Google.
    const fetchAgain = vi.fn<MockFetch>();
    vi.stubGlobal("fetch", fetchAgain);
    const second = setup();
    await processClaimedJob(job({ lastError: String(parked.lastError), status: "retry_wait" }));
    expect(fetchAgain).not.toHaveBeenCalled();
    expect(refundCreditsForJob).toHaveBeenCalledTimes(2);
    expect(second.jobUpdates().at(-1)).toMatchObject({ status: "failed", lastError: expect.not.stringContaining(REFUND_PENDING_PREFIX) });
  });
  it("panne du stockage après un rendu terminé : réessaie la récupération au lieu de perdre la vidéo payée", async () => {
    const { jobUpdates } = setup();
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(32)]).toString("base64");
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      id: "v1_abc", status: "completed",
      steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: mp4 }] }],
    })));
    vi.mocked(storagePut).mockRejectedValue(new StorageUnavailableError("La conservation des médias n’est pas disponible."));
    await processClaimedJob(job({ attempts: 0 }));
    expect(jobUpdates().at(-1)).toMatchObject({ status: "retry_wait", attempts: 1, lockedUntil: null });
    expect(jobUpdates().some((values) => values.status === "failed")).toBe(false);
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("panne du stockage répétée jusqu’à la limite : échec avec remboursement et motif lisible", async () => {
    const { jobUpdates } = setup();
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(32)]).toString("base64");
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      id: "v1_abc", status: "completed",
      steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: mp4 }] }],
    })));
    vi.mocked(storagePut).mockRejectedValue(new StorageUnavailableError("La conservation des médias n’est pas disponible."));
    await processClaimedJob(job({ attempts: 5 }));
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "failed", lastError: "La conservation des médias n’est pas disponible." });
  });
});

describe("nouvelle tentative après un refus de résolution 360p (crédits inchangés, 720p désactivé par défaut)", () => {
  it("par défaut, au démarrage, un refus de résolution 360p relance immédiatement en 360p, une seule fois", async () => {
    ENV.allow720pFallback = "";
    const { jobUpdates } = setup();
    let starts = 0;
    const fetchMock = vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        starts += 1;
        const body = JSON.parse(String(init.body));
        expect(body.response_format?.resolution).toBe("360p");
        if (starts === 1) return json({ error: { status: "INVALID_ARGUMENT", message: "Invalid value for field resolution: 360p" } }, 400);
        return json({ id: "v1_retry360", status: "in_progress" });
      }
      return json({ status: "in_progress" });
    });
    vi.stubGlobal("fetch", fetchMock);
    await processClaimedJob(job({ providerJobId: null }, { reservedCredits: 300, durationSeconds: 8 }));
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === "POST");
    expect(posts).toHaveLength(2);
    const saved = jobUpdates().find((values) => values.providerJobId === "v1_retry360");
    expect(saved).toBeDefined();
    expect(JSON.parse(String(saved?.requestPayload))).toMatchObject({
      reservedCredits: 300,
      videoResolution: "360p",
      resolutionFallbackUsed: true,
    });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("par défaut, un échec asynchrone lié à la résolution relance le même travail en 360p, sans nouvelle réservation", async () => {
    ENV.allow720pFallback = "";
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      id: "v1_abc",
      status: "failed",
      errors: [{ code: "INVALID_ARGUMENT", message: "Unsupported resolution 360p" }],
    })));
    await processClaimedJob(job({}, { reservedCredits: 300, durationSeconds: 8 }));
    const retry = jobUpdates().at(-1)!;
    expect(retry).toMatchObject({ providerJobId: null, status: "retry_wait" });
    expect(retry.attempts ?? 0).toBe(0);
    expect(JSON.parse(String(retry.requestPayload))).toMatchObject({
      reservedCredits: 300,
      videoResolution: "360p",
      resolutionFallbackUsed: true,
    });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("par défaut, si la nouvelle tentative 360p échoue encore pour la résolution, échec avec remboursement intégral", async () => {
    ENV.allow720pFallback = "";
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async () => json({
      id: "v1_abc",
      status: "failed",
      errors: [{ code: "INVALID_ARGUMENT", message: "Unsupported resolution 360p" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    await processClaimedJob(job({}, { reservedCredits: 300, durationSeconds: 8, videoResolution: "360p", resolutionFallbackUsed: true }));
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(0);
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    expect(refundCreditsForJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), 300);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "failed" });
  });

  it("KAM_FOCUS_ALLOW_720P_FALLBACK=true : au démarrage, un refus de résolution 360p relance en 720p, une seule fois", async () => {
    ENV.allow720pFallback = "true";
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async (_input, init) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (body.response_format?.resolution === "360p") {
          return json({ error: { status: "INVALID_ARGUMENT", message: "Invalid value for field resolution: 360p" } }, 400);
        }
        return json({ id: "v1_720", status: "in_progress" });
      }
      return json({ status: "in_progress" });
    });
    vi.stubGlobal("fetch", fetchMock);
    await processClaimedJob(job({ providerJobId: null }, { reservedCredits: 300, durationSeconds: 8 }));
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(JSON.parse(String(posts[0][1]?.body)).response_format.resolution).toBe("360p");
    expect(JSON.parse(String(posts[1][1]?.body)).response_format.resolution).toBe("720p");
    const saved = jobUpdates().find((values) => values.providerJobId === "v1_720");
    expect(saved).toBeDefined();
    expect(JSON.parse(String(saved?.requestPayload))).toMatchObject({
      reservedCredits: 300,
      videoResolution: "720p",
      resolutionFallbackUsed: true,
    });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("un échec de sécurité au démarrage n’est jamais retenté", async () => {
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async () => json({ error: { status: "INVALID_ARGUMENT", message: "Request blocked by SAFETY policy" } }, 400));
    vi.stubGlobal("fetch", fetchMock);
    await processClaimedJob(job({ providerJobId: null }, { reservedCredits: 300 }));
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(1);
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "failed" });
  });

  it("un INVALID_ARGUMENT générique (sans mention de résolution) échoue sans nouvelle tentative de résolution", async () => {
    const { jobUpdates } = setup();
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({ id: "v1_abc", status: "failed", errors: [{ code: "INVALID_ARGUMENT" }] })));
    await processClaimedJob(job({}, { reservedCredits: 300 }));
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "failed" });
  });

  it("KAM_FOCUS_VIDEO_RESOLUTION=720p envoie directement du 720p, sans essai 360p", async () => {
    ENV.videoResolution = "720p";
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async () => json({ id: "v1_forced", status: "in_progress" }));
    vi.stubGlobal("fetch", fetchMock);
    await processClaimedJob(job({ providerJobId: null }, { reservedCredits: 300 }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).response_format.resolution).toBe("720p");
    const saved = jobUpdates().find((values) => values.providerJobId === "v1_forced");
    expect(JSON.parse(String(saved?.requestPayload)).videoResolution).toBe("720p");
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });
});
