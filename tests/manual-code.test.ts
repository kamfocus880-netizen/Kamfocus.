import { describe, expect, it } from "vitest";
import { isManualCode, MANUAL_CODE_DIGITS, MANUAL_CODE_PATTERN } from "../shared/auth";
import { CODE_TTL_MS, manualCodeMatchesTarget } from "../server/services/manual-auth";

describe("manual WhatsApp verification code contract", () => {
  it("requires exactly four numeric digits", () => {
    expect(MANUAL_CODE_DIGITS).toBe(4);
    expect(isManualCode("1234")).toBe(true);
    expect(isManualCode("0042")).toBe(true);
    expect(isManualCode("123")).toBe(false);
    expect(isManualCode("12345")).toBe(false);
    expect(isManualCode("12a4")).toBe(false);
    expect(MANUAL_CODE_PATTERN.test(" 1234 ")).toBe(false);
  });

  it("binds a verification code to one email-linked account and rejects historical unbound codes", () => {
    expect(manualCodeMatchesTarget(17, 17)).toBe(true);
    expect(manualCodeMatchesTarget(17, 18)).toBe(false);
    expect(manualCodeMatchesTarget(null, 17)).toBe(false);
  });

  it("keeps an issued WhatsApp verification code valid for 2 hours", () => {
    expect(CODE_TTL_MS).toBe(2 * 60 * 60 * 1000);
  });
});
