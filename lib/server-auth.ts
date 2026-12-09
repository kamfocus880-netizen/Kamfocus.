import * as Auth from "@/lib/_core/auth";
import { getTRPCProxyClient } from "@/lib/trpc";
import { accessTokenNeedsRefresh } from "@/shared/email-sign-in";

export type ServerAuthUser = {
  id: number;
  role: "user" | "admin";
  isVerified: boolean;
  /** null pour un compte créé par Passkey qui n’a pas encore ajouté d’email. */
  email: string | null;
  phoneVerified: boolean;
};

export type ServerSessionResult = {
  accessToken: string;
  refreshToken: string;
  user: ServerAuthUser;
};

type AuthProxy = {
  auth: {
    me: { query(): Promise<unknown> };
    refresh: { mutate(input: { refreshToken: string }): Promise<unknown> };
    logout: { mutate(): Promise<unknown> };
  };
};

let cachedUser: ServerAuthUser | null = null;
let refreshInFlight: Promise<ServerAuthUser | null> | null = null;
let authRevision = 0;
const listeners = new Set<(user: ServerAuthUser | null) => void>();

function authApi(): AuthProxy {
  return getTRPCProxyClient() as unknown as AuthProxy;
}

function publish(user: ServerAuthUser | null): void {
  authRevision += 1;
  cachedUser = user;
  for (const listener of listeners) listener(user);
}

function isUnauthorized(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("data" in error)) return false;
  const data = (error as { data?: { code?: unknown } }).data;
  return data?.code === "UNAUTHORIZED";
}

function readServerUser(value: unknown): ServerAuthUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  if (
    typeof user.id !== "number" || !Number.isFinite(user.id) ||
    (user.role !== "user" && user.role !== "admin") || user.isVerified !== true ||
    (typeof user.email !== "string" && user.email !== null) || typeof user.phoneVerified !== "boolean"
  ) return null;
  return {
    id: user.id,
    role: user.role,
    isVerified: true,
    email: user.email,
    phoneVerified: user.phoneVerified,
  };
}

function readSessionResult(value: unknown): ServerSessionResult {
  if (!value || typeof value !== "object") throw new Error("La session reçue est invalide.");
  const result = value as Record<string, unknown>;
  const user = readServerUser(result.user);
  if (typeof result.accessToken !== "string" || !result.accessToken || typeof result.refreshToken !== "string" || !result.refreshToken || !user) {
    throw new Error("La session reçue est invalide.");
  }
  return { accessToken: result.accessToken, refreshToken: result.refreshToken, user };
}

async function saveSession(value: unknown): Promise<ServerAuthUser> {
  const result = readSessionResult(value);
  try {
    await Auth.setSessionTokens(result.accessToken, result.refreshToken);
  } catch (error) {
    await Auth.removeSessionToken();
    throw error;
  }
  publish(result.user);
  return result.user;
}

export function getCachedServerAuthUser(): ServerAuthUser | null {
  return cachedUser;
}

export function subscribeServerAuth(listener: (user: ServerAuthUser | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function acceptServerSession(result: ServerSessionResult): Promise<ServerAuthUser> {
  return saveSession(result);
}

async function withRefreshLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("kam-focus-session-refresh", operation);
  }
  return operation();
}

export async function refreshServerAuth(): Promise<ServerAuthUser | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = withRefreshLock(async () => {
    const startingRevision = authRevision;
    const accessToken = await Auth.getSessionToken();
    const refreshToken = await Auth.getRefreshToken();

    if (authRevision !== startingRevision) return cachedUser;
    if (!accessToken && !refreshToken) {
      if (cachedUser) publish(null);
      return null;
    }

    if (accessToken && (!refreshToken || !accessTokenNeedsRefresh(accessToken))) {
      try {
        const user = readServerUser(await authApi().auth.me.query());
        if (authRevision !== startingRevision) return cachedUser;
        if (user) {
          publish(user);
          return user;
        }
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
      }
    }

    if (refreshToken) {
      try {
        const result = await authApi().auth.refresh.mutate({ refreshToken });
        if (authRevision !== startingRevision) return cachedUser;
        return await saveSession(result);
      } catch (error) {
        if (!isUnauthorized(error)) throw error;
      }
    }

    if (authRevision !== startingRevision) return cachedUser;
    await Auth.removeSessionToken();
    publish(null);
    return null;
  });

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export async function logoutServerAuth(): Promise<void> {
  try {
    // A stored refresh token can revoke this device's server session even after the access JWT expires.
    await refreshServerAuth();
    if (await Auth.getSessionToken()) await authApi().auth.logout.mutate();
  } catch {
    // Clear local tokens even when offline; server expiry still bounds a stale session.
  } finally {
    await Auth.removeSessionToken();
    publish(null);
  }
}
