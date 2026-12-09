import { describe, expect, it } from "vitest";

import { isPasskeyReady } from "@/lib/passkey-readiness";

describe("disponibilité des Passkeys natives", () => {
  it("refuse les Passkeys tant que l’association native n’est pas vérifiée", () => {
    expect(isPasskeyReady("android", false, true)).toBe(false);
    expect(isPasskeyReady("ios", false, true)).toBe(false);
  });

  it("propose les Passkeys sur le Web sans association native, si le navigateur et le serveur sont prêts", () => {
    expect(isPasskeyReady("web", false, true, true)).toBe(true);
    expect(isPasskeyReady("web", false, false, true)).toBe(false);
    expect(isPasskeyReady("web", false, true, false)).toBe(false);
  });

  it("ne propose pas les Passkeys sur un appareil non compatible", () => {
    expect(isPasskeyReady("android", true, false)).toBe(false);
  });

  it("autorise les Passkeys uniquement après configuration et support natif", () => {
    expect(isPasskeyReady("android", true, true)).toBe(true);
  });
});
