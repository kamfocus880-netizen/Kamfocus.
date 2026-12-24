import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(),
  refundCreditsForJob: vi.fn(),
}));
vi.mock("../server/_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));
vi.mock("../server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/storage")>()),
  storagePut: vi.fn(async (key: string) => ({ key, url: `https://cdn.example/${key}` })),
  storageGetSignedUrl: vi.fn(),
}));

import { getDb, refundCreditsForJob } from "../server/db";
import { ENV } from "../server/_core/env";
import { generationJobs, projects } from "../drizzle/schema";
import { processClaimedJob } from "../server/services/media-service";
import {
  VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE,
  fallbackSafeVideoPrompt,
  rewriteVideoPromptForSafety,
} from "../server/services/video-prompt-safety";
import { classifyJobFailure } from "../shared/job-failure";

type Job = typeof generationJobs.$inferSelect;
type Project = typeof projects.$inferSelect;
type Update = { table: unknown; values: Record<string, unknown> };
type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const originalKey = ENV.geminiApiKey;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(project: Partial<Project> = {}) {
  const updates: Update[] = [];
  const row: Project = {
    id: "11111111-1111-4111-8111-111111111111",
    userId: 7,
    kind: "video",
    title: "t",
    prompt: "Une scène",
    provider: "google-gemini",
    model: "gemini-omni-1.2-flash",
    status: "processing",
    mediaKey: null,
    fingerprint: "f".repeat(32),
    creditsSpent: 300,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...project,
  };
  const db: Record<string, unknown> = {
    select: () => {
      const chain: Record<string, unknown> = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        then: (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) =>
          Promise.resolve([row]).then(resolve, reject),
      };
      return chain;
    },
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => {
        updates.push({ table, values });
        return { where: () => Promise.resolve() };
      },
    }),
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
  vi.mocked(getDb).mockResolvedValue(db as never);
  return {
    updates,
    jobUpdates: () => updates.filter((u) => u.table === generationJobs).map((u) => u.values),
  };
}

function makeJob(overrides: Partial<Job> = {}, request: Record<string, unknown> = {}): Job {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    projectId: "11111111-1111-4111-8111-111111111111",
    userId: 7,
    providerJobId: "v1_blocked_1",
    status: "processing",
    attempts: 0,
    nextAttemptAt: new Date(),
    lockedUntil: new Date(Date.now() + 600_000),
    requestPayload: JSON.stringify({
      prompt: "Le Joker affronte Broly dans une ville la nuit sous la pluie",
      durationSeconds: 8,
      reservedCredits: 300,
      ...request,
    }),
    lastError: null,
    progressPercent: 25,
    progressLabel: "Votre vidéo se prépare.",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  ENV.geminiApiKey = "unit-test-key-never-sent-to-network";
});

afterEach(() => {
  vi.unstubAllGlobals();
  ENV.geminiApiKey = originalKey;
});

describe("Adaptation automatique de prompt vidéo bloqué par sécurité", () => {
  it("fallbackSafeVideoPrompt remplace les noms protégés et les personnalités réelles en français et en arabe", () => {
    const fr = fallbackSafeVideoPrompt("Le Joker affronte Broly dans une rue sombre sous la pluie");
    expect(fr.toLowerCase()).not.toContain("joker");
    expect(fr.toLowerCase()).not.toContain("broly");
    expect(fr).toContain("manteau violet");
    expect(fr).toContain("énergie verte");

    const leader = fallbackSafeVideoPrompt("Le président Zakaria marche devant le palais au coucher du soleil");
    expect(leader.toLowerCase()).not.toContain("zakaria");
    expect(leader).toContain("dirigeant fictif");

    const ar = fallbackSafeVideoPrompt("الجوكر يواجه برولي في مدينة ليلية تحت المطر");
    expect(ar).not.toContain("الجوكر");
    expect(ar).not.toContain("برولي");
  });

  it("rewriteVideoPromptForSafety utilise Gemini text et nettoie les éventuelles balises", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      candidates: [{
        content: {
          parts: [{
            text: "```\nUn prestidigitateur excentrique en manteau violet fait face à un guerrier colossal entouré d'éclairs verts sous une pluie nocturne cinématographique.\n```",
          }],
        },
      }],
    })));

    const result = await rewriteVideoPromptForSafety("Le Joker affronte Broly sous la pluie la nuit");
    expect(result.usedModel).toBe(true);
    expect(result.prompt).not.toContain("```");
    expect(result.prompt.toLowerCase()).not.toContain("joker");
    expect(result.prompt.toLowerCase()).not.toContain("broly");
  });

  it("rewriteVideoPromptForSafety bascule proprement sur le repli déterministe si Gemini text échoue", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => new Response("server error", { status: 503 })));
    const result = await rewriteVideoPromptForSafety("Le Joker affronte Broly sous la pluie");
    expect(result.usedModel).toBe(false);
    expect(result.prompt.toLowerCase()).not.toContain("joker");
    expect(result.prompt.toLowerCase()).not.toContain("broly");
  });

  it("prompt normal non bloqué : démarre et réussit sans aucun appel à generateContent", async () => {
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async (input) => {
      const url = String(input);
      if (url.includes("/interactions/v1_ok")) {
        return json({
          id: "v1_ok",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "video", data: Buffer.from("mp4-bytes").toString("base64"), mime_type: "video/mp4" }] }],
        });
      }
      return json({ id: "v1_ok", status: "in_progress" });
    });
    vi.stubGlobal("fetch", fetchMock);

    await processClaimedJob(makeJob({ providerJobId: null }, { prompt: "Un vieux pêcheur sur une pirogue au lever du soleil" }));
    await processClaimedJob(makeJob({ providerJobId: "v1_ok" }, { prompt: "Un vieux pêcheur sur une pirogue au lever du soleil" }));

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes(":generateContent"))).toBe(false);
    expect(jobUpdates().at(-1)).toMatchObject({ status: "completed" });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("content_blocked à l’essai 1 : réécrit le prompt et relance une seule fois, puis réussit", async () => {
    const { jobUpdates } = setup();
    const rewrittenText = "Un prestidigitateur excentrique en manteau violet fait face à un colosse entouré d'éclairs verts dans une rue pluvieuse la nuit.";
    const fetchMock = vi.fn<MockFetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/interactions/v1_blocked_1")) {
        return json({
          id: "v1_blocked_1",
          status: "failed",
          errors: [{ code: "content_blocked", message: "Input blocked by Google safety policy" }],
        });
      }
      if (url.includes(":generateContent")) {
        return json({ candidates: [{ content: { parts: [{ text: rewrittenText }] } }] });
      }
      if (url.endsWith("/interactions") && init?.method === "POST") {
        return json({ id: "v1_retry_ok", status: "in_progress" });
      }
      if (url.includes("/interactions/v1_retry_ok")) {
        return json({
          id: "v1_retry_ok",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "video", data: Buffer.from("mp4-ok").toString("base64"), mime_type: "video/mp4" }] }],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    // Tick 1: poll gets content_blocked -> rewrites and schedules retry_wait
    await processClaimedJob(makeJob());
    const scheduled = jobUpdates().at(-1)!;
    expect(scheduled).toMatchObject({
      providerJobId: null,
      status: "retry_wait",
      lockedUntil: null,
    });
    const retryPayload = JSON.parse(String(scheduled.requestPayload));
    expect(retryPayload.safetyPromptRewritten).toBe(true);
    expect(retryPayload.prompt).toBe(rewrittenText);
    expect(retryPayload.originalPrompt).toContain("Joker");
    expect(refundCreditsForJob).not.toHaveBeenCalled();

    // Tick 2: worker starts new interaction with rewritten prompt
    await processClaimedJob(makeJob({ providerJobId: null, requestPayload: String(scheduled.requestPayload) }));
    const startPost = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/interactions") && init?.method === "POST");
    expect(startPost).toBeDefined();
    const sentBody = JSON.parse(String(startPost![1]?.body));
    expect(String(sentBody.input).toLowerCase()).not.toContain("joker");
    expect(String(sentBody.input).toLowerCase()).not.toContain("broly");
    expect(String(sentBody.input)).toContain("prestidigitateur");

    // Tick 3: poll completes with video
    await processClaimedJob(makeJob({ providerJobId: "v1_retry_ok", requestPayload: String(scheduled.requestPayload) }));
    expect(jobUpdates().at(-1)).toMatchObject({ status: "completed" });
    expect(refundCreditsForJob).not.toHaveBeenCalled();
  });

  it("content_blocked aussi après réécriture : échoue proprement sans boucle infinie et rembourse", async () => {
    const { jobUpdates } = setup();
    const fetchMock = vi.fn<MockFetch>(async () => json({
      id: "v1_retry_blocked",
      status: "failed",
      errors: [{ code: "content_blocked", message: "Input blocked again" }],
    }));
    vi.stubGlobal("fetch", fetchMock);

    await processClaimedJob(makeJob(
      { providerJobId: "v1_retry_blocked" },
      { safetyPromptRewritten: true, originalPrompt: "Le Joker affronte Broly" },
    ));

    // Must NOT call Gemini text rewrite again
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes(":generateContent"))).toBe(false);
    expect(refundCreditsForJob).toHaveBeenCalledTimes(1);
    const failed = jobUpdates().at(-1)!;
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed.lastError).toBe(VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE);
    expect(classifyJobFailure(String(failed.lastError))).toBe("content");
  });
});
