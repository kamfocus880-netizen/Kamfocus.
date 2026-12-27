import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { startGeminiOmniFlashVideo } from "../server/services/media-providers";
import { videoDirectStartInstruction, VIDEO_NO_INTRO_LIST } from "../shared/video-direct-start";
import { VIDEO_FACE_FOCUS_INSTRUCTION, videoPromptWithReferences } from "../shared/video-inspiration";
import { videoPromptWithSource } from "../shared/video-source";
import { segmentContinuityPrompt } from "../shared/video-segments";
import { VIDEO_DIALOGUE_INSTRUCTION } from "../shared/video-dialogue";

type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const originalKey = ENV.geminiApiKey;
const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const USER_PROMPT = "Un chat noir saute sur la table et renverse un verre d’eau.";
const image = { data: Buffer.from("user-chosen-reference"), contentType: "image/jpeg" as const };

/** Phrases that open a clip with something nobody asked for. */
const FORBIDDEN_OPENINGS = ["Open on a medium close-up", "Open with", "establishing shot of the scene", "fade in from", "Open the scene"];

function expectDirectStart(sent: string, userPrompt: string) {
  // The user's own words are the very first thing the video model reads, verbatim.
  expect(sent.startsWith(userPrompt + "\n\n")).toBe(true);
  expect(sent.indexOf(userPrompt)).toBe(0);
  // The opening rule comes right after them, before any other instruction.
  expect(sent.startsWith(userPrompt + videoDirectStartInstruction({ durationSeconds: 8 }).slice(0, 60))).toBe(true);
  expect(sent).toContain("the video starts at second 0 exactly on the first action of the description");
  expect(sent).toContain("The very first frame must already belong to the requested scene");
  expect(sent).toContain(VIDEO_NO_INTRO_LIST);
  for (const phrase of FORBIDDEN_OPENINGS) expect(sent).not.toContain(phrase);
}

describe("la vidéo commence directement par la demande de l’utilisateur (seconde 0)", () => {
  beforeEach(() => { ENV.geminiApiKey = "unit-test-key-never-sent-to-network"; });
  afterEach(() => { vi.unstubAllGlobals(); });
  afterAll(() => { ENV.geminiApiKey = originalKey; });

  it("sans référence : le prompt envoyé à Gemini commence par la demande exacte, suivie de la règle de départ immédiat", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_direct", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    await startGeminiOmniFlashVideo(USER_PROMPT);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(typeof body.input).toBe("string");
    expectDirectStart(body.input, USER_PROMPT);
    expect(body.input).toContain("The clip lasts 8 seconds and the first action begins at 0.0 s.");
    expect(body.input).toContain(VIDEO_DIALOGUE_INSTRUCTION);
    expect(body.response_format).toMatchObject({ type: "video", duration: "8s" });
  });

  it("la durée choisie est transmise sans changer le début : 12 s", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_direct12", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    await startGeminiOmniFlashVideo(USER_PROMPT, "360p", [], undefined, 12);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.input.startsWith(USER_PROMPT + "\n\n")).toBe(true);
    expect(body.input).toContain("The clip lasts 12 seconds and the first action begins at 0.0 s.");
    expect(body.response_format.duration).toBe("12s");
  });

  it("avec la photo choisie par l’utilisateur : seules ces images partent, le texte démarre par la demande et interdit photo fixe / plan d’ouverture", async () => {
    const mockFetch = vi.fn<MockFetch>(async () => jsonResponse({ id: "v1_direct_ref", status: "in_progress" }));
    vi.stubGlobal("fetch", mockFetch);
    await startGeminiOmniFlashVideo(USER_PROMPT, "360p", [image]);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(body.input).toHaveLength(2);
    expect(body.input[0]).toEqual({ type: "image", data: image.data.toString("base64"), mime_type: "image/jpeg" });
    const text = body.input.at(-1).text as string;
    expectDirectStart(text, USER_PROMPT);
    expect(text).toContain("never shown as an opening still or title frame");
    expect(text).toContain("Never open with a separate portrait, close-up, pose or still of the reference photo");
    expect(text).toContain("Reference identity instructions");
  });

  it("cadrage du visage : plus de plan d’ouverture imposé avant l’action décrite", () => {
    expect(VIDEO_FACE_FOCUS_INSTRUCTION).not.toMatch(/open on/i);
    expect(VIDEO_FACE_FOCUS_INSTRUCTION).toContain("starting with the very first frame, which already shows the described action");
  });

  it("clip source : la demande reste en tête et la règle de départ immédiat s’applique aussi", () => {
    const sent = videoPromptWithSource(USER_PROMPT, 1);
    expect(sent.startsWith(USER_PROMPT + "\n\nOpening rule")).toBe(true);
    expect(sent).toContain("Do not use still photos as opening/ending frames");
  });

  it("aucune option : la demande est la première chose du prompt et rien n’est ajouté devant", () => {
    for (const count of [0, 1, 3]) {
      const sent = videoPromptWithReferences(USER_PROMPT, count);
      expect(sent.startsWith(USER_PROMPT)).toBe(true);
      expect(sent.slice(USER_PROMPT.length).startsWith("\n\nOpening rule (English, highest priority)")).toBe(true);
    }
  });

  it("partie qui continue une longue vidéo : pas de règle d’ouverture, mais interdiction de rejouer le début", () => {
    const continuation = videoPromptWithReferences(USER_PROMPT, 0, { opensVideo: false });
    expect(continuation).not.toContain("Opening rule");
    const part2 = segmentContinuityPrompt(continuation, 1, 2, { continuityFrameAttached: true, segmentSeconds: [15, 15] });
    expect(part2.startsWith(USER_PROMPT)).toBe(true);
    expect(part2).toContain("This part covers seconds 15 to 30 of the 30-second video");
    expect(part2).toContain("Do not restart the description from its beginning");
    expect(part2).toContain("do not repeat actions already shown in the previous part(s)");
    expect(part2).toContain("no intro, fade, title, freeze or cut at the start");
  });

  it("première partie d’une longue vidéo : démarre à la seconde 0 sur la première action, sans ouverture inventée", () => {
    const part1 = segmentContinuityPrompt(videoPromptWithReferences(USER_PROMPT, 1), 0, 3, { referenceCount: 1, segmentSeconds: [15, 15, 15] });
    expect(part1.startsWith(USER_PROMPT + "\n\nOpening rule")).toBe(true);
    expect(part1).toContain("This part covers seconds 0 to 15 of the 45-second video");
    expect(part1).toContain("This part opens the video: it starts at second 0 exactly on the first action of the description");
    expect(part1).not.toContain("Do not restart the description");
    expect(part1).not.toContain("Open the scene directly");
  });

  it("une seule partie : le prompt n’est pas modifié par la continuité", () => {
    expect(segmentContinuityPrompt("abc", 0, 1)).toBe("abc");
  });
});
