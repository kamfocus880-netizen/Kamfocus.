import { LegalPage } from "@/components/legal-page";
import { PRIVACY_POLICY } from "@/shared/legal-content";

export default function PrivacyScreen() {
  return <LegalPage documents={PRIVACY_POLICY} otherHref="/terms" otherTitle="Conditions d’utilisation" />;
}
