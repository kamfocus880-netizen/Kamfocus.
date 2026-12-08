import type { GeminiRetryKind } from "./media-providers";

export const MAX_VIDEO_ATTEMPTS = 5;
/** Maximum time one Gemini Omni Flash interaction may run before the job is failed. */
export const MAX_GEMINI_OMNI_WAIT_MS = 30 * 60_000;
/** Marker kept in `generation_jobs.lastError` while a failed job still waits for its refund. */
export const REFUND_PENDING_PREFIX = "__refund_pending__:";
export const REFUND_RETRY_DELAY_MS = 30_000;

/**
 * Delay before starting a new interaction after a transient or quota failure.
 * Per-minute quotas need at least a minute; backend errors recover faster.
 */
export function geminiRetryDelayMs(kind: GeminiRetryKind, attempts: number, retryAfterMs: number | null = null): number {
  const step = Math.max(0, attempts);
  const exponential = kind === "quota"
    ? Math.min(10 * 60_000, 60_000 * 2 ** step)
    : Math.min(2 * 60_000, 5_000 * 2 ** step);
  return Math.max(retryAfterMs ?? 0, exponential);
}

/** When the current provider interaction began; falls back to the job creation time. */
export function geminiWaitStartedAt(createdAt: Date, providerStartedAt: unknown): number {
  if (typeof providerStartedAt === "string") {
    const parsed = Date.parse(providerStartedAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  return createdAt.getTime();
}

export function refundPendingMessage(lastError: string | null | undefined): string | null {
  return lastError?.startsWith(REFUND_PENDING_PREFIX) ? lastError.slice(REFUND_PENDING_PREFIX.length) : null;
}
