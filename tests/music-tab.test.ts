import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(rel, "utf8");

describe("onglet Musique à la place de l’onglet Projets", () => {
  it("affiche Musique dans la barre d’onglets et masque Projets sans supprimer sa route", () => {
    const tabs = read("app/(tabs)/_layout.tsx");
    expect(tabs).toContain('<Tabs.Screen name="music" options={{ title: t("Musique") }} />');
    expect(tabs).toContain('name="projects" options={{ title: t("Projets"), href: null, tabBarItemStyle: { display: "none" } }}');
    expect(tabs).not.toContain('<Tabs.Screen name="projects" options={{ title: t("Projets") }} />');
    // Ordre : Accueil, Photos, Vidéos, Musique, Profil.
    const order = ["index", "photos", "videos", "music", "profile"].map((name) => tabs.indexOf(`<Tabs.Screen name="${name}"`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(existsSync("app/(tabs)/projects.tsx")).toBe(true);
  });

  it("ouvre directement le studio de génération de musique depuis l’onglet Musique", () => {
    expect(read("app/(tabs)/music.tsx")).toContain('<CreationStudio section="music" />');
    expect(read("app/(tabs)/videos.tsx")).toContain('<CreationStudio section="video" />');
    const studio = read("components/creation-studio.tsx");
    for (const needle of ["Voix IA + musique", "Instrumental seul", "Chanson de référence audio (facultatif)", "createMusic.mutateAsync", "referenceAudio: preparedReferenceAudio"]) {
      expect(studio, needle).toContain(needle);
    }
    // Plus de sélecteur Vidéo / Musique dans l’onglet Vidéos : la musique a son propre onglet.
    expect(studio).not.toContain('setMode("music")');
    expect(studio).toContain('router.push("/(tabs)/music" as never)');
  });

  it("garde l’accès à Mes projets depuis Profil et depuis l’onglet Musique", () => {
    expect(read("app/(tabs)/profile.tsx")).toContain('router.push("/(tabs)/projects" as never)');
    expect(read("components/creation-studio.tsx")).toContain('router.push("/(tabs)/projects" as never)');
  });
});
