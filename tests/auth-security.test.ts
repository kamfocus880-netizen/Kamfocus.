import { describe, expect, it } from "vitest";
import { hasDistinctStrongAuthSecrets } from "../server/services/auth-security";

describe("séparation des secrets d’authentification", () => {
  it("accepte des secrets de session et d’index téléphone forts et distincts", () => {
    expect(hasDistinctStrongAuthSecrets(["a".repeat(32), "b".repeat(32)])).toBe(true);
  });

  it("rejette un secret réutilisé même s’il est assez long", () => {
    expect(hasDistinctStrongAuthSecrets(["a".repeat(32), "a".repeat(32)])).toBe(false);
  });

  it("rejette toute clé de moins de 32 octets", () => {
    expect(hasDistinctStrongAuthSecrets(["a".repeat(32), "b".repeat(31)])).toBe(false);
  });

  it("rejette les anciennes configurations à trois secrets après retrait du bootstrap", () => {
    expect(hasDistinctStrongAuthSecrets(["a".repeat(32), "b".repeat(32), "c".repeat(32)])).toBe(false);
  });
});
