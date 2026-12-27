import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  countSongSections,
  sanitizeMurekaStylePrompt,
  validateGeminiArrangement,
} from "../server/services/music-arranger";

describe("analyseur et réorganisateur IA de chanson & mélodie (Gemini -> Mureka)", () => {
  const arabicLyrics = [
    "وقت اللايف يفتح",
    "في وجوه كتار يمرّوا",
    "لكن في نور واحد قاعد ما يغيب",
    "الغناية دي ليكي إنتي",
    "إيلاف ديور",
    "",
    "يا إيلاف ديور",
    "حفرتي إسمك في حياتي",
    "شكراً على القوّة، شكراً على المحبّة",
  ].join("\n");

  it("valide une réorganisation arabe structurée et supprime les didascalies anglaises entre parenthèses", () => {
    const result = validateGeminiArrangement(arabicLyrics, {
      detectedLanguage: "Sudanese Arabic",
      languageCode: "ar",
      referenceAnalysis: {
        genre: "Sudanese Pop",
        tempoBpm: 125,
        grooveFeel: "upbeat rhythmic bounce",
        phrasingCadence: "short melodic phrases",
        mood: "joyful",
        instruments: "oud, percussion",
      },
      arrangedLyrics: [
        "[Intro]",
        "(Rhythmic percussion and oud melody)",
        "يا إيلاف ديور",
        "",
        "[Verse 1]",
        "وقت اللايف يفتح، وجوه كتار يمرّوا",
        "لكن في نور واحد قاعد ما يغيب",
        "الغناية دي ليكي إنتي يا إيلاف ديور",
        "",
        "[Chorus]",
        "يا إيلاف ديور حفرتي إسمك في حياتي",
        "شكراً على القوّة شكراً على المحبّة",
      ].join("\n"),
      murekaStylePrompt: "Sudanese Pop song, expressive melodic Arabic singing, soaring chorus, clear Arabic pronunciation, never English",
    });

    expect(result).not.toBeNull();
    expect(result?.usedGemini).toBe(true);
    expect(result?.languageCode).toBe("ar");
    expect(result?.sectionCount).toBe(3);
    expect(result?.referenceAnalysis?.tempoBpm).toBe(125);
    expect(result?.arrangedLyrics).not.toContain("(Rhythmic percussion and oud melody)");
    expect(result?.arrangedLyrics).toContain("[Chorus]");
    expect(result?.arrangedLyrics).toContain("إيلاف ديور");
    // Recitation trigger words & foreign language names are stripped from Mureka style prompt
    expect(result?.murekaStylePrompt.toLowerCase()).not.toContain("pronunciation");
    expect(result?.murekaStylePrompt.toLowerCase()).not.toContain("english");
  });

  it("refuse une sortie qui traduit ou mélange une chanson arabe en anglais/français", () => {
    const translated = validateGeminiArrangement(arabicLyrics, {
      detectedLanguage: "English",
      languageCode: "en",
      referenceAnalysis: null,
      arrangedLyrics: "[Verse 1]\nWhen the live opens many faces pass by\n[Chorus]\nThank you for the strength and love",
      murekaStylePrompt: "Pop song, melodic singing",
    });
    expect(translated).toBeNull();
  });

  it("refuse une sortie tronquée qui perd l’essentiel des paroles", () => {
    const truncated = validateGeminiArrangement(arabicLyrics, {
      detectedLanguage: "Arabic",
      languageCode: "ar",
      referenceAnalysis: null,
      arrangedLyrics: "[Chorus]\nيا إيلاف ديور",
      murekaStylePrompt: "Arabic pop song, melodic singing",
    });
    expect(truncated).toBeNull();
  });

  it("nettoie les mots déclencheurs de récitation et les langues étrangères dans le prompt Mureka", () => {
    const clean = sanitizeMurekaStylePrompt(
      "Arabic song, clear Arabic pronunciation, lock every syllable, tight rhythmic phrasing, no French or English, soaring melodic chorus",
      true,
    );
    expect(clean.toLowerCase()).not.toContain("pronunciation");
    expect(clean.toLowerCase()).not.toContain("syllable");
    expect(clean.toLowerCase()).not.toContain("french");
    expect(clean.toLowerCase()).not.toContain("english");
    expect(clean).toContain("soaring melodic chorus");
  });

  it("compte correctement les sections standard", () => {
    expect(countSongSections("[Intro]\na\n[Verse 1]\nb\n[Chorus]\nc\n[Outro]\nd")).toBe(4);
  });

  it("est bien branché dans generateMurekaMusic", () => {
    const mureka = readFileSync("server/services/mureka-music.ts", "utf8");
    expect(mureka).toContain("analyzeAndArrangeSongForMureka");
    expect(mureka).toContain("Analyse IA des paroles et de la mélodie…");
  });
});

describe("APK Android : import et écoute audio natifs + configuration EAS", () => {
  it("permet d’importer et d’écouter un fichier audio nativement sur Android (sans blocage web-only)", () => {
    const picker = readFileSync("components/video-music-picker.tsx", "utf8");
    expect(picker).toContain('import("expo-document-picker")');
    expect(picker).toContain('import("expo-file-system/legacy")');
    expect(picker).toContain("useAudioPlayer(music.previewUrl)");
    expect(picker).not.toContain("L’import de musique depuis le stockage est disponible sur le navigateur.");
  });

  it("déclare expo-document-picker et EXPO_PUBLIC_API_BASE_URL=https://kamfocus.com dans eas.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["expo-document-picker"]).toBeTruthy();
    const eas = JSON.parse(readFileSync("eas.json", "utf8")) as { build: { preview: { env?: Record<string, string> } } };
    expect(eas.build.preview.env?.EXPO_PUBLIC_API_BASE_URL).toBe("https://kamfocus.com");
  });

  it("conserve les paroles arabes d’origine et verrouille la langue pour Mureka", () => {
    const src = readFileSync("server/services/music-arranger.ts", "utf8");
    expect(src).toContain("Keep EVERY sung word 100% in the user's original language");
    expect(src).toContain("SERVER VOICE LOCK: ARABIC");
    expect(src).toContain("SERVER VOICE LOCK: BENGALI");
    expect(src).toContain("SERVER VOICE LOCK: ENGLISH");
  });
});
