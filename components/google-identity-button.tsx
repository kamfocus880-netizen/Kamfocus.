/** Mobile (Android/iOS) : la connexion Google reste la redirection Supabase. Voir google-identity-button.web.tsx. */
export type GoogleIdentityButtonProps = {
  clientId: string;
  signup: boolean;
  locale: string;
  disabled?: boolean;
  onCredential: (credential: string, rawNonce: string) => void;
  onError: () => void;
};

export function GoogleIdentityButton(_props: GoogleIdentityButtonProps) {
  return null;
}
