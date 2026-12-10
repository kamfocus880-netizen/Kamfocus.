import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isPhotoSuggestionExcludedPath,
  photoSuggestionTryTarget,
  shouldShowPhotoSuggestion,
} from "../shared/photo-suggestion";

const ready = { authReady: true, signedIn: true, rulesAccepted: true, shownThisSession: false };

describe("suggestion « Créez des photos gratuitement »", () => {
  it("s’affiche une fois par ouverture pour un membre connecté ayant accepté les règles", () => {
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/" })).toBe(true);
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/photos" })).toBe(true);
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/", shownThisSession: true })).toBe(false);
  });

  it("ne s’affiche pas sur la connexion, l’Admin, le retour d’authentification ni les pages légales", () => {
    for (const path of ["/login", "/login?mode=signup", "/admin", "/auth/callback", "/privacy", "/terms", "/data-deletion"]) {
      expect(isPhotoSuggestionExcludedPath(path), path).toBe(true);
      expect(shouldShowPhotoSuggestion({ ...ready, pathname: path }), path).toBe(false);
    }
    for (const path of ["/", "/photos", "/videos", "/projects", "/profile", "/credits", "/settings"]) {
      expect(isPhotoSuggestionExcludedPath(path), path).toBe(false);
    }
  });

  it("attend la fin de la vérification de session et l’acceptation des règles d’accueil", () => {
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/", authReady: false })).toBe(false);
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/", rulesAccepted: null })).toBe(false);
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/", rulesAccepted: false })).toBe(false);
    expect(shouldShowPhotoSuggestion({ ...ready, pathname: "/", signedIn: false })).toBe(false);
  });

  it("envoie un visiteur vers l’inscription puis le générateur, un membre directement au générateur", () => {
    expect(photoSuggestionTryTarget(true)).toEqual({ path: "/(tabs)/photos", rememberNext: false });
    expect(photoSuggestionTryTarget(false)).toEqual({ path: "/login?mode=signup", rememberNext: true });
  });

  it("ne promet rien de faux : les photos ne réservent aucun crédit", () => {
    const routers = readFileSync(new URL("../server/routers.ts", import.meta.url), "utf8");
    const createImage = routers.slice(routers.indexOf("createImage:"), routers.indexOf("editPhoto:"));
    const editPhoto = routers.slice(routers.indexOf("editPhoto:"), routers.indexOf("createVideo:"));
    expect(createImage).toContain('kind: "image"');
    expect(createImage).not.toContain("creditCost");
    expect(editPhoto).toContain('kind: "image"');
    expect(editPhoto).not.toContain("creditCost");
    expect(readFileSync(new URL("../docs/pricing.md", import.meta.url), "utf8")).toContain("Photos : gratuites");
  });

  it("est montée une seule fois à la racine et suit l’ouverture de session (sessionStorage sur le web)", () => {
    const layout = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
    expect(layout.match(/<PhotoSuggestion \/>/g)?.length).toBe(1);
    const session = readFileSync(new URL("../lib/photo-suggestion-session.ts", import.meta.url), "utf8");
    expect(session).toContain("window.sessionStorage");
    expect(session).not.toContain("localStorage");
  });
});
