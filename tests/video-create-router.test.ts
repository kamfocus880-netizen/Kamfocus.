import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(),
  getWalletSummary: vi.fn(),
  createProjectAndJob: vi.fn(),
}));
vi.mock("../server/services/video-source", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/services/video-source")>()),
  prepareVideoSource: vi.fn(),
  storeVideoSource: vi.fn(async () => ({ key: "video-source/7/job/clip.mp4" })),
}));
vi.mock("../server/services/video-references", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/services/video-references")>()),
  validateVideoReferences: vi.fn(async () => undefined),
  storeVideoReferences: vi.fn(async () => [{ kind: "suggested", id: "rikole" }]),
}));

import { createProjectAndJob, getWalletSummary } from "../server/db";
import { prepareVideoSource } from "../server/services/video-source";
import { ENV } from "../server/_core/env";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE } from "../shared/video-source";

const originalKey = ENV.geminiApiKey;
const context = (): TrpcContext => ({
  user: { id: 7, openId: "u", name: null, email: null, phone: null, loginMethod: "email", role: "user", createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"],
  authSessionId: null, isVerified: true, email: "member@example.com", phoneVerified: false,
  req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
});
const input = (durationSeconds: 8 | 10 | 12 | 15 | 30 | 120) => ({
  prompt: "Le personnage entre et salue.",
  durationSeconds,
  references: [{ kind: "suggested" as const, id: "rikole" as const }],
  sourceVideo: { contentType: "video/mp4" as const, dataBase64: "AAAAAAAA" },
  sourceConsent: true,
});

beforeEach(() => {
  vi.clearAllMocks();
  ENV.geminiApiKey = "unit-test-key-never-sent-to-network";
  vi.mocked(getWalletSummary).mockResolvedValue({ balanceCredits: 10_000 } as never);
  vi.mocked(prepareVideoSource).mockResolvedValue({ data: Buffer.from("clip"), contentType: "video/mp4", durationSeconds: 11.2 });
});
afterEach(() => { ENV.geminiApiKey = originalKey; });

describe("media.createVideo avec clip source", () => {
  it.each([8, 10] as const)("refuse %s s pour un clip de 11,2 s avant toute réservation de crédits", async (duration) => {
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo(input(duration))).rejects.toMatchObject({ code: "BAD_REQUEST", message: VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE });
    expect(createProjectAndJob).not.toHaveBeenCalled();
  });

  it("accepte 12 s et réserve alors 450 crédits (300 pour 8 s, proportionnel)", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo(input(12))).resolves.toMatchObject({ jobId: expect.any(String), projectId: expect.any(String) });
    expect(createProjectAndJob).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createProjectAndJob).mock.calls[0][0]).toMatchObject({ kind: "video", provider: "google-gemini", model: "gemini-omni-1.2-flash", creditCost: 450 });
  });

  it("vérifie le solde avant de préparer le clip", async () => {
    vi.mocked(getWalletSummary).mockResolvedValue({ balanceCredits: 10 } as never);
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo(input(12))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(prepareVideoSource).not.toHaveBeenCalled();
    expect(createProjectAndJob).not.toHaveBeenCalled();
  });
});

describe("media.createVideo — vidéos longues (jusqu’à 2 minutes)", () => {
  it("accepte 120 s sans clip source et réserve 4 500 crédits en une seule fois", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo({ prompt: "Un lever de soleil sur les dunes.", durationSeconds: 120 })).resolves.toMatchObject({ jobId: expect.any(String) });
    expect(createProjectAndJob).toHaveBeenCalledTimes(1);
    const args = vi.mocked(createProjectAndJob).mock.calls[0][0];
    expect(args).toMatchObject({ kind: "video", creditCost: 4_500 });
    expect(JSON.parse(args.requestPayload)).toMatchObject({ durationSeconds: 120, reservedCredits: 4_500 });
  });

  it("refuse une vidéo longue avec un clip source avant toute préparation ou réservation", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo(input(30))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prepareVideoSource).not.toHaveBeenCalled();
    expect(createProjectAndJob).not.toHaveBeenCalled();
  });

  it("refuse une durée non proposée (100 s)", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.media.createVideo({ prompt: "Une scène simple.", durationSeconds: 100 as never })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(createProjectAndJob).not.toHaveBeenCalled();
  });
});

describe("media.createVideo — durée automatique (sans durationSeconds)", () => {
  const callerFor = () => appRouter.createCaller(context());

  it("dérive 8 s (300 crédits) d’un prompt court et l’inscrit dans la demande", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    await expect(callerFor().media.createVideo({ prompt: "Un lever de soleil sur les dunes." })).resolves.toMatchObject({ jobId: expect.any(String) });
    const args = vi.mocked(createProjectAndJob).mock.calls[0][0];
    expect(args).toMatchObject({ kind: "video", creditCost: 300 });
    expect(JSON.parse(args.requestPayload)).toMatchObject({ durationSeconds: 8, reservedCredits: 300 });
  });

  it("dérive 30 s (1 125 crédits) d’un prompt à quatre séquences", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    await callerFor().media.createVideo({ prompt: "Un homme entre, puis il s’assoit, ensuite il mange, enfin il part." });
    const args = vi.mocked(createProjectAndJob).mock.calls[0][0];
    expect(args).toMatchObject({ creditCost: 1_125 });
    expect(JSON.parse(args.requestPayload)).toMatchObject({ durationSeconds: 30 });
  });

  it("suit la durée écrite dans le prompt (2 minutes → 120 s, 4 500 crédits)", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    await callerFor().media.createVideo({ prompt: "Un documentaire de 2 minutes sur le fleuve Chari." });
    const args = vi.mocked(createProjectAndJob).mock.calls[0][0];
    expect(args).toMatchObject({ creditCost: 4_500 });
    expect(JSON.parse(args.requestPayload)).toMatchObject({ durationSeconds: 120 });
  });

  it("refuse avant toute réservation si le solde ne couvre pas la durée automatique", async () => {
    vi.mocked(getWalletSummary).mockResolvedValue({ balanceCredits: 400 } as never);
    await expect(callerFor().media.createVideo({ prompt: "Un documentaire de 2 minutes sur le fleuve Chari." })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(createProjectAndJob).not.toHaveBeenCalled();
  });

  it("avec un clip source de 11,2 s : durée relevée à 12 s (450 crédits) au lieu d’être refusée", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    const { durationSeconds: _ignored, ...withoutDuration } = input(12);
    await expect(callerFor().media.createVideo(withoutDuration)).resolves.toMatchObject({ jobId: expect.any(String) });
    const args = vi.mocked(createProjectAndJob).mock.calls[0][0];
    expect(args).toMatchObject({ creditCost: 450 });
    expect(JSON.parse(args.requestPayload)).toMatchObject({ durationSeconds: 12 });
  });

  it("avec un clip source, un prompt de 2 minutes reste limité à 15 s (563 crédits)", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    const { durationSeconds: _ignored, ...withoutDuration } = input(12);
    await callerFor().media.createVideo({ ...withoutDuration, prompt: "Une vidéo de 2 minutes : le personnage entre et salue." });
    expect(vi.mocked(createProjectAndJob).mock.calls[0][0]).toMatchObject({ creditCost: 563 });
  });

  it("reste compatible avec un client qui envoie encore durationSeconds", async () => {
    vi.mocked(createProjectAndJob).mockResolvedValue(undefined);
    await callerFor().media.createVideo({ prompt: "Un chat.", durationSeconds: 45 });
    expect(vi.mocked(createProjectAndJob).mock.calls[0][0]).toMatchObject({ creditCost: 1_688 });
  });
});
