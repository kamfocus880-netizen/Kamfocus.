import { LegalPage } from "@/components/legal-page";
import { DATA_DELETION } from "@/shared/legal-content";

export default function DataDeletionScreen() {
  return <LegalPage documents={DATA_DELETION} otherHref="/privacy" otherTitle="Politique de confidentialité" canonicalPath="/data-deletion" />;
}
