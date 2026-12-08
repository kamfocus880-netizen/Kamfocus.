import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import superjson from "superjson";
import type { AppRouter } from "@/server/routers";
import { getApiBaseUrl } from "@/constants/app";
import * as Auth from "@/lib/_core/auth";
import { accessTokenNeedsRefresh } from "@/shared/email-sign-in";

export const trpc = createTRPCReact<AppRouter>();

const apiUrl = `${getApiBaseUrl()}/api/trpc`;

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
      return fetch(url as RequestInfo, { ...init, headers, credentials: "omit" } as RequestInit);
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
