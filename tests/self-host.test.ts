import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { describeFeatures } from "../server/_core/features";
import { notifyOwner } from "../server/_core/notification";
import { invokeLLM } from "../server/_core/llm";
import { generateImage } from "../server/_core/imageGeneration";
import { transcribeAudio } from "../server/_core/voiceTranscription";
import { StorageUnavailableError, storagePut } from "../server/storage";

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    storage: {
      from: () => ({
        upload: vi.fn(async () => ({ data: { path: "stored" }, error: null })),
        createSignedUploadUrl: vi.fn(async () => ({ data: { signedUrl: "https://example.test/upload" }, error: null })),
        createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://example.test/file" }, error: null })),
      }),
    },
  }),
}));

const originals = {
  databaseUrl: ENV.databaseUrl,
  sessionJwtSecret: ENV.sessionJwtSecret,
  phoneIndexSecret: ENV.phoneIndexSecret,
  supabaseUrl: ENV.supabaseUrl,
  supabasePublishableKey: ENV.supabasePublishableKey,
  supabaseServiceRoleKey: ENV.supabaseServiceRoleKey,
  geminiApiKey: ENV.geminiApiKey,
  huggingFaceToken: ENV.huggingFaceToken,
  notificationWebhookUrl: ENV.notificationWebhookUrl,
  moovEnabled: ENV.moovEnabled,
  mediaWorkerEnabled: ENV.mediaWorkerEnabled,
  usdtTrc20Address: ENV.usdtTrc20Address,
  usdtBep20Address: ENV.usdtBep20Address,
  binancePayId: ENV.binancePayId,
  cryptoAutoApprove: ENV.cryptoAutoApprove,
};

afterEach(() => {
  Object.assign(ENV, originals);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("self-host feature report", () => {
  it("names every missing variable instead of a generic outage", () => {
    ENV.databaseUrl = "";
    ENV.sessionJwtSecret = "";
    ENV.phoneIndexSecret = "";
    ENV.supabaseUrl = "";
    ENV.supabasePublishableKey = "";
    ENV.supabaseServiceRoleKey = "";
    ENV.geminiApiKey = "";
    ENV.huggingFaceToken = "";
    ENV.notificationWebhookUrl = "";
    ENV.moovEnabled = true;
    ENV.moovRecipient = "63123456";
    ENV.usdtTrc20Address = "";
    ENV.usdtBep20Address = "";
    ENV.binancePayId = "";
    ENV.cryptoAutoApprove = "";
    ENV.mediaWorkerEnabled = true;
    const report = describeFeatures();
    expect(report.database.enabled).toBe(false);
    expect(report.database.reason).toContain("DATABASE_URL");
    expect(report.sessions.reason).toContain("KAM_FOCUS_SESSION_JWT_SECRET");
    expect(report.supabaseAuth.reason).toContain("EXPO_PUBLIC_SUPABASE_URL");
    expect(report.storage.reason).toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(report.gemini.reason).toContain("GEMINI_API_KEY");
    expect(report.huggingFaceImages.reason).toContain("HF_TOKEN");
    expect(report.notifications.reason).toContain("NOTIFICATION_WEBHOOK_URL");
    ENV.databaseUrl = "postgresql://u:p@example.com:6543/db";
    ENV.adminEmails = "admin@example.com";
    expect(describeFeatures().notifications).toEqual({ enabled: true, reason: null });
    ENV.databaseUrl = "";
    ENV.adminEmails = "";
    expect(report.moov.enabled).toBe(true);
    expect(report.crypto.enabled).toBe(false);
    expect(report.crypto.reason).toContain("KAM_FOCUS_USDT_TRC20_ADDRESS");
    ENV.moovRecipient = "";
    expect(describeFeatures().moov.reason).toContain("KAM_FOCUS_MOOV_RECIPIENT");
    ENV.usdtTrc20Address = "T" + "9".repeat(33);
    expect(describeFeatures().crypto.enabled).toBe(true);
    expect(describeFeatures().cryptoAutoApprove.enabled).toBe(true);
    ENV.cryptoAutoApprove = "false";
    expect(describeFeatures().cryptoAutoApprove.reason).toContain("KAM_FOCUS_CRYPTO_AUTO_APPROVE");
    ENV.binancePayId = "KamFocus1";
    ENV.usdtTrc20Address = "";
    ENV.cryptoAutoApprove = "";
    expect(describeFeatures().crypto.enabled).toBe(true);
    expect(describeFeatures().cryptoAutoApprove.enabled).toBe(false);
    expect(report.mediaWorker.enabled).toBe(true);
  });

  it("rejects a MySQL-looking database URL with an explicit reason", () => {
    ENV.databaseUrl = "mysql://user:pass@localhost:3306/kam_focus";
    expect(describeFeatures().database.reason).toContain("postgresql://");
  });
});

describe("Gemini adapters do not call a paid API in tests", () => {
  it("refuses text generation when GEMINI_API_KEY is missing", async () => {
    ENV.geminiApiKey = "";
    await expect(invokeLLM({ messages: [{ role: "user", content: "bonjour" }] })).rejects.toThrow(/GEMINI_API_KEY/);
  });

  it("sends chat completions to the Gemini API", async () => {
    ENV.geminiApiKey = "test-gemini-key";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "réponse" }] }, finishReason: "STOP" }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await invokeLLM({ messages: [{ role: "user", content: "bonjour" }] });
    expect(result.choices[0]?.message.content).toBe("réponse");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).host).toBe("generativelanguage.googleapis.com");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-gemini-key");
  });

  it("stores a generated image behind the media proxy", async () => {
    ENV.geminiApiKey = "test-gemini-key";
    ENV.supabaseUrl = "https://otherproject.supabase.co";
    ENV.supabaseServiceRoleKey = "service-role-test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from("png").toString("base64") } }] } }],
    }), { status: 200 })));
    const image = await generateImage({ prompt: "un ciel" });
    expect(image.url).toMatch(/^\/media\/generated\//);
  });

  it("returns a clear transcription error without a Gemini key", async () => {
    ENV.geminiApiKey = "";
    const result = await transcribeAudio({ audioUrl: "https://example.test/audio.mp3" });
    expect(result).toMatchObject({ code: "SERVICE_ERROR" });
    expect(JSON.stringify(result)).toContain("GEMINI_API_KEY");
  });
});

describe("Supabase storage adapter", () => {
  it("explains which storage variable is missing", async () => {
    ENV.supabaseUrl = "";
    ENV.supabaseServiceRoleKey = "";
    await expect(storagePut("kam-focus/a.jpg", Buffer.from("x"), "image/jpeg")).rejects.toBeInstanceOf(StorageUnavailableError);
    await expect(storagePut("kam-focus/a.jpg", Buffer.from("x"), "image/jpeg")).rejects.toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it("uploads through the Supabase client and returns a media path", async () => {
    ENV.supabaseUrl = "https://otherproject.supabase.co";
    ENV.supabaseServiceRoleKey = "service-role-test-key";
    const stored = await storagePut("kam-focus/a.jpg", Buffer.from("x"), "image/jpeg");
    expect(stored.key).toMatch(/^kam-focus\/a_[a-f0-9]{8}\.jpg$/);
    expect(stored.url).toBe(`/media/${stored.key}`);
  });
});

describe("owner notifications", () => {
  it("logs and succeeds when no webhook is configured", async () => {
    ENV.notificationWebhookUrl = "";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(notifyOwner({ title: "Quota", content: "détail" })).resolves.toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
