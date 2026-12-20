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
      "Tempo: 120 BPM",
      "Instruments: Son authentique de clavier arrangeur oriental de mariage et de fête de N'Djamena (synthétiseur arrangeur Yamaha / Korg / Casio joué en one-man-band : chaleureux, énergique, médiums en avant, ni Afrobeats 808 moderne ni groupe folklorique acoustique). Rythme : beat de boîte à rythmes quantifié, entraînant et galopant, avec kick électronique punchy, roulements rapides et continus en doubles-croches de darbuka, bongo et tam-tam synthétiques, claquements de mains électroniques nets et secs en contretemps. Basse : basse synthé FM ronde et rebondissante jouant des motifs walking rythmiques dans le médium-grave (pas de graves 808 profonds et grondants). Mélodie : lead lumineux et nasillard d'orgue électrique / accordéon synthé, stabs de cuivres synthé staccato percutants, accents de flûte synthé ou de cordes synthé. Gamme pentatonique arabe tchado-soudanaise avec de légères notes de passage de maqam arabe (Bayati / Rast) sur une harmonie de tonique statique et hypnotique. Voix : chant masculin solo, énergique, légèrement rauque et granuleux, bien en avant, phrasé rythmique rapide avec de courtes mélismes émouvantes en fin de phrase, voix naturelle avec réverbe de salle live chaleureuse et écho (pas d'Auto-Tune robotique, pas de grand chœur pop).",
      "Groove: Fanani tchadien de mariage et de fête populaire de N'Djamena, son clavier arrangeur live : tempo dansant rapide autour de 120 BPM au rebond galopant, accompagnement automatique de clavier arrangeur, appel-réponse incessant et serré entre la voix et le clavier : le chanteur livre une phrase et le clavier répond aussitôt par un riff rapide et virtuose d'orgue synthé ou de cuivres synthé. Énergie festive, dansante et entraînante ; mix chaud et médiums en avant, voix naturelle au premier plan, clavier qui dialogue en permanence avec le chant.",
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
