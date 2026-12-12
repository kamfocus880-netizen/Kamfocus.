import { useEffect, useState } from "react";
import { router } from "expo-router";
import { getCachedServerAuthUser, subscribeServerAuth, type ServerAuthUser } from "@/lib/server-auth";
import { registerForPushNotifications, resetPushRegistration, subscribeToNotificationTaps } from "@/lib/push-notifications";
import { registerPushServiceWorker, syncWebPushSubscription } from "@/lib/web-push";
import { useLocalization } from "@/lib/localization/runtime";

export function useServerUser(): ServerAuthUser | null {
  const [user, setUser] = useState<ServerAuthUser | null>(getCachedServerAuthUser());
  useEffect(() => subscribeServerAuth(setUser), []);
  return user;
}

/** Registers the device for push after login and opens the right screen when a push is tapped. */
export function NotificationsBootstrap() {
  const user = useServerUser();
  const userId = user && user.isVerified ? user.id : null;
  const { locale } = useLocalization();

  // Web: service worker for off-app push, and re-link an already allowed browser to this account.
  useEffect(() => { void registerPushServiceWorker(); }, []);
  useEffect(() => {
    if (userId !== null) void syncWebPushSubscription(locale).catch(() => undefined);
  }, [userId, locale]);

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
