import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { getTRPCProxyClient } from "@/lib/trpc";

/** Screens a notification may open. Anything else falls back to the notifications list. */
const ALLOWED_ROUTES = new Set(["/credits", "/(tabs)", "/(tabs)/projects", "/admin", "/notifications"]);

export function notificationRoute(data: unknown): string {
  const route = data && typeof data === "object" ? (data as { route?: unknown }).route : undefined;
  return typeof route === "string" && ALLOWED_ROUTES.has(route) ? route : "/notifications";
}

let handlerReady = false;
function ensureHandler() {
  if (handlerReady || Platform.OS === "web") return;
  handlerReady = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
  });
}

let registeredFor: number | null = null;

/**
 * Asks for permission (once, after login), creates the Android channel and sends the Expo push
 * token to the server. Silent on web, in Expo Go without a project id, or if the user refuses.
 */
export async function registerForPushNotifications(userId: number): Promise<"registered" | "denied" | "unavailable"> {
  if (Platform.OS === "web") return "unavailable";
  if (registeredFor === userId) return "registered";
  ensureHandler();
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Kam Focus",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 120, 200],
        lightColor: "#6D5DF6",
      });
    }
    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return "denied";
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
      ?? Constants.easConfig?.projectId;
    if (!projectId) return "unavailable";
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await getTRPCProxyClient().notifications.registerPushToken.mutate({ token, platform: Platform.OS === "ios" ? "ios" : "android" });
    registeredFor = userId;
    return "registered";
  } catch {
    // Missing FCM credentials on Android or no network: the in-app list still works.
    return "unavailable";
  }
}

export function resetPushRegistration() {
  registeredFor = null;
}

/** Calls `open(route)` when the user taps a push notification (also for the tap that launched the app). */
export function subscribeToNotificationTaps(open: (route: string) => void): () => void {
  if (Platform.OS === "web") return () => undefined;
  ensureHandler();
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    open(notificationRoute(response.notification.request.content.data));
  });
  const last = Notifications.getLastNotificationResponse();
  if (last) open(notificationRoute(last.notification.request.content.data));
  return () => subscription.remove();
}
