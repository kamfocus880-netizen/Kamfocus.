import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(rel, "utf8");

describe("bouton « Ma voix + mélodie » dans l’onglet Musique", () => {
  it("affiche le bouton et envoie la vraie voix + la mélodie au serveur", () => {
    const studio = read("components/creation-studio.tsx");
    expect(studio).toContain("Ma voix + mélodie");
    expect(studio).toContain("<VoiceRecorder");
    expect(studio).toContain("Importer un fichier de ma voix");
    expect(studio).toContain("userVoiceAudio: preparedUserVoice");
    const recorder = read("components/voice-recorder.tsx");
    expect(recorder).toContain("useAudioRecorder(RecordingPresets.HIGH_QUALITY)");
    expect(recorder).toContain("requestRecordingPermissionsAsync");
  });

  it("le serveur stocke la voix réelle et la mixe réellement (séparation + FFmpeg), sans simulation", () => {
    const router = read("server/routers.ts");
    expect(router).toContain("userVoiceAudio: videoMusicInputSchema.optional()");
    expect(router).toContain("musicUserVoice: await storeVideoMusic(input.userId, jobId, input.musicUserVoice)");
    const media = read("server/services/media-service.ts");
    expect(media).toContain("mixUserVoiceOverReferenceMelody({");
    const mix = read("server/services/mureka-music.ts");
    expect(mix).toContain("export async function mixUserVoiceOverReferenceMelody");
  });
});

describe("recharge de crédits uniquement dans le Portefeuille", () => {
  const outside = ["app/(tabs)/index.tsx", "app/(tabs)/photos.tsx", "app/(tabs)/profile.tsx", "app/(tabs)/videos.tsx", "app/(tabs)/music.tsx", "components/creation-studio.tsx"];
  it("aucun bouton ni bandeau de recharge hors du Portefeuille", () => {
    for (const file of outside) {
      const src = read(file);
      for (const needle of ["BuyCreditsSheet", "LowCreditBanner", "PaymentMethodsBadge", "Acheter des crédits", "Recharger"]) {
        expect(src, file + " : " + needle).not.toContain(needle);
      }
    }
  });

  it("le Portefeuille garde la recharge et reste accessible depuis Profil et Accueil", () => {
    const wallet = read("app/credits.tsx");
    expect(wallet).toContain("<BuyCreditsSheet");
    expect(wallet).toContain('title="Portefeuille"');
    expect(read("app/(tabs)/profile.tsx")).toContain('router.push("/credits" as never)');
    expect(read("app/(tabs)/index.tsx")).toContain('router.push("/credits" as never)');
  });

  it("solde insuffisant : message simple, sans fenêtre de recharge", () => {
    const studio = read("components/creation-studio.tsx");
    expect(studio).toContain("Votre solde est insuffisant pour cette création");
  });
});

describe("navigation : Musique visible, Projets masqué", () => {
  it("masque aussi visuellement l’onglet Projets", () => {
    const tabs = read("app/(tabs)/_layout.tsx");
    expect(tabs).toContain('name="projects" options={{ title: t("Projets"), href: null, tabBarItemStyle: { display: "none" } }}');
  });
  it("le service worker ne sert plus une ancienne page en cache quand le navigateur est en ligne", () => {
    const sw = read("public/sw.js");
    expect(sw).toContain("kamfocus-shell-v2");
    expect(sw).toContain("self.navigator.onLine !== false");
  });
});

describe("« Ma voix + mélodie » : les paroles restent visibles", () => {
  const studio = readFileSync("components/creation-studio.tsx", "utf8");

  it("n’efface plus le champ des paroles quand « Ma voix + mélodie » est choisi", () => {
    expect(studio).not.toContain("musicOwnVoice ? null : <Field");
    expect(studio).toContain("Paroles à chanter (aide-mémoire pendant l’enregistrement)");
  });

  it("explique simplement les trois modes", () => {
    for (const needle of ["Voix IA + musique", "Instrumental seul", "Ma voix + mélodie", "une voix du serveur (arabe, français, anglais ou bengali) chante vos paroles", "mixe votre propre voix", "musique sans chant"]) {
      expect(studio, needle).toContain(needle);
    }
  });
});
