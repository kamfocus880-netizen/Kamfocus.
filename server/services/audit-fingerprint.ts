import { createHash } from "node:crypto";
import { ENV } from "../_core/env";

export function createAuditFingerprint(userId: number, timestamp: Date, appVersion = ENV.appVersion): string {
  const canonicalPayload = JSON.stringify([String(userId), timestamp.toISOString(), appVersion]);
  return createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
}
