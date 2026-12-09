import { describe, expect, it } from "vitest";
import { isRtlLocale, localizeError, localizeStoredText, resolveAppLocale, translateUiText } from "../lib/localization/core";
import { MEMBER_NOTIFICATION_TEXT } from "../server/services/notifications";
import { uiCatalog } from "../lib/localization/catalog";
import { JOB_FAILURE_MESSAGES } from "../shared/job-failure";

const LOCALES = ["en", "ar", "bn"] as const;

const samples = [
  MEMBER_NOTIFICATION_TEXT.paymentStarted("airtel", "5 000 FCFA", 5000),
  MEMBER_NOTIFICATION_TEXT.paymentStarted("moov", "1 000 FCFA", 1),
  MEMBER_NOTIFICATION_TEXT.paymentStarted("crypto", "12 USDT", 7272),
  MEMBER_NOTIFICATION_TEXT.creditReceived(5000, "airtel"),
  MEMBER_NOTIFICATION_TEXT.creditReceived(1, "bonus"),
  MEMBER_NOTIFICATION_TEXT.creditReceived(300, "crypto"),
  MEMBER_NOTIFICATION_TEXT.paymentRejected("moov"),
  ...(["image", "video", "music", "autre"] as const).flatMap((kind) => [
    MEMBER_NOTIFICATION_TEXT.generationStarted(kind, 0),
    MEMBER_NOTIFICATION_TEXT.generationStarted(kind, 120),
    MEMBER_NOTIFICATION_TEXT.generationReady(kind),
    MEMBER_NOTIFICATION_TEXT.generationFailed(kind),
    MEMBER_NOTIFICATION_TEXT.generationFailed(kind, 120),
  ]),
  MEMBER_NOTIFICATION_TEXT.feedPost(""),
  MEMBER_NOTIFICATION_TEXT.feedPost("Nouvelle photo publiée."),
  MEMBER_NOTIFICATION_TEXT.feedPost("Nouvelle vidéo publiée."),
];

describe("textes enregistrés par le serveur (notifications)", () => {
  it("chaque titre et chaque message est traduit en anglais, arabe et bengali, sans espace réservé restant", () => {
    for (const sample of samples) {
      for (const text of [sample.title, sample.body]) {
        for (const locale of LOCALES) {
          const out = localizeStoredText(text, locale);
          expect(out, `${locale}: ${text}`).not.toBe(text);
          expect(out, `${locale}: ${text}`).not.toMatch(/\{[cok]?\d+\}/);
          expect(out, `${locale}: ${text}`).not.toMatch(/crédit|Votre |Nouvelle|Paiement|Génération|ont été/);
        }
      }
    }
  });

  it("garde les montants, les opérateurs et traduit le type de création", () => {
    const body = MEMBER_NOTIFICATION_TEXT.paymentStarted("airtel", "5 000 FCFA", 5000).body;
    expect(localizeStoredText(body, "en")).toBe("Your Airtel Money payment of 5 000 FCFA (5000 credits) is recorded. Send the proof to receive your credits.");
    expect(localizeStoredText(MEMBER_NOTIFICATION_TEXT.creditReceived(1, "bonus").title, "en")).toBe("Credit received: 1 credit");
    expect(localizeStoredText(MEMBER_NOTIFICATION_TEXT.generationReady("video").body, "en")).toBe("Your video is finished. Open your projects to see it.");
  });

  it("laisse intact en français et un texte libre inconnu (par exemple un aperçu de publication)", () => {
    const body = MEMBER_NOTIFICATION_TEXT.generationReady("music").body;
    expect(localizeStoredText(body, "fr")).toBe(body);
    expect(localizeStoredText("Bonjour à tous, voici ma création du jour", "en")).toBe("Bonjour à tous, voici ma création du jour");
    expect(localizeStoredText("Hello", "ar")).toBe("Hello");
  });
});

describe("langue de l’appareil, repli et messages d’erreur", () => {
  it("détecte la langue de l’appareil et retombe sur le français", () => {
    expect(resolveAppLocale("ar-TD")).toBe("ar");
    expect(resolveAppLocale("bn_BD")).toBe("bn");
    expect(resolveAppLocale("EN-us")).toBe("en");
    expect(resolveAppLocale("fr-FR")).toBe("fr");
    expect(resolveAppLocale("pt-BR")).toBe("fr");
    expect(resolveAppLocale("")).toBe("fr");
    expect(resolveAppLocale(undefined)).toBe("fr");
    expect(resolveAppLocale(null)).toBe("fr");
  });

  it("traduit les messages d’erreur du serveur et du client, jamais « Translation unavailable »", () => {
    const messages = [
      "Une connexion confirmée est requise.",
      "Trop de requêtes. Réessayez dans un moment.",
      "Code incorrect ou expiré.",
      "Cette Passkey est introuvable.",
      "La session reçue est invalide.",
      "Please login (10001)",
      "You do not have required permission (10002)",
      ...Object.values(JOB_FAILURE_MESSAGES),
    ];
    for (const message of messages) {
      for (const locale of LOCALES) {
        const out = localizeError(new Error(message), locale);
        expect(out, `${locale}: ${message}`).not.toBe(localizeError(new Error("message inconnu"), locale));
        expect(out).not.toMatch(/^(Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়)$/);
      }
    }
    expect(localizeError(new Error("Please login (10001)"), "fr")).toBe("Veuillez vous connecter.");
    expect(localizeError(new Error("Please login (10001)"), "ar")).toBe("يُرجى تسجيل الدخول.");
  });

  it("ne produit aucun libellé de repli pour les sentences des catalogues", () => {
    for (const locale of LOCALES) {
      for (const source of Object.keys(uiCatalog[locale])) {
        expect(translateUiText(source, locale)).not.toMatch(/^(Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়)$/);
      }
    }
  });

  it("l’arabe s’affiche de droite à gauche, les autres langues de gauche à droite", () => {
    expect(isRtlLocale("ar")).toBe(true);
    for (const locale of ["fr", "en", "bn"] as const) expect(isRtlLocale(locale)).toBe(false);
  });
});
