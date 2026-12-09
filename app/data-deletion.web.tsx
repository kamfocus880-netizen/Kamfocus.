import { LegalPage } from "@/components/legal-page";
import { LegalStaticArticle } from "@/components/legal-static";
import { DATA_DELETION } from "@/shared/legal-content";
import { useHydrated } from "@/lib/use-hydrated";

// The static HTML export contains the French text (readable without JavaScript); once the app
// runs in the browser, the localized interactive page replaces it.
export default function DataDeletionScreen() {
  const hydrated = useHydrated();
  if (!hydrated) {
    return <LegalStaticArticle document={DATA_DELETION.fr} otherHref="/privacy" otherTitle="Politique de confidentialité" canonicalPath="/data-deletion" />;
  }
  return <LegalPage documents={DATA_DELETION} otherHref="/privacy" otherTitle="Politique de confidentialité" canonicalPath="/data-deletion" />;
}
