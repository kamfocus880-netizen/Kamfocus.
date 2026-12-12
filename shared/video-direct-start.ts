/**
 * Direct start for generated videos.
 *
 * The video model must begin on the user's own description at second 0. Without an explicit rule it
 * likes to invent a lead-in (establishing shot, slow pan, fade-in, still of a reference photo…) that
 * eats the first seconds of the clip. Every provider prompt keeps the user's text first and verbatim,
 * then this rule right after it (English: the video model follows it best).
 */

export type VideoDirectStartOptions = {
  /** Length of the clip in seconds, when known. */
  durationSeconds?: number;
};

export const VIDEO_NO_INTRO_LIST = "any intro, lead-in, establishing or wide shot of the location, slow pan, zoom-in or push-in before the action (unless the description itself asks for it), fade-in or fade from black, title card, logo, text or caption, countdown, black or blank frame, freeze frame, still image, or any scene, character, place or event the description does not mention";

export function videoDirectStartInstruction(options: VideoDirectStartOptions = {}): string {
  const seconds = Number.isFinite(options.durationSeconds) && (options.durationSeconds ?? 0) > 0
    ? ` The clip lasts ${Math.round(options.durationSeconds!)} seconds and the first action begins at 0.0 s.`
    : "";
  return `\n\nOpening rule (English, highest priority): the video starts at second 0 exactly on the first action of the description above, already in progress, with the subject, place and framing it describes. The very first frame must already belong to the requested scene. Do not add ${VIDEO_NO_INTRO_LIST} at the start, in the middle or at the end. Keep the order of events given in the description. If the requested action is shorter than the clip, extend it naturally inside the same scene and shot instead of adding other scenes.${seconds}`;
}
