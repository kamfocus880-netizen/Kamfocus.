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
      "Tempo: 112 BPM",
      "Instruments: TRIPLET SHUFFLE RHYTHM IN COMPOUND 6/8 — every beat is divided into THREE equal triplet eighth notes (ONE-two-three, ONE-two-three), a lilting, galloping ternary swing like the Sudanese/Chadian daluka and tum-tum rhythm; absolutely NOT straight sixteenth notes, NOT a straight 4/4 pop beat. Son brut de clavier arrangeur oriental de fête tchadienne, direct, un peu lo-fi, médiums en avant, léger grain de sono de fête (pas de production pop occidentale léchée, pas d'Afrobeats). Percussions : boîte à rythmes vintage de clavier arrangeur au son sec, grosse caisse sur chaque temps ternaire, darbuka et daluka qui roulent en triolets continus « dum - tek tek, dum - tek tek », claquements de mains synthétiques secs sur les contretemps, petits toms synthétiques. Basse : basse synthé de clavier rebondissante jouant en croches de triolet, motif répétitif hypnotique. Mélodie : presets fins et brillants de clavier Casio / Yamaha : orgue nasillard, accordéon synthé, stabs de cuivres synthé, cordes synthé, riffs courts, rapides et répétitifs en gamme pentatonique tchado-soudanaise aux couleurs de maqam, phrasés en triolets. Voix : chant en arabe tchadien, voix naturelle sans Auto-Tune, légèrement nasillarde, vibrato et mélismes sahélo-arabes ; appel-réponse serré entre le chanteur solo et un petit chœur qui répond immédiatement ; le clavier répond entre les phrases.",
      "Groove: Fanani tchadien authentique, ternary 6/8 triplet groove around 112 BPM (dotted-quarter pulse), rolling « dum-tek-tek » shuffle, hypnotic and repetitive, festive. Mix brut, live, médiums en avant, peu de sous-graves, réverbe plate et écho sur la voix.",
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
