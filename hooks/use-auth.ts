import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getCachedServerAuthUser,
  logoutServerAuth,
  refreshServerAuth,
  subscribeServerAuth,
  type ServerAuthUser,
} from "@/lib/server-auth";
import { logoutSupabaseSession } from "@/lib/supabase-auth";

type UseAuthOptions = {
  autoFetch?: boolean;
  guardAppState?: boolean;
};

export function useAuth(options?: UseAuthOptions) {
  const { autoFetch = true, guardAppState = false } = options ?? {};
  const queryClient = useQueryClient();
  const [serverUser, setServerUser] = useState<ServerAuthUser | null>(getCachedServerAuthUser());
  const [serverAuthLoading, setServerAuthLoading] = useState(autoFetch);
  const [error, setError] = useState<Error | null>(null);
  const refreshInFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setError(null);
    try {
      setServerUser(await refreshServerAuth());
    } catch {
      setError(new Error("La connexion n’a pas pu être vérifiée. Réessayez."));
    } finally {
      refreshInFlight.current = false;
      setServerAuthLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await logoutServerAuth();
    await logoutSupabaseSession();
    queryClient.clear();
    setServerUser(null);
    setError(null);
  }, [queryClient]);

  useEffect(() => {
    if (!autoFetch) {
      setServerAuthLoading(false);
      return;
    }
    let active = true;
    const unsubscribe = subscribeServerAuth((user) => {
      if (active) setServerUser(user);
    });
    setServerUser(getCachedServerAuthUser());
    void refreshServerAuth()
      .then((user) => {
        if (active) {
          setServerUser(user);
          setError(null);
        }
      })
      .catch(() => {
        if (active) setError(new Error("La connexion n’a pas pu être vérifiée. Réessayez."));
      })
      .finally(() => {
        if (active) setServerAuthLoading(false);
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [autoFetch]);

  useEffect(() => {
    if (!guardAppState) return;
    let wasActive = AppState.currentState === "active";
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        wasActive = false;
        return;
      }
      if (!wasActive) {
        wasActive = true;
        void refresh();
      }
    });
    return () => subscription.remove();
  }, [guardAppState, refresh]);

  return {
    serverUser,
    serverAuthLoading,
    serverAuthenticated: Boolean(serverUser?.isVerified),
    error,
    refresh,
    logout,
  };
}
