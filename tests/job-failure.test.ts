import { describe, expect, it } from "vitest";
import { JOB_FAILURE_MESSAGES, classifyJobFailure, userFacingJobFailure } from "../shared/job-failure";

describe("motifs d’échec montrés à l’utilisateur", () => {
  it.each([
    ["Google Gemini Omni Flash a atteint son quota ou sa limite de débit (RESOURCE_EXHAUSTED).", "quota"],
    ["Google Gemini Omni Flash a atteint son quota ou sa limite de débit.", "quota"],
    ["Google a refusé le démarrage de la génération vidéo. Google Gemini Omni Flash a refusé la requête (HTTP 403).", "access"],
    ["La génération vidéo Google Gemini Omni Flash a échoué (PERMISSION_DENIED).", "access"],
    ["La clé Google Gemini n’est pas disponible côté serveur.", "access"],
    ["La génération vidéo Google Gemini Omni Flash a échoué (INVALID_ARGUMENT).", "source"],
    ["La durée choisie est plus courte que la vidéo à modifier. Choisissez une durée au moins égale à celle du clip.", "source"],
    ["Google Gemini Omni Flash a rencontré une erreur temporaire (UNAVAILABLE).", "temporary"],
    ["Le rendu vidéo n’a pas abouti dans le délai autorisé.", "temporary"],
    ["La conservation des médias n’est pas disponible.", "storage"],
    ["Le fichier n’a pas pu être enregistré.", "storage"],
    ["L’interaction vidéo Google est introuvable ou expirée; son rendu ne peut pas être récupéré.", "expired"],
    ["Quelque chose d’inattendu.", "unknown"],
  ] as const)("%s → %s", (message, reason) => {
    expect(classifyJobFailure(message)).toBe(reason);
    expect(userFacingJobFailure(message)).toBe(JOB_FAILURE_MESSAGES[reason]);
  });

  it("ne renvoie rien sans message et ne laisse jamais passer le texte brut du fournisseur", () => {
    expect(userFacingJobFailure(null)).toBeNull();
    const raw = "Google Gemini Omni Flash a refusé la requête (HTTP 400) clé=AIzaSECRET";
    expect(userFacingJobFailure(raw)).not.toContain("AIza");
  });
});
