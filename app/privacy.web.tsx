import { LegalPage } from "@/components/legal-page";
import { LegalStaticArticle } from "@/components/legal-static";
import { PRIVACY_POLICY } from "@/shared/legal-content";
import { useHydrated } from "@/lib/use-hydrated";

// The static HTML export contains the French text (readable without JavaScript); once the app
// runs in the browser, the localized interactive page replaces it.
export default function PrivacyScreen() {
  const hydrated = useHydrated();
  if (!hydrated) {
    return <LegalStaticArticle document={PRIVACY_POLICY.fr} otherHref="/terms" otherTitle="Conditions d’utilisation" />;
  }
  return <LegalPage documents={PRIVACY_POLICY} otherHref="/terms" otherTitle="Conditions d’utilisation" />;
}
