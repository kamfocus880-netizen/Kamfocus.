import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAuditFingerprint } from "../server/services/audit-fingerprint";

describe("generation audit fingerprint", () => {
  it("hashes the canonical user/timestamp/app-version tuple with SHA-256", () => {
    const timestamp = new Date("2026-11-02T08:00:00.000Z");
    const expected = createHash("sha256")
      .update(JSON.stringify(["42", timestamp.toISOString(), "1.2.3"]), "utf8")
      .digest("hex");

    const fingerprint = createAuditFingerprint(42, timestamp, "1.2.3");

    expect(fingerprint).toBe(expected);
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(createAuditFingerprint(43, timestamp, "1.2.3")).not.toBe(fingerprint);
    expect(createAuditFingerprint(42, new Date(timestamp.getTime() + 1), "1.2.3")).not.toBe(fingerprint);
    expect(createAuditFingerprint(42, timestamp, "1.2.4")).not.toBe(fingerprint);
  });
});
