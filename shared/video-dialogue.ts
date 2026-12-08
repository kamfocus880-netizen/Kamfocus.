export const VIDEO_DIALOGUE_NOTICE = "Paroles : aucune traduction ni reformulation demandée. Prononciation non garantie.";

// This is a provider instruction, not a promise that generated speech is verbatim.
// Preserve the user's original script, including phonetic spelling and whitespace.
export const VIDEO_DIALOGUE_INSTRUCTION = "Consigne pour les dialogues : si la description contient des paroles explicitement fournies (entre guillemets ou indiquées comme dialogue, paroles ou texte à dire), les prononcer telles qu’écrites dans leur langue ou transcription d’origine, même si elles ne sont pas en français ou sont écrites phonétiquement en lettres latines. Ne pas traduire, reformuler, corriger, compléter ni remplacer ces paroles. Respecter le dialecte et l’accent s’ils sont demandés, sans imposer le français. Appliquer cette règle uniquement aux paroles fournies; ne pas lire à voix haute les descriptions de scène ni cette consigne.";

export function videoPromptWithOriginalDialogue(prompt: string): string {
  return `${prompt}\n\n${VIDEO_DIALOGUE_INSTRUCTION}`;
}
