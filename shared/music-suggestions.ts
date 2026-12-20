/**
 * Suggestions de styles pour le mode Musique (Vidéos → Musique).
 * Un appui sur un style place son brief dans le champ « Ambiance musicale ».
 * Les détails que l’utilisateur a écrits sont conservés sous « Détails supplémentaires : … »,
 * comme dans la maquette « Génération Musique - Kamfocus ».
 */

export const MUSIC_STYLE_IDS = ["orgone-funk", "tchadien-fanani", "afrobeat", "modern-sahel", "soul-instrumental"] as const;
export type MusicStyleId = (typeof MUSIC_STYLE_IDS)[number];

export type MusicStyleSuggestion = {
  id: MusicStyleId;
  label: string;
  brief: string;
};

export const MUSIC_EXTRA_DETAILS_LABEL = "Détails supplémentaires :";

export const MUSIC_STYLE_SUGGESTIONS: ReadonlyArray<MusicStyleSuggestion> = [
  {
    id: "orgone-funk",
    label: "Orgone Funk / Soul",
    brief: [
      "Style: Orgone Funk / Soul",
      "Tempo: 98 BPM",
      "Instruments: Basse électrique chaude et ronde, batterie tight (kick sur 1 & 3, snare sur 2 & 4), orgue/clavinet, guitare rythmique légère.",
      "Groove: Pocket funk moderne, très dansant et organique.",
    ].join("\n"),
  },
  {
    id: "tchadien-fanani",
    label: "Tchadien Fanani",
    brief: [
      "Style: Musique Tchadienne Fanani (style fanani)",
      "Tempo: 100 BPM",
      "Instruments: Production studio numérique moderne, propre et soignée (pas de son lo-fi, boueux ni de groupe acoustique live) : grosse caisse électronique profonde et punchy qui porte la syncope, rimshots boisés secs et claps synthétiques sur les contretemps et subdivisions syncopées, shakers rapides en doubles-croches continues qui donnent l'élan ; sub-basse électronique profonde, ronde, mélodique et très syncopée, verrouillée sur la grosse caisse ; synthé staccato brillant et pincé (arpèges et riffs rythmiques aigus façon guitare électrique étouffée ou kora) et nappes de synthé atmosphériques chaudes et tenues qui gonflent au refrain. Voix : chant principal mélodique, doux, chaud, légèrement nasal, qui suit le rythme syncopé avec de légers mélismes en fin de phrase ; Auto-Tune stylistique net et assumé ; mix vocal studio mouillé avec une réverbération luxuriante et des échos/delays bien audibles en fin de phrase ; discrètes ad-libs d'ambiance en intro ; chœurs larges superposés, harmonies et unissons au refrain.",
      "Groove: Fanani tchadien moderne / pop sahélienne / Afrobeats : rebond roulant très syncopé, mid-tempo dansant en 4/4, entraînant, émouvant, chaleureux et sincère (pas de four-on-the-floor, pas de folk acoustique). Mix et mastering studio moderne radio-ready : bas du spectre punchy et présent (grosse caisse et sub-basse ancrées au centre), aigus nets et brillants (shakers, synthés pincés, voix accordée), champ stéréo large (shakers, nappes, chœurs panoramiques).",
    ].join("\n"),
  },
  {
    id: "afrobeat",
    label: "Afrobeat Groove",
    brief: [
      "Style: Afrobeat moderne",
      "Tempo: 108 BPM",
      "Instruments: Batterie complexe, basse groovy, guitare, cuivres discrets, percussion.",
      "Groove: Énergique et hypnotique.",
    ].join("\n"),
  },
  {
    id: "modern-sahel",
    label: "Modern Sahel",
    brief: [
      "Style: Modern Sahel",
      "Tempo: 100 BPM",
      "Instruments: Percussions africaines, basse profonde, synthé chaud, shaker.",
      "Groove: Fluide et dansant.",
    ].join("\n"),
  },
  {
    id: "soul-instrumental",
    label: "Soul Instrumental",
    brief: [
      "Style: Soul Instrumental",
      "Tempo: 92 BPM",
      "Instruments: Basse chaude, batterie douce et groovy, orgue Hammond / piano électrique Rhodes, guitare soul, cuivres feutrés.",
      "Groove: Chaleureux, fluide et organique.",
    ].join("\n"),
  },
];

export function musicStyleSuggestion(id: MusicStyleId | null | undefined): MusicStyleSuggestion | undefined {
  return id ? MUSIC_STYLE_SUGGESTIONS.find((style) => style.id === id) : undefined;
}

/**
 * Splits the current music prompt into the brief of the style it starts with (if any) and the user's own details.
 */
export function splitMusicPrompt(prompt: string): { styleId: MusicStyleId | null; extra: string } {
  const text = prompt.trim();
  for (const style of MUSIC_STYLE_SUGGESTIONS) {
    if (text === style.brief) return { styleId: style.id, extra: "" };
    if (text.startsWith(style.brief)) {
      const rest = text.slice(style.brief.length).trim();
      const extra = rest.startsWith(MUSIC_EXTRA_DETAILS_LABEL) ? rest.slice(MUSIC_EXTRA_DETAILS_LABEL.length).trim() : rest;
      return { styleId: style.id, extra };
    }
  }
  return { styleId: null, extra: text };
}

/** The style whose brief currently starts the prompt, or null. */
export function activeMusicStyle(prompt: string): MusicStyleId | null {
  return splitMusicPrompt(prompt).styleId;
}

/**
 * Applies a style to the current prompt. Tapping the already selected style removes its brief and keeps the details.
 * Details typed by the user (or kept from a previous style) are preserved.
 */
export function applyMusicStyleSuggestion(prompt: string, id: MusicStyleId): string {
  const style = musicStyleSuggestion(id);
  if (!style) return prompt;
  const { styleId, extra } = splitMusicPrompt(prompt);
  if (styleId === id) return extra;
  return extra ? style.brief + "\n\n" + MUSIC_EXTRA_DETAILS_LABEL + " " + extra : style.brief;
}
