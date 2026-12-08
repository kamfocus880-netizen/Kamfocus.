import { TRPCError } from "@trpc/server";
import { ENV } from "./env";

export type NotificationPayload = {
  title: string;
  content: string;
};

const TITLE_MAX_LENGTH = 1200;
const CONTENT_MAX_LENGTH = 20000;

const trimValue = (value: string): string => value.trim();
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const validatePayload = (input: NotificationPayload): NotificationPayload => {
  if (!isNonEmptyString(input.title)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification title is required.",
    });
  }
  if (!isNonEmptyString(input.content)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification content is required.",
    });
  }

  const title = trimValue(input.title);
  const content = trimValue(input.content);
  if (title.length > TITLE_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification title must be at most ${TITLE_MAX_LENGTH} characters.`,
    });
  }
  if (content.length > CONTENT_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification content must be at most ${CONTENT_MAX_LENGTH} characters.`,
    });
  }
  return { title, content };
};

/**
 * Admin alert: written to the server log, stored as an in-app notification (+ Expo push) for every
 * admin account (role admin or KAM_FOCUS_ADMIN_EMAILS), and POSTed to NOTIFICATION_WEBHOOK_URL when
 * it is set. The webhook is optional. Validation errors still surface to the caller.
 */
export async function notifyOwner(payload: NotificationPayload): Promise<boolean> {
  const { title, content } = validatePayload(payload);
  console.info(`[Notification] ${title} (${content.length} caractères)`);

  try {
    const { notifyAdmins } = await import("../services/notifications");
    await notifyAdmins({ title: title.slice(0, 200), body: content.slice(0, 2_000) });
  } catch {
    console.warn("[Notification] L’alerte n’a pas pu être enregistrée dans l’application.");
  }

  const webhook = ENV.notificationWebhookUrl.trim();
  if (!webhook) return true;

  let endpoint: URL;
  try {
    endpoint = new URL(webhook);
  } catch {
    console.warn("[Notification] NOTIFICATION_WEBHOOK_URL n’est pas une URL valide. Alerte journalisée seulement.");
    return false;
  }
  if (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") {
    console.warn("[Notification] NOTIFICATION_WEBHOOK_URL doit être http ou https.");
    return false;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ title, content }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      console.warn(`[Notification] Le webhook a répondu HTTP ${response.status}.`);
      return false;
    }
    return true;
  } catch {
    console.warn("[Notification] Le webhook est injoignable. L’alerte reste dans les journaux.");
    return false;
  }
}
