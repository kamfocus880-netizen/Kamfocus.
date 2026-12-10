import { usePathname } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { trpc } from "@/lib/trpc";

/**
 * Compte les pages vues du site web pour les statistiques Admin (aucun cookie, aucune donnée saisie).
 * Le serveur déduit le pays et la ville sans conserver l’adresse IP. Rien n’est envoyé depuis l’application mobile.
 */
export function VisitTracker() {
  const pathname = usePathname();
  const track = trpc.analytics.trackVisit.useMutation();
  const lastPath = useRef<string | null>(null);
  const firstVisit = useRef(true);
  const mutate = track.mutate;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || !pathname) return;
    if (lastPath.current === pathname) return;
    const timer = setTimeout(() => {
      lastPath.current = pathname;
      try {
        let timezone: string | null = null;
        try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null; } catch { timezone = null; }
        mutate({
          path: pathname.slice(0, 300),
          referrer: firstVisit.current && typeof document !== "undefined" && document.referrer ? document.referrer.slice(0, 500) : null,
          timezone: timezone ? timezone.slice(0, 64) : null,
          language: typeof navigator !== "undefined" && navigator.language ? navigator.language.slice(0, 35) : null,
          screenWidth: Math.round(window.screen?.width ?? window.innerWidth ?? 0) || null,
        }, { onError: () => undefined });
        firstVisit.current = false;
      } catch {
        // Les statistiques ne doivent jamais gêner la navigation.
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [pathname, mutate]);

  return null;
}
