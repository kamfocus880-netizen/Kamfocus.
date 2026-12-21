import "@/global.css";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { AppState, Platform } from "react-native";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider, useThemeContext } from "@/lib/theme-provider";

import { LocaleProvider } from "@/lib/localization/runtime";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { EdgeInsets, Rect } from "react-native-safe-area-context";

import { trpc, createTRPCClient } from "@/lib/trpc";
import { getCachedServerAuthUser, refreshServerAuth, subscribeServerAuth } from "@/lib/server-auth";
import { SESSION_REFRESH_TOKEN_KEY, SESSION_TOKEN_KEY } from "@/constants/app";
import { NotificationsBootstrap } from "@/components/notifications-bootstrap";
import { VisitTracker } from "@/components/visit-tracker";
import { PhotoSuggestion } from "@/components/photo-suggestion";
import { AndroidAppPrompt } from "@/components/android-app-prompt";
import { PushWelcomePrompt } from "@/components/push-welcome-prompt";
import { InviteFriendsModal } from "@/components/invite-friends-modal";
import { NetworkStatusBanner } from "@/components/network-status-banner";
import { VerifyEmailModal } from "@/components/verify-email-modal";
import { ApkUpdateModal } from "@/components/apk-update-modal";
import { AuthModal } from "@/components/auth-modal";
import { AppErrorFallback } from "@/components/app-error-boundary";
import { queryRetryDelay, shouldRetryQuery } from "@/lib/query-retry";

/** Icônes de barre d’état claires sur le thème obsidienne, sombres sur le thème ivoire. */
function ThemedStatusBar() {
  const { theme } = useThemeContext();
  return <StatusBar style={theme === "sky" ? "dark" : "light"} />;
}

/** Écran de secours en français si un écran plante (au lieu d’une page blanche). */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <AppErrorFallback {...props} />;
}

const DEFAULT_WEB_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_WEB_FRAME: Rect = { x: 0, y: 0, width: 0, height: 0 };

export const unstable_settings = {
  anchor: "(tabs)",
};

function SessionQueryCacheGuard() {
  const queryClient = useQueryClient();

  useEffect(() => {
    let previousUserId = getCachedServerAuthUser()?.id ?? null;
    return subscribeServerAuth((user) => {
      const nextUserId = user?.id ?? null;
      if (nextUserId !== previousUserId) {
        previousUserId = nextUserId;
        queryClient.clear();
      }
    });
  }, [queryClient]);

  useEffect(() => {
    const restore = () => { void refreshServerAuth().catch(() => undefined); };
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") restore();
    });
    const timer = setInterval(() => {
      const active = Platform.OS === "web" ? document.visibilityState === "visible" : AppState.currentState === "active";
      if (active && getCachedServerAuthUser()) restore();
    }, 4 * 60_000);
    const onFocus = () => restore();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === SESSION_TOKEN_KEY || event.key === SESSION_REFRESH_TOKEN_KEY) restore();
    };
    if (Platform.OS === "web") {
      window.addEventListener("focus", onFocus);
      window.addEventListener("storage", onStorage);
    }
    return () => {
      subscription.remove();
      clearInterval(timer);
      if (Platform.OS === "web") {
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("storage", onStorage);
      }
    };
  }, []);

  return null;
}

export default function RootLayout() {
  const initialInsets = initialWindowMetrics?.insets ?? DEFAULT_WEB_INSETS;
  const initialFrame = initialWindowMetrics?.frame ?? DEFAULT_WEB_FRAME;
  const [insets] = useState<EdgeInsets>(initialInsets);
  const [frame] = useState<Rect>(initialFrame);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: shouldRetryQuery,
            retryDelay: queryRetryDelay,
          },
          // Les actions (paiement, génération) ne sont jamais rejouées automatiquement.
          mutations: { retry: false },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  const providerInitialMetrics = useMemo(() => {
    const metrics = initialWindowMetrics ?? { insets: initialInsets, frame: initialFrame };
    return {
      ...metrics,
      insets: {
        ...metrics.insets,
        top: Math.max(metrics.insets.top, 16),
        bottom: Math.max(metrics.insets.bottom, 12),
      },
    };
  }, [initialInsets, initialFrame]);

  const content = (
    <LocaleProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <trpc.Provider client={trpcClient} queryClient={queryClient}>
          <QueryClientProvider client={queryClient}>
            <SessionQueryCacheGuard />
            <NotificationsBootstrap />
            <VisitTracker />
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="admin" />
              <Stack.Screen name="login" />
              <Stack.Screen name="auth/callback" />
              <Stack.Screen name="credits" />
              <Stack.Screen name="settings" />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="privacy" />
              <Stack.Screen name="terms" />
              <Stack.Screen name="data-deletion" />
            </Stack>
            <PhotoSuggestion />
            <NetworkStatusBanner />
            <PushWelcomePrompt />
            <InviteFriendsModal />
            <VerifyEmailModal />
            <AndroidAppPrompt />
            <ApkUpdateModal />
            <AuthModal />
            <ThemedStatusBar />
          </QueryClientProvider>
        </trpc.Provider>
      </GestureHandlerRootView>
    </LocaleProvider>
  );

  const shouldOverrideSafeArea = Platform.OS === "web";
  if (shouldOverrideSafeArea) {
    return (
      <ThemeProvider>
        <SafeAreaProvider initialMetrics={providerInitialMetrics}>
          <SafeAreaFrameContext.Provider value={frame}>
            <SafeAreaInsetsContext.Provider value={insets}>{content}</SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </SafeAreaProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>{content}</SafeAreaProvider>
    </ThemeProvider>
  );
}
