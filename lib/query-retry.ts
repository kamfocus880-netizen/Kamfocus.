/** Codes tRPC pour lesquels réessayer ne sert à rien (refus, validation, introuvable, limite). */
const NO_RETRY_CODES = new Set([
  "BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT",
  "PRECONDITION_FAILED", "PAYLOAD_TOO_LARGE", "TOO_MANY_REQUESTS", "UNPROCESSABLE_CONTENT", "METHOD_NOT_SUPPORTED",
]);

function errorCode(error: unknown): string | undefined {
  const data = (error as { data?: { code?: unknown } } | null)?.data;
  return typeof data?.code === "string" ? data.code : undefined;
}

/** Lectures : jusqu’à 2 nouvelles tentatives sur erreur réseau ou serveur, jamais sur un refus. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const code = errorCode(error);
  if (code && NO_RETRY_CODES.has(code)) return false;
  return failureCount < 2;
}

/** Attente croissante entre les tentatives : 1 s, 2 s, 4 s… plafonnée à 8 s. */
export function queryRetryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000);
}
