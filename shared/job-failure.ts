/**
 * Maps the (already sanitised) failure text a worker stored for a job to a short, safe
 * message the user can act on. Raw provider text is never returned to clients.
 */
export type JobFailureReason = "quota" | "access" | "temporary" | "content" | "source" | "expired" | "storage" | "unknown";

export const JOB_FAILURE_MESSAGES: Record<JobFailureReason, string> = {
  quota: "Le service de création est saturé ou sa limite est atteinte. Réessayez plus tard.",
  access: "Le service de création n’est pas encore disponible pour ce compte. Le support doit vérifier la configuration.",
  temporary: "Le service de création a rencontré un incident temporaire. Réessayez dans quelques minutes.",
  content: "La demande a été refusée par les règles de sécurité du service. Modifiez la description ou les photos.",
  source: "La durée ou le clip choisi n’est pas accepté. Vérifiez la durée et la vidéo source.",
  storage: "La vidéo est prête mais n’a pas pu être enregistrée. Le support doit vérifier le stockage. Réessayez plus tard.",
  expired: "Le résultat n’est plus récupérable chez le fournisseur. Relancez la création.",
  unknown: "La création n’a pas abouti. Réessayez plus tard.",
};

export function classifyJobFailure(message: string | null | undefined): JobFailureReason | null {
  if (!message) return null;
  const text = message.toUpperCase();
  if (/CONSERVATION DES M[ÉE]DIAS|N.A PAS PU [ÊE]TRE ENREGISTR|ENVOI DU FICHIER|ADRESSE D.ENVOI|M[ÉE]DIA N.EST PAS DISPONIBLE/.test(text)) return "storage";
  if (/QUOTA|LIMITE DE D[ÉE]BIT|CR[ÉE]DITS GRATUITS|RESOURCE_EXHAUSTED|\b429\b/.test(text)) return "quota";
  if (/PERMISSION_DENIED|UNAUTHENTICATED|HTTP (?:401|403)\b|CL[ÉE] GOOGLE GEMINI N.EST PAS DISPONIBLE|NOT_FOUND|HTTP 404\b/.test(text)) return "access";
  if (/SAFETY|BLOCKED|S[ÉE]CURIT[ÉE]|POLICY|HTTP 451\b/.test(text)) return "content";
  if (/DUR[ÉE]E CHOISIE|VID[ÉE]O VALIDE|INVALID_ARGUMENT|FAILED_PRECONDITION|HTTP 400\b/.test(text)) return "source";
  if (/INTROUVABLE OU EXPIR|ANCIENNE API|EXPIR[ÉE]/.test(text)) return "expired";
  if (/TEMPORAIRE|ASSEMBLAGE|CONTINUIT[ÉE]|UNAVAILABLE|DEADLINE_EXCEEDED|INTERNAL|\bHTTP 5\d\d\b|D[ÉE]LAI AUTORIS/.test(text)) return "temporary";
  return "unknown";
}

export function userFacingJobFailure(message: string | null | undefined): string | null {
  const reason = classifyJobFailure(message);
  return reason ? JOB_FAILURE_MESSAGES[reason] : null;
}
