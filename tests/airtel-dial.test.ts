import { describe, expect, it } from "vitest";
import { buildAirtelDialUri, buildAirtelUssd, parseAirtelAmount, paymentReferenceSchema } from "../shared/payments";

describe("Airtel USSD utilisateur", () => {
  it("encode le code exact fourni et le # sans lancement d'appel", () => {
    expect(buildAirtelUssd(1000)).toBe("*436*3*1*1*66698848*1000*1*1#");
    expect(buildAirtelDialUri(1000)).toBe("tel:*436*3*1*1*66698848*1000*1*1%23");
  });
  it("borne les montants et refuse les caractères injectés", () => {
    for (const value of ["0", "-10", "99", "50001", "1e3", "1000#*", "1000.50", "1000 FCFA", "1 000"]) expect(() => parseAirtelAmount(value)).toThrow();
    expect(parseAirtelAmount("100")).toBe(100);
    expect(parseAirtelAmount("50000")).toBe(50000);
    for (const amount of [NaN, Infinity, 350.5, -1]) expect(() => buildAirtelDialUri(amount)).toThrow();
  });
  it("normalise une référence et refuse téléphone/code/texte de message", () => {
    expect(paymentReferenceSchema.parse(" abc123-x ")).toBe("ABC123-X");
    for (const value of ["66698848", "23566698848", "+23566698848", "1234", "Bonjour tel 66698848", "<script>"]) expect(paymentReferenceSchema.safeParse(value).success).toBe(false);
  });
});
