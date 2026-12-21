import { PublicPageHead } from "@/components/public-page-head";
import { AuthPanel } from "@/components/auth-panel";
import { useLocalSearchParams } from "expo-router";

/**
 * Page /login conservée pour les liens directs et les retours OAuth.
 * Le formulaire lui-même est le composant unifié Connexion / Créer un compte (components/auth-panel.tsx),
 * également utilisé par la fenêtre de connexion et par l’onglet Profil des visiteurs.
 */
export default function EmailLoginScreen() {
  // ?mode=signup (ex. suggestion « Essayer » d’un visiteur) : ouvrir directement l’inscription.
  const params = useLocalSearchParams<{ mode?: string }>();
  return (
    <>
      <PublicPageHead page="login" />
      <AuthPanel initialMode={params.mode === "signup" ? "signup" : "signin"} />
    </>
  );
}
