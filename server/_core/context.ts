import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { resolveAccessToken } from "../services/session-auth";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  authSessionId: string | null;
  isVerified: boolean;
  email: string | null;
  phoneVerified: boolean;
};

function getBearerToken(req: CreateExpressContextOptions["req"]): string | null {
  const header = req.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

export async function createContext(opts: CreateExpressContextOptions): Promise<TrpcContext> {
  let identity = null;
  try {
    identity = await resolveAccessToken(getBearerToken(opts.req));
  } catch {
    identity = null;
  }
  return {
    req: opts.req,
    res: opts.res,
    user: identity?.user ?? null,
    authSessionId: identity?.sessionId ?? null,
    isVerified: identity?.isVerified ?? false,
    email: identity?.email ?? null,
    phoneVerified: identity?.phoneVerified ?? false,
  };
}
