/**
 * AI continuity reminder injected before every long-video / 15 s sequence.
 * Gemini text (and the previous last frame, when present) restates the canonical character bible
 * and the pose/camera/action state to continue from. A deterministic fallback is always available.
 */
import { geminiGenerate, geminiText } from "../_core/gemini";
import {
  appendContinuityReminder,
  extractCharacterBible,
  fallbackContinuityReminder,
} from "../../shared/video-character-bible";

const REMINDER_TIMEOUT_MS = 20_000;
const MAX_REMINDER_CHARS = 1_600;
const MAX_FRAME_BYTES = 1_500_000;
const REMINDER_MODELS = ["gemini-3.8-flash", "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-2.5-flash"] as const;

const REMINDER_SYSTEM_INSTRUCTION = [
  "You write a continuity reminder for an AI video generator (Google Gemini Omni Flash).",
  "The reminder is appended to the generation prompt of ONE sequence of a longer video.",
  "Output ONLY the reminder text, in English, with no preamble, no markdown fences and no commentary.",
  "The reminder MUST include:",
  "1. A canonical character bible: every character's identity, face, apparent age, hair, skin, clothing, distinctive marks and props.",
  "2. Visual world lock: setting, lighting, colour palette, camera language and style.",
  "3. If a previous last frame is attached, the exact pose, facing direction, limb positions, camera path, framing and motion already in progress, so the next sequence continues without a jump, freeze or desync.",
  "4. An explicit ban on recasting, restyling, changing clothes, restarting the action, reversing direction, or inventing a new opening.",
  "Keep the reminder compact (under 220 words). Do not rewrite the user's story and do not add new characters or events.",
].join("\n");

export type VideoContinuityReminderInput = {
  fullPrompt: string;
  segmentPrompt: string;
  index: number;
  count: number;
  continuityFrame?: Buffer;
  previousBible?: string;
};

export type VideoContinuityReminder = {
  reminder: string;
  bible: string;
  usedModel: boolean;
};

function cleanModelOutput(raw: string): string {
  let text = raw.trim();
  text = text.replace(/^```[a-zA-Z]*\s*/i, "").replace(/\s*```$/i, "").trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("«") && text.endsWith("»"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s{3,}/g, "\n\n").trim();
}

function reminderLooksUsable(text: string): boolean {
  if (text.length < 40 || text.length > MAX_REMINDER_CHARS) return false;
  return /character|bible|clothing|hair|face|continu|pose|outfit|identity/i.test(text);
}

export async function remindVideoContinuity(input: VideoContinuityReminderInput): Promise<VideoContinuityReminder> {
  const bible = (input.previousBible?.trim() || extractCharacterBible(input.fullPrompt)).trim();
  const fallback = fallbackContinuityReminder({
    bible,
    index: input.index,
    count: input.count,
    continuityFrameAttached: Boolean(input.continuityFrame?.length),
  });

  const configuredModel = process.env.GEMINI_TEXT_MODEL?.trim();
  const models = [...new Set([
    ...(configuredModel ? [configuredModel] : []),
    ...REMINDER_MODELS,
  ])];

  const frame = input.continuityFrame && input.continuityFrame.length > 0 && input.continuityFrame.length <= MAX_FRAME_BYTES
    ? input.continuityFrame
    : undefined;
  const userText = [
    `Sequence ${input.index + 1} of ${input.count}.`,
    "Full original description:",
    input.fullPrompt.trim(),
    "Scenes assigned to this sequence:",
    input.segmentPrompt.trim(),
    "Canonical character bible extracted so far:",
    bible || "(none extracted)",
    frame
      ? "The attached image is the last frame of the previous sequence. Describe the characters and the motion to continue from."
      : input.index > 0
        ? "No last frame is attached; rely on the bible and the previous sequence description."
        : "This is the opening sequence: lock identities from the description.",
  ].join("\n\n");

  for (const model of models) {
    try {
      const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [{ text: userText }];
      if (frame) parts.push({ inlineData: { mimeType: "image/jpeg", data: frame.toString("base64") } });
      const response = await geminiGenerate(
        model,
        {
          systemInstruction: { parts: [{ text: REMINDER_SYSTEM_INSTRUCTION }] },
          contents: [{ role: "user", parts }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
        },
        REMINDER_TIMEOUT_MS,
      );
      const candidate = cleanModelOutput(geminiText(response)).slice(0, MAX_REMINDER_CHARS);
      if (reminderLooksUsable(candidate)) {
        return { reminder: candidate, bible: bible || extractCharacterBible(candidate), usedModel: true };
      }
    } catch (error) {
      console.warn(`[VideoContinuity] Gemini model ${model} unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { reminder: fallback, bible, usedModel: false };
}

export { appendContinuityReminder, extractCharacterBible, fallbackContinuityReminder };
