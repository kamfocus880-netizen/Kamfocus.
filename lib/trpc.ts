import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import superjson from "superjson";
import type { AppRouter } from "@/server/routers";
import { getApiBaseUrl } from "@/constants/app";
import * as Auth from "@/lib/_core/auth";
import { accessTokenNeedsRefresh } from "@/shared/email-sign-in";

export const trpc = createTRPCReact<AppRouter>();

const apiUrl = `${getApiBaseUrl()}/api/trpc`;
const DEFAULT_TIMEOUT_MS = 25_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

async function fetchWithTimeoutAndFallback(
  url: RequestInfo,
  init: RequestInit,
  timeoutMs: number,
  canRetry: boolean,
): Promise<Response> {
  const maxAttempts = canRetry ? 3 : 1;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(url, {
        ...init,
        signal: init.signal ?? controller?.signal,
      });
      if (timer) clearTimeout(timer);
      if (canRetry && RETRYABLE_STATUS.has(response.status) && attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
        continue;
      }
      return response;
    } catch (error) {
      if (timer) clearTimeout(timer);
      lastError = error;
      if (!canRetry || attempt >= maxAttempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

function createLinks() {
  return [httpBatchLink({
    url: apiUrl,
    transformer: superjson,
    fetch: async (url, options) => {
      const init = options ?? {};
      const headers = new Headers(init.headers as HeadersInit | undefined);
      let token = await Auth.getSessionToken();
      const paths = String(url).split("/api/trpc/")[1]?.split("?")[0]?.split(",") ?? [];
      // Auth requests drive the refresh themselves. Never recurse through auth.me/refresh/logout.
      if (paths.length > 0 && paths.every((path) => !path.startsWith("auth.")) && token && accessTokenNeedsRefresh(token)) {
        const { refreshServerAuth } = await import("@/lib/server-auth");
        await refreshServerAuth();
        token = await Auth.getSessionToken();
      }
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const isUpload = paths.some((path) => path.startsWith("media.") || path.startsWith("community.") || path.startsWith("profile.uploadAvatar") || path.startsWith("wallet.submit"));
      const method = (init.method ?? "GET").toUpperCase();
      const canRetry = method === "GET";
      return fetchWithTimeoutAndFallback(
        url as RequestInfo,
        { ...init, headers, credentials: "omit" } as RequestInit,
        isUpload ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS,
        canRetry,
      );
    },
  })];
}

export function createTRPCClient() {
  return trpc.createClient({ links: createLinks() });
}

let proxyClient: ReturnType<typeof createTRPCProxyClient<AppRouter>> | null = null;

export function getTRPCProxyClient() {
  if (!proxyClient) {
    proxyClient = createTRPCProxyClient<AppRouter>({ links: createLinks() });
  }
  return proxyClient;
}
