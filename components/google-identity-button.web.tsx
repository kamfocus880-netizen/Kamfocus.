import { useEffect, useRef } from "react";
import { createGoogleNonce, googleButtonLocale, GOOGLE_IDENTITY_SCRIPT_URL } from "@/shared/google-identity";
import type { GoogleIdentityButtonProps } from "./google-identity-button";

type GoogleId = {
  initialize(config: Record<string, unknown>): void;
  renderButton(element: HTMLElement, options: Record<string, unknown>): void;
};
type GoogleWindow = Window & { google?: { accounts?: { id?: GoogleId } } };

let scriptPromise: Promise<GoogleId> | null = null;

function loadGoogleIdentityScript(): Promise<GoogleId> {
  const existing = (window as GoogleWindow).google?.accounts?.id;
  if (existing) return Promise.resolve(existing);
  if (!scriptPromise) {
    scriptPromise = new Promise<GoogleId>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = GOOGLE_IDENTITY_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        const api = (window as GoogleWindow).google?.accounts?.id;
        if (api) resolve(api); else reject(new Error("gsi_missing"));
      };
      script.onerror = () => { scriptPromise = null; script.remove(); reject(new Error("gsi_blocked")); };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

/** Bouton officiel « Continuer avec Google » (Google Identity Services) : l’écran Google affiche kamfocus.com. */
export function GoogleIdentityButton({ clientId, signup, locale, disabled, onCredential, onError }: GoogleIdentityButtonProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const callbacks = useRef({ onCredential, onError });
  callbacks.current = { onCredential, onError };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [api, nonce] = await Promise.all([loadGoogleIdentityScript(), createGoogleNonce()]);
        const element = host.current;
        if (cancelled || !element) return;
        api.initialize({
          client_id: clientId,
          nonce: nonce.hashed,
          ux_mode: "popup",
          auto_select: false,
          cancel_on_tap_outside: true,
          callback: (response: { credential?: string }) => {
            if (response?.credential) callbacks.current.onCredential(response.credential, nonce.raw);
            else callbacks.current.onError();
          },
        });
        element.innerHTML = "";
        api.renderButton(element, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: signup ? "signup_with" : "continue_with",
          logo_alignment: "left",
          locale: googleButtonLocale(locale),
          width: Math.min(400, Math.max(200, Math.round(element.getBoundingClientRect().width) || 320)),
        });
      } catch {
        if (!cancelled) callbacks.current.onError();
      }
    })();
    return () => { cancelled = true; };
  }, [clientId, signup, locale]);

  return (
    <div
      ref={host}
      aria-disabled={disabled ? "true" : undefined}
      style={{ display: "flex", justifyContent: "center", minHeight: 44, width: "100%", opacity: disabled ? 0.5 : 1, pointerEvents: disabled ? "none" : "auto" }}
    />
  );
}
