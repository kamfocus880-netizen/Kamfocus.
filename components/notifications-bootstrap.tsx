import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";
import { getCachedServerAuthUser, subscribeServerAuth, type ServerAuthUser } from "@/lib/server-auth";
import { registerForPushNotifications, resetPushRegistration, subscribeToNotificationTaps } from "@/lib/push-notifications";
import { registerPushServiceWorker, syncWebPushSubscription } from "@/lib/web-push";
import { installNotificationSoundUnlock, playNotificationSound } from "@/lib/notification-sound";
import { useLocalization } from "@/lib/localization/runtime";
import { getTRPCProxyClient } from "@/lib/trpc";
import { REFERRAL_STORAGE_KEY, parseReferralCode } from "@/shared/referral";

export function useServerUser(): ServerAuthUser | null {
  const [user, setUser] = useState<ServerAuthUser | null>(getCachedServerAuthUser());
  useEffect(() => subscribeServerAuth(setUser), []);
  return user;
}

/**
 * Registers the device for push after login, keeps Web Push persistently synced,
 * plays real in-app notification sound on incoming push, captures ?ref= links,
 * and claims referral rewards automatically after signup/login.
 */
export function NotificationsBootstrap() {
  const user = useServerUser();
  const userId = user && user.isVerified ? user.id : null;
  const { locale } = useLocalization();

  // Capture ?ref=KF... on landing so signing up later automatically credits both accounts.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get("ref");
    const parsed = parseReferralCode(refParam);
    if (parsed) {
      try { window.localStorage.setItem(REFERRAL_STORAGE_KEY, parsed.code); } catch { /* ignore */ }
    }
  }, []);

  // Unlock real Web Audio chime on first gesture + listen for Service Worker push messages.
  useEffect(() => {
    const cleanupAudio = installNotificationSoundUnlock();
    if (Platform.OS !== "web" || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return cleanupAudio;
    }
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | null;
      if (data?.type === "kamfocus:push-received") {
        playNotificationSound();
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => {
      cleanupAudio();
      navigator.serviceWorker.removeEventListener("message", onSwMessage);
    };
  }, []);

  // Web: register SW and keep subscription persistently synced on login, focus, and tab return.
  useEffect(() => { void registerPushServiceWorker(); }, []);
  useEffect(() => {
    if (userId === null) return;
    const sync = () => { void syncWebPushSubscription(locale).catch(() => undefined); };
    sync();
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof document === "undefined") return;
    const onVisibility = () => { if (document.visibilityState === "visible") sync(); };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [userId, locale]);

  // Auto-claim pending referral code once authenticated.
  useEffect(() => {
    if (userId === null || Platform.OS !== "web" || typeof window === "undefined") return;
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(REFERRAL_STORAGE_KEY); } catch { stored = null; }
    if (!stored) return;
    const parsed = parseReferralCode(stored);
    if (!parsed) {
      try { window.localStorage.removeItem(REFERRAL_STORAGE_KEY); } catch { /* ignore */ }
      return;
    }
    void getTRPCProxyClient().referrals.claim.mutate({ code: parsed.code })
      .then((res) => {
        if (res.claimed || (res.reason && res.reason !== "db_unavailable")) {
          try { window.localStorage.removeItem(REFERRAL_STORAGE_KEY); } catch { /* ignore */ }
        }
      })
      .catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    if (userId === null) {
      resetPushRegistration();
      return;
    }
    void registerForPushNotifications(userId);
  }, [userId]);

  useEffect(() => subscribeToNotificationTaps((route) => {
    setTimeout(() => {
      try { router.push(route as never); } catch { /* navigation not ready yet */ }
    }, 300);
  }), []);

  return null;
}
