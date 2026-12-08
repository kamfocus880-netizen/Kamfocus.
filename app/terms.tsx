import { LegalPage } from "@/components/legal-page";
import { TERMS_OF_SERVICE } from "@/shared/legal-content";

export default function TermsScreen() {
  return <LegalPage documents={TERMS_OF_SERVICE} otherHref="/privacy" otherTitle="Politique de confidentialité" />;
}
