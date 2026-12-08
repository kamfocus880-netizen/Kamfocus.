import { LegalPage } from "@/components/legal-page";
import { LegalStaticArticle } from "@/components/legal-static";
import { TERMS_OF_SERVICE } from "@/shared/legal-content";
import { useHydrated } from "@/lib/use-hydrated";

// The static HTML export contains the French text (readable without JavaScript); once the app
// runs in the browser, the localized interactive page replaces it.
export default function TermsScreen() {
  const hydrated = useHydrated();
  if (!hydrated) {
    return <LegalStaticArticle document={TERMS_OF_SERVICE.fr} otherHref="/privacy" otherTitle="Politique de confidentialité" />;
  }
  return <LegalPage documents={TERMS_OF_SERVICE} otherHref="/privacy" otherTitle="Politique de confidentialité" />;
}
