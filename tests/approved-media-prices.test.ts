import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import {
  CREDIT_PACK_CREDITS,
  CREDIT_PACK_XAF,
  MUSIC_PRICE_CREDITS,
  PRICING_VERSION,
  VIDEO_PRICE_CREDITS,
} from "../shared/pricing";

const mocks = vi.hoisted(() => ({
  env: {
    cookieSecret: "",
    databaseUrl: "",
    isProduction: false,
    mediaWorkerEnabled: true,
    huggingFaceToken: "test-hf-token",
    geminiApiKey: "test-gemini-key",
    sessionJwtSecret: "",
    phoneIndexSecret: "",
    adminEmails: "",
    supabaseUrl: "",
    supabasePublishableKey: "",
    adminPhones: "",
    webauthnRpId: "",
    webauthnOrigins: [] as string[],
    appVersion: "test",
  },
  createProjectAndJob: vi.fn(),
  getUserJob: vi.fn(),
  put: vi.fn(),
  wallet: vi.fn(),
  prepareSource: vi.fn(),
  storeSource: vi.fn(),
  validatePhotoReferences: vi.fn(),
  storePhotoReferences: vi.fn(),
}));

vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));
vi.mock("../server/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/db")>();
  return { ...actual, createProjectAndJob: mocks.createProjectAndJob, getUserJob: mocks.getUserJob, getWalletSummary: mocks.wallet };
});
vi.mock("../server/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/storage")>();
  return { ...actual, storagePut: mocks.put };
});
vi.mock("../server/services/video-source", () => ({ prepareVideoSource: mocks.prepareSource, storeVideoSource: mocks.storeSource, loadVideoSource: vi.fn() }));
vi.mock("../server/services/photo-edit", () => ({
  validatePhotoEditReferences: mocks.validatePhotoReferences,
  storePhotoEditReferences: mocks.storePhotoReferences,
  loadPhotoEditImages: vi.fn(),
  preparePhotoEditInput: vi.fn(),
}));

function makeContext(verified = true): TrpcContext {
  return {
    user: {
      id: 37,
      openId: "mock-only-user",
      name: null,
      email: null,
      phone: null,
      loginMethod: "manual",
      role: "user",
      createdAt: new Date(0),
      updatedAt: new Date(0),
      lastSignedIn: new Date(0),
    } as TrpcContext["user"],
    authSessionId: null,
    isVerified: verified,
    email: verified ? "member@example.com" : null,
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

beforeEach(() => {
  mocks.env.huggingFaceToken = "test-hf-token";
  mocks.env.geminiApiKey = "test-gemini-key";
  // This value exists only in the mocked test ENV; the preview configuration is untouched.
  mocks.env.mediaWorkerEnabled = false;
  mocks.createProjectAndJob.mockReset().mockResolvedValue(undefined);
  mocks.getUserJob.mockReset().mockResolvedValue(null);
  mocks.put.mockReset();
  mocks.wallet.mockReset().mockResolvedValue({ balanceCredits: 10_000 });
  mocks.prepareSource.mockReset().mockResolvedValue({ data: Buffer.from("test-video"), contentType: "video/mp4", durationSeconds: 4 });
  mocks.storeSource.mockReset().mockImplementation(async (userId: number, jobId: string) => ({ key: `kam-focus/video-source/${userId}/${jobId}/test.mp4` }));
  mocks.validatePhotoReferences.mockReset().mockResolvedValue(undefined);
  mocks.storePhotoReferences.mockReset().mockImplementation(async (userId: number, jobId: string, references: { kind: string }[]) => references.map((_, index) => ({ kind: "upload", key: `kam-focus/photo-edit/${userId}/${jobId}/photo-${index}.jpg` })));
});

describe("approved media prices (mocked tRPC and database)", () => {
  it("returns approved media prices, credit-pack terms, and pricing version from availability", async () => {
    const availability = await appRouter.createCaller(makeContext()).providers.availability();
    expect(availability).toMatchObject({
      video: true,
      music: true,
      videoPriceCredits: VIDEO_PRICE_CREDITS,
      musicPriceCredits: MUSIC_PRICE_CREDITS,
      creditPackCredits: CREDIT_PACK_CREDITS,
      creditPackXaf: CREDIT_PACK_XAF,
      pricingVersion: PRICING_VERSION,
      mediaWorker: false,
    });
  });

  it("passes only the approved credit costs to job creation", async () => {
    mocks.env.mediaWorkerEnabled = true;
    const caller = appRouter.createCaller(makeContext());
    await caller.media.createVideo({ prompt: "Une courte scène de test." });
    await caller.media.createMusic({ prompt: "Une courte mélodie de test." });

    expect(mocks.createProjectAndJob).toHaveBeenCalledTimes(2);
    expect(mocks.createProjectAndJob.mock.calls[0]?.[0]).toMatchObject({ kind: "video", creditCost: 77 });
    expect(JSON.parse(mocks.createProjectAndJob.mock.calls[0]?.[0].requestPayload)).toMatchObject({ durationSeconds: 8 });
    expect(mocks.createProjectAndJob.mock.calls[1]?.[0]).toMatchObject({ kind: "music", creditCost: 150 });
  });

  it.each([[8, 77], [10, 96], [12, 115], [15, 143], [30, 286], [60, 572], [105, 1000], [120, 1143]] as const)(
    "réserve côté serveur %i secondes pour %i crédits",
    async (durationSeconds, expectedCredits) => {
      mocks.env.mediaWorkerEnabled = true;
      await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène proportionnelle.", durationSeconds });
      const input = mocks.createProjectAndJob.mock.calls[0]?.[0];
      expect(input).toMatchObject({ kind: "video", creditCost: expectedCredits });
      expect(JSON.parse(input.requestPayload)).toMatchObject({ durationSeconds, reservedCredits: expectedCredits });
    },
  );

  it("aucun solde minimum : 77 crédits suffisent pour 8 s, 76 sont refusés avant toute réservation", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.wallet.mockResolvedValue({ balanceCredits: 77 });
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène courte.", durationSeconds: 8 });
    expect(mocks.createProjectAndJob).toHaveBeenCalledTimes(1);
    mocks.createProjectAndJob.mockClear();
    mocks.wallet.mockResolvedValue({ balanceCredits: 76 });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène courte.", durationSeconds: 8 }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });

  it("une durée longue exige son propre prix (1 143 crédits pour 2 min), sans seuil minimum", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.wallet.mockResolvedValue({ balanceCredits: 1_142 });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une longue scène.", durationSeconds: 120 }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("1143") });
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
    mocks.wallet.mockResolvedValue({ balanceCredits: 1_143 });
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène d’une minute.", durationSeconds: 60 });
    expect(mocks.createProjectAndJob.mock.calls[0]?.[0]).toMatchObject({ creditCost: 572 });
  });

  it("1 000 crédits génèrent 1 min 45 s (105 s) : réservés en une fois, 999 sont refusés avant toute réservation", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.wallet.mockResolvedValue({ balanceCredits: 999 });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène d’1 min 45 s.", durationSeconds: 105 }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
    mocks.wallet.mockResolvedValue({ balanceCredits: 1_000 });
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène d’1 min 45 s.", durationSeconds: 105 });
    const input = mocks.createProjectAndJob.mock.calls[0]?.[0];
    expect(input).toMatchObject({ kind: "video", creditCost: 1_000 });
    expect(JSON.parse(input.requestPayload)).toMatchObject({ durationSeconds: 105, reservedCredits: 1_000 });
  });

  it("durée écrite « 1 min 45 » dans le prompt : 105 s facturées 1 000 crédits", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.wallet.mockResolvedValue({ balanceCredits: 1_000 });
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Un documentaire de 1 min 45 sur le fleuve Chari." });
    const input = mocks.createProjectAndJob.mock.calls[0]?.[0];
    expect(input).toMatchObject({ kind: "video", creditCost: 1_000 });
    expect(JSON.parse(input.requestPayload)).toMatchObject({ durationSeconds: 105 });
  });

  it("conserve la durée choisie et réserve le prix proportionnel", async () => {
    mocks.env.mediaWorkerEnabled = true;
    await appRouter.createCaller(makeContext()).media.createVideo({
      prompt: "Une scène de test.",
      durationSeconds: 12,
      references: [{ kind: "suggested", id: "rikole" }],
    });

    const input = mocks.createProjectAndJob.mock.calls[0][0];
    expect(input.creditCost).toBe(115);
    expect(JSON.parse(await input.prepareRequestPayload())).toMatchObject({ durationSeconds: 12 });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Durée invalide.", durationSeconds: 7 } as never))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("réserve le même tarif avec une suggestion et prépare uniquement ses identifiants dans le payload", async () => {
    mocks.env.mediaWorkerEnabled = true;
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Rikole salue la caméra.", references: [{ kind: "suggested", id: "rikole" }] });
    const input = mocks.createProjectAndJob.mock.calls[0][0];
    expect(input.creditCost).toBe(77);
    expect(JSON.parse(await input.prepareRequestPayload())).toMatchObject({ videoReferences: [{ kind: "suggested", id: "rikole" }], reservedCredits: 77 });
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("ne stocke pas de photo si la réservation du portefeuille est refusée", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.createProjectAndJob.mockRejectedValue(Object.assign(new Error("Solde insuffisant"), { name: "InsufficientCreditsError" }));
    const image = { contentType: "image/jpeg" as const, dataBase64: readFileSync("assets/video-characters/forest-sprites.jpg").toString("base64") };
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Une scène de test.", references: [{ kind: "upload", image }] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("exige une photo et un accord avant de traiter la vidéo utilisateur", async () => {
    mocks.env.mediaWorkerEnabled = true;
    const sourceVideo = { contentType: "video/mp4" as const, dataBase64: "AAAA" };
    const caller = appRouter.createCaller(makeContext());
    await expect(caller.media.createVideo({ prompt: "Intégrer Rikole", sourceVideo, sourceConsent: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.media.createVideo({ prompt: "Intégrer Rikole", sourceVideo, references: [{ kind: "suggested", id: "rikole" }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.prepareSource).not.toHaveBeenCalled();
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });

  it("prépare le clip après contrôle du solde et conserve la durée et le tarif proportionnel", async () => {
    mocks.env.mediaWorkerEnabled = true;
    const sourceVideo = { contentType: "video/mp4" as const, dataBase64: "AAAA" };
    await appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Intégrer Rikole", durationSeconds: 12, sourceVideo, sourceConsent: true, references: [{ kind: "suggested", id: "rikole" }] });
    expect(mocks.wallet).toHaveBeenCalledWith(37);
    expect(mocks.prepareSource).toHaveBeenCalledWith(sourceVideo, 37);
    expect(mocks.storeSource).not.toHaveBeenCalled();
    const input = mocks.createProjectAndJob.mock.calls[0][0];
    expect(input.creditCost).toBe(115);
    const payload = JSON.parse(await input.prepareRequestPayload());
    expect(payload.videoReferences).toEqual([{ kind: "suggested", id: "rikole" }]);
    expect(payload.sourceVideo.key).toBe(`kam-focus/video-source/37/${input.jobId}/test.mp4`);
    expect(payload.durationSeconds).toBe(12);
    expect(payload.reservedCredits).toBe(115);
    expect(JSON.stringify(payload)).not.toMatch(/dataBase64|AAAA|test-video|https:\/\//);
  });

  it("ne traite et ne stocke aucun clip avec un solde insuffisant", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.wallet.mockResolvedValue({ balanceCredits: 114 });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Intégrer Rikole", durationSeconds: 12, sourceVideo: { contentType: "video/mp4", dataBase64: "AAAA" }, sourceConsent: true, references: [{ kind: "suggested", id: "rikole" }] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.prepareSource).not.toHaveBeenCalled();
    expect(mocks.storeSource).not.toHaveBeenCalled();
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });

  it("ne réserve rien quand la validation vidéo échoue et refuse les URL client", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.prepareSource.mockRejectedValue(new Error("Fichier corrompu"));
    const input = { prompt: "Intégrer Rikole", sourceVideo: { contentType: "video/mp4" as const, dataBase64: "AAAA" }, sourceConsent: true, references: [{ kind: "suggested" as const, id: "rikole" as const }] };
    await expect(appRouter.createCaller(makeContext()).media.createVideo(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ ...input, sourceVideo: { ...input.sourceVideo, url: "https://attacker.example/video.mp4" } } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.storeSource).not.toHaveBeenCalled();
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });

  it("ne stocke aucun clip si le solde change et la réservation transactionnelle est refusée", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.createProjectAndJob.mockRejectedValue(Object.assign(new Error("Solde insuffisant"), { name: "InsufficientCreditsError" }));
    await expect(appRouter.createCaller(makeContext()).media.createVideo({ prompt: "Intégrer Rikole", sourceVideo: { contentType: "video/mp4", dataBase64: "AAAA" }, sourceConsent: true, references: [{ kind: "suggested", id: "rikole" }] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.storeSource).not.toHaveBeenCalled();
  });

  it("route amélioration et fusion vers Hugging Face avec accord et données privées, sans crédit Kam Focus", async () => {
    mocks.env.mediaWorkerEnabled = true;
    const caller = appRouter.createCaller(makeContext());
    const onePhoto = [{ kind: "upload" as const, image: { contentType: "image/jpeg" as const, dataBase64: "AAAA" } }];
    const requestKey = "00000000-0000-4000-8000-000000000321";
    const first = await caller.media.editPhoto({ requestKey, mode: "enhance", references: onePhoto, consent: true });
    const enhance = mocks.createProjectAndJob.mock.calls[0][0];
    expect(enhance).toMatchObject({ kind: "image", provider: "huggingface", model: "black-forest-labs/FLUX.1-Kontext-dev", creditCost: 0 });
    const enhancePayload = JSON.parse(await enhance.prepareRequestPayload());
    expect(enhancePayload.photoEdit).toMatchObject({ mode: "enhance", consent: true, references: [{ kind: "upload", key: expect.stringMatching(/^kam-focus\/photo-edit\/37\//) }] });
    expect(enhancePayload.photoEdit.consentedAt).toBeTruthy();
    expect(JSON.stringify(enhancePayload)).not.toMatch(/dataBase64|AAAA|https:\/\//);

    mocks.getUserJob.mockResolvedValue({ id: first.jobId, projectId: first.projectId });
    const retried = await caller.media.editPhoto({ requestKey, mode: "enhance", references: onePhoto, consent: true });
    expect(retried).toEqual(first);
    expect(mocks.createProjectAndJob).toHaveBeenCalledTimes(1);
    expect(mocks.storePhotoReferences).toHaveBeenCalledTimes(1);

    const twoPhotos = [...onePhoto, ...onePhoto];
    mocks.getUserJob.mockResolvedValue(null);
    await caller.media.editPhoto({ requestKey: "00000000-0000-4000-8000-000000000322", mode: "merge", prompt: "Créer une scène dans un parc.", references: twoPhotos, consent: true });
    const merge = mocks.createProjectAndJob.mock.calls[1][0];
    expect(merge).toMatchObject({ kind: "image", provider: "huggingface", model: "black-forest-labs/FLUX.1-Kontext-dev", creditCost: 0 });
    const mergePayload = JSON.parse(await merge.prepareRequestPayload());
    expect(mergePayload.photoEdit).toMatchObject({ mode: "merge", prompt: "Créer une scène dans un parc.", consent: true });
    expect(mergePayload.photoEdit.references).toHaveLength(2);
    expect(mocks.validatePhotoReferences).toHaveBeenNthCalledWith(1, 37, "enhance", onePhoto);
    expect(mocks.validatePhotoReferences).toHaveBeenNthCalledWith(3, 37, "merge", twoPhotos);
    expect(mocks.wallet).not.toHaveBeenCalled();
  });

  it("refuse les modes photo si aucun fournisseur d’images (Hugging Face ou Gemini) n’est configuré", async () => {
    mocks.env.mediaWorkerEnabled = true;
    mocks.env.huggingFaceToken = "";
    mocks.env.geminiApiKey = "";
    const caller = appRouter.createCaller(makeContext());
    await expect(caller.media.editPhoto({
      requestKey: "00000000-0000-4000-8000-000000000321",
      mode: "enhance",
      references: [{ kind: "upload", image: { contentType: "image/jpeg", dataBase64: "AAAA" } }],
      consent: true,
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });

  it("keeps verified-user, preview-worker, and provider availability guards", async () => {
    const caller = appRouter.createCaller(makeContext(false));
    await expect(caller.media.createVideo({ prompt: "Test vidéo." })).rejects.toMatchObject({ code: "UNAUTHORIZED" } satisfies Partial<TRPCError>);
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();

    mocks.env.mediaWorkerEnabled = false;
    const pausedCaller = appRouter.createCaller(makeContext());
    await expect(pausedCaller.media.createVideo({ prompt: "Test vidéo." })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" } satisfies Partial<TRPCError>);
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();

    mocks.env.mediaWorkerEnabled = true;
    mocks.env.geminiApiKey = "";
    await expect(pausedCaller.media.createVideo({ prompt: "Test vidéo." })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "La génération vidéo n’est pas disponible pour le moment.",
    } satisfies Partial<TRPCError>);
    await expect(pausedCaller.media.createMusic({ prompt: "Test musique." })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "La génération musicale n’est pas disponible pour le moment.",
    } satisfies Partial<TRPCError>);
    expect(mocks.createProjectAndJob).not.toHaveBeenCalled();
  });
});
