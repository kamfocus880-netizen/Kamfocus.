import { describe, expect, it } from "vitest";
import { canonicalRedirectTarget } from "../server/_core/canonical-host";

const ORIGIN = "https://kamfocus.com";

describe("redirection vers l’adresse officielle", () => {
  it("renvoie www et l’adresse technique vers kamfocus.com en gardant le chemin", () => {
    expect(canonicalRedirectTarget("GET", "www.kamfocus.com", "/login?x=1", ORIGIN)).toBe("https://kamfocus.com/login?x=1");
    expect(canonicalRedirectTarget("GET", "kam-focus.onrender.com", "/", ORIGIN)).toBe("https://kamfocus.com/");
    expect(canonicalRedirectTarget("HEAD", "KAM-FOCUS.onrender.com:443", "/d", ORIGIN)).toBe("https://kamfocus.com/d");
  });

  it("ne touche pas à l’adresse officielle, aux API, aux retours de connexion ni aux méthodes d’écriture", () => {
    expect(canonicalRedirectTarget("GET", "kamfocus.com", "/login", ORIGIN)).toBeNull();
    expect(canonicalRedirectTarget("GET", "kam-focus.onrender.com", "/api/health", ORIGIN)).toBeNull();
    expect(canonicalRedirectTarget("GET", "kam-focus.onrender.com", "/auth/callback?code=abc", ORIGIN)).toBeNull();
    expect(canonicalRedirectTarget("POST", "kam-focus.onrender.com", "/login", ORIGIN)).toBeNull();
  });

  it("reste inactif sans origine publique https propre ou pour un hôte inconnu", () => {
    expect(canonicalRedirectTarget("GET", "www.kamfocus.com", "/", undefined)).toBeNull();
    expect(canonicalRedirectTarget("GET", "kam-focus.onrender.com", "/", "https://kam-focus.onrender.com")).toBeNull();
    expect(canonicalRedirectTarget("GET", "evil.example", "/", ORIGIN)).toBeNull();
    expect(canonicalRedirectTarget("GET", "www.kamfocus.com", "//evil.example/x", ORIGIN)).toBe("https://kamfocus.com/");
  });
});
