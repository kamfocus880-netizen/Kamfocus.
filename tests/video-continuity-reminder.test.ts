import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { extractCharacterBible } from "../shared/video-character-bible";
import { remindVideoContinuity } from "../server/services/video-continuity-reminder";

type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const originalKey = ENV.geminiApiKey;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const PROMPT = [
  "Style dessin animé, village au bord du fleuve.",
  "PERSONNAGES : Awa, 12 ans, cheveux tressés, robe jaune.",
  "Scène 1 : Awa prépare la pirogue.",
  "Scène 2 : Elle rame jusqu’au milieu du fleuve.",
].join("\n");

beforeEach(() => {
  ENV.geminiApiKey = "unit-test-key-never-sent-to-network";
});
afterEach(() => {
  vi.unstubAllGlobals();
  ENV.geminiApiKey = originalKey;
});

describe("rappel IA de continuité avant chaque séquence", () => {
  it("utilise Gemini text et reprend la bible personnage", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => json({
      candidates: [{
        content: {
          parts: [{
            text: "Character continuity lock: Awa, 12 years old, braided hair, yellow dress. Keep the same face, clothing and pose. Continue the paddling motion from the last frame.",
          }],
        },
      }],
    })));
    const result = await remindVideoContinuity({
      fullPrompt: PROMPT,
      segmentPrompt: "Scène 2 : Elle rame jusqu’au milieu du fleuve.",
      index: 1,
      count: 2,
      continuityFrame: Buffer.from("jpeg-last-frame"),
    });
    expect(result.usedModel).toBe(true);
    expect(result.reminder).toContain("Awa");
    expect(result.reminder).toContain("yellow dress");
    expect(result.bible).toContain("cheveux tressés");
  });

  it("bascule sur le rappel déterministe si Gemini échoue ou si aucune clé n’est définie", async () => {
    vi.stubGlobal("fetch", vi.fn<MockFetch>(async () => new Response("server error", { status: 503 })));
    const failed = await remindVideoContinuity({
      fullPrompt: PROMPT,
      segmentPrompt: PROMPT,
      index: 1,
      count: 2,
    });
    expect(failed.usedModel).toBe(false);
    expect(failed.reminder).toContain("Canonical character bible");
    expect(failed.reminder).toContain("Awa");
    expect(failed.reminder).toContain("Do not freeze, jump-cut");

    ENV.geminiApiKey = "";
    const noKey = await remindVideoContinuity({
      fullPrompt: PROMPT,
      segmentPrompt: PROMPT,
      index: 0,
      count: 2,
    });
    expect(noKey.usedModel).toBe(false);
    expect(noKey.reminder).toContain(extractCharacterBible(PROMPT).split("\n")[0]);
  });
});
