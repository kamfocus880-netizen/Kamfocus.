import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "../../shared/const.js";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { publicInternalMessage } from "./security";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  isDev: false,
  // Jamais de pile d’appels ni de message technique (SQL, réseau, secrets) renvoyés au client.
  errorFormatter({ shape, error }) {
    const message = error.code === "INTERNAL_SERVER_ERROR" ? publicInternalMessage(shape.message, error.cause) : shape.message;
    const { stack: _stack, ...data } = shape.data as typeof shape.data & { stack?: string };
    return { ...shape, message, data };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  const user = ctx.user;
  // Session vérifiée : email confirmé OU compte créé par Passkey (ctx.email peut alors être null).
  if (!user || !ctx.isVerified) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({ ctx: { ...ctx, user } });
});

export const protectedProcedure = t.procedure.use(requireUser);

const requireViewer = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user || !ctx.isVerified) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const viewerProcedure = t.procedure.use(requireViewer);
export const generationProcedure = t.procedure.use(requireViewer);

export const verifiedProcedure = t.procedure.use(requireUser).use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || !ctx.isVerified) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Une connexion confirmée est requise." });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

export const adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    const user = ctx.user;
    if (!user || !ctx.isVerified || !ctx.email || user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({ ctx: { ...ctx, user } });
  }),
);
