import { describe, expect, it } from "vitest";

import { isPasskeyReady } from "@/lib/passkey-readiness";

describe("disponibilité des Passkeys natives", () => {
  it("refuse les Passkeys tant que l’association native n’est pas vérifiée", () => {
    expect(isPasskeyReady("android", false, true)).toBe(false);
    expect(isPasskeyReady("ios", false, true)).toBe(false);
  });

  it("ne propose pas les Passkeys sur le Web ni sur un appareil non compatible", () => {
    expect(isPasskeyReady("web", true, true)).toBe(false);
    expect(isPasskeyReady("android", true, false)).toBe(false);
  });

  it("autorise les Passkeys uniquement après configuration et support natif", () => {
    expect(isPasskeyReady("android", true, true)).toBe(true);
  });
});
