import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

/** Base factice : chaque select renvoie la prochaine réponse prévue pour sa table. */
const fake = vi.hoisted(() => ({
  queues: {} as Record<string, unknown[][]>,
  inserts: [] as Array<{ table: string; values: Record<string, unknown> }>,
  updates: [] as Array<{ table: string; set: Record<string, unknown> }>,
  executed: [] as string[],
  reservedId: 42,
  audits: [] as unknown[],
}));

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/server")>()),
  verifyRegistrationResponse: vi.fn(),
}));

vi.mock("../server/db", async (importOriginal) => {
  const { getTableName: tableName } = await import("drizzle-orm");
  const { PgDialect: Dialect } = await import("drizzle-orm/pg-core");
  const dialect = new Dialect();
  function query(result: () => unknown) {
    const target: Record<string, unknown> = {};
    for (const method of ["where", "limit", "for", "orderBy", "groupBy", "returning", "onConflictDoNothing", "onConflictDoUpdate"]) {
      target[method] = () => target;
    }
    target.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve().then(result).then(resolve, reject);
    return target;
  }
  const db: Record<string, unknown> = {
    select: () => ({
      from: (table: never) => {
        const name = tableName(table);
        return query(() => (fake.queues[name] ?? []).shift() ?? []);
      },
    }),
    insert: (table: never) => ({
      values: (values: Record<string, unknown>) => {
        fake.inserts.push({ table: tableName(table), values });
        return query(() => undefined);
      },
    }),
    update: (table: never) => ({
      set: (set: Record<string, unknown>) => {
        fake.updates.push({ table: tableName(table), set });
        return query(() => undefined);
      },
    }),
    execute: async (statement: SQL) => {
      const text = dialect.sqlToQuery(statement).sql;
      fake.executed.push(text);
      return text.includes("nextval") ? [{ id: fake.reservedId }] : [];
    },
  };
  db.transaction = async (run: (tx: unknown) => Promise<unknown>) => run(db);
  return {
    ...(await importOriginal<typeof import("../server/db")>()),
    getDb: vi.fn(async () => db),
    writeAuditLog: vi.fn(async (entry: unknown) => { fake.audits.push(entry); }),
  };
});

vi.mock("../server/services/session-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/services/session-auth")>()),
  createSessionForUser: vi.fn(async () => ({ accessToken: "access-token-test", refreshToken: "r".repeat(43) })),
}));

import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { ENV } from "../server/_core/env";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { accountEmailFor, createSessionForUser, PASSKEY_LOGIN_METHOD } from "../server/services/session-auth";
import { toAuthUser } from "../server/services/email-identity";
import { deleteUserPasskey, passkeyHandle, signupClientHash, normalizeSignupEmail } from "../server/services/webauthn";

void getTableName; void PgDialect;

const challengeId = "3f6c9c5e-6a0e-4c7d-9a43-0b6c2f1d2e10";
const registration = {
  id: "cred-abc", rawId: "cred-abc", type: "public-key" as const,
  response: { clientDataJSON: "e30", attestationObject: "o2M", transports: ["internal"] },
  clientExtensionResults: {},
};

function publicContext(ip = "203.0.113.9"): TrpcContext {
  return {
    user: null, authSessionId: null, isVerified: false, email: null, phoneVerified: false,
    req: { protocol: "https", headers: { "x-forwarded-for": `10.0.0.1, ${ip}` } } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function passkeyUserContext(role: "user" | "admin" = "user"): TrpcContext {
  return {
    user: { id: 42, openId: "passkey_x", name: "Awa", email: null, phone: null, loginMethod: PASSKEY_LOGIN_METHOD, role, createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"],
    authSessionId: "s", isVerified: true, email: null, phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
  };
}

const createdUser = { id: 42, openId: "passkey_x", name: "Awa", email: null, phone: null, loginMethod: PASSKEY_LOGIN_METHOD, role: "user", createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) };

beforeEach(() => {
  vi.clearAllMocks();
  fake.queues = {};
  fake.inserts = [];
  fake.updates = [];
  fake.executed = [];
  fake.audits = [];
  ENV.webauthnRpId = "kamfocus.com";
  ENV.webauthnOrigins = ["https://kamfocus.com"];
  ENV.adminEmails = "kamfocus880@gmail.com";
});

describe("création de compte par Passkey — challenge", () => {
  it("réserve un identifiant, lie le challenge à ce compte et ne stocke pas l’adresse IP brute", async () => {
    fake.queues.auth_webauthn_challenges = [[{ total: 0 }], [{ total: 0 }]];
    const caller = appRouter.createCaller(publicContext());
    const result = await caller.auth.passkeySignupOptions({ displayName: "  Awa   Mahamat ", email: "Awa@Example.com" });

    expect(Buffer.from(result.options.user.id, "base64url").toString("utf8")).toBe("kam-focus:42");
    expect(result.options.user.displayName).toBe("Awa Mahamat");
    expect(result.options.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });
    expect(result.options.rp.id).toBe("kamfocus.com");
    const insert = fake.inserts.find((entry) => entry.table === "auth_webauthn_challenges");
    expect(insert?.values).toMatchObject({
      id: result.challengeId, userId: 42, ceremony: "signup", challenge: result.options.challenge,
      signupDisplayName: "Awa Mahamat", signupEmail: "awa@example.com",
    });
    expect(insert?.values.clientHash).toBe(signupClientHash("203.0.113.9"));
    expect(String(insert?.values.clientHash)).not.toContain("203.0.113.9");
    expect((insert?.values.expiresAt as Date).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    // Aucun compte n’est créé à ce stade.
    expect(fake.inserts.some((entry) => entry.table === "users")).toBe(false);
  });

  it("refuse un email déjà utilisé : jamais de rattachement à un compte existant", async () => {
    fake.queues.auth_email_identities = [[{ userId: 5 }]];
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa", email: "member@example.com" }))
      .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Connectez-vous avec cet email") });
    expect(fake.executed.some((text) => text.includes("nextval"))).toBe(false);
    expect(fake.inserts).toEqual([]);
  });

  it("refuse aussi un email présent seulement dans users.email, et l’email administrateur", async () => {
    fake.queues.users = [[{ id: 9 }]];
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa", email: "old@example.com" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa", email: "KamFocus880@gmail.com" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.inserts).toEqual([]);
  });

  it("exige un nom et un email valide si fourni", async () => {
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.passkeySignupOptions({ displayName: "   " })).rejects.toMatchObject({ code: "UNAUTHORIZED", message: expect.stringContaining("nom") });
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa", email: "pas-un-email" })).rejects.toMatchObject({ message: expect.stringContaining("email valide") });
    expect(normalizeSignupEmail("  ")).toBeNull();
    expect(normalizeSignupEmail(" A@B.td ")).toBe("a@b.td");
  });

  it("limite le débit par client et globalement", async () => {
    const caller = appRouter.createCaller(publicContext());
    fake.queues.auth_webauthn_challenges = [[{ total: 10 }], [{ total: 0 }]];
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    fake.queues.auth_webauthn_challenges = [[{ total: 0 }], [{ total: 60 }]];
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(fake.inserts).toEqual([]);
  });

  it("est indisponible sans configuration WebAuthn", async () => {
    ENV.webauthnRpId = "";
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.passkeySignupOptions({ displayName: "Awa" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

describe("création de compte par Passkey — vérification", () => {
  const verified = {
    verified: true,
    registrationInfo: {
      credential: { id: "cred-abc", publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] },
      credentialDeviceType: "multiDevice", credentialBackedUp: true,
    },
  };

  it("vérifie l’attestation avec le challenge stocké puis crée compte, Passkey, profil et session", async () => {
    fake.queues.auth_webauthn_challenges = [[{ id: challengeId, userId: 42, challenge: "stored-challenge", signupDisplayName: "Awa", signupEmail: "awa@example.com" }]];
    fake.queues.users = [[], [createdUser]]; // email libre (legacy), puis relecture du compte créé
    vi.mocked(verifyRegistrationResponse).mockResolvedValue(verified as never);

    const caller = appRouter.createCaller(publicContext());
    const result = await caller.auth.verifyPasskeySignup({ challengeId, response: registration });

    expect(verifyRegistrationResponse).toHaveBeenCalledWith(expect.objectContaining({
      expectedChallenge: "stored-challenge", expectedRPID: "kamfocus.com", expectedOrigin: ["https://kamfocus.com"], requireUserVerification: true,
    }));
    expect(fake.updates.find((entry) => entry.table === "auth_webauthn_challenges")?.set.consumedAt).toBeInstanceOf(Date);
    const userInsert = fake.executed.find((text) => text.includes("insert into public.users"));
    expect(userInsert).toContain("overriding system value");
    expect(fake.inserts.find((entry) => entry.table === "auth_passkeys")?.values).toMatchObject({ credentialId: "cred-abc", userId: 42, backedUp: true });
    expect(fake.inserts.find((entry) => entry.table === "user_profiles")?.values).toMatchObject({ userId: 42, pendingEmail: "awa@example.com" });
    expect(createSessionForUser).toHaveBeenCalledWith(42, "passkey");
    expect(result).toMatchObject({ accessToken: "access-token-test", user: { id: 42, role: "user", isVerified: true, email: null } });
    expect(fake.audits).toEqual([expect.objectContaining({ action: "auth.passkey_signup", actorUserId: 42 })]);
  });

  it("refuse un challenge inconnu, expiré ou déjà utilisé sans rien vérifier ni créer", async () => {
    fake.queues.auth_webauthn_challenges = [[]];
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.verifyPasskeySignup({ challengeId, response: registration })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(verifyRegistrationResponse).not.toHaveBeenCalled();
    expect(fake.executed.some((text) => text.includes("insert into public.users"))).toBe(false);
  });

  it("refuse une attestation invalide sans créer de compte", async () => {
    fake.queues.auth_webauthn_challenges = [[{ id: challengeId, userId: 42, challenge: "c", signupDisplayName: "Awa", signupEmail: null }]];
    vi.mocked(verifyRegistrationResponse).mockRejectedValue(new Error("bad origin"));
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.verifyPasskeySignup({ challengeId, response: registration })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(fake.executed.some((text) => text.includes("insert into public.users"))).toBe(false);
    expect(createSessionForUser).not.toHaveBeenCalled();
  });

  it("revérifie l’email à la fin : s’il a été pris entre-temps, aucun compte n’est créé", async () => {
    fake.queues.auth_webauthn_challenges = [[{ id: challengeId, userId: 42, challenge: "c", signupDisplayName: "Awa", signupEmail: "awa@example.com" }]];
    fake.queues.auth_email_identities = [[{ userId: 3 }]];
    vi.mocked(verifyRegistrationResponse).mockResolvedValue(verified as never);
    const caller = appRouter.createCaller(publicContext());
    await expect(caller.auth.verifyPasskeySignup({ challengeId, response: registration })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.executed.some((text) => text.includes("insert into public.users"))).toBe(false);
  });
});

describe("comptes Passkey sans email dans le reste de l’app", () => {
  it("accepte une session Passkey sans email, refuse les autres comptes sans identité", () => {
    expect(accountEmailFor({ loginMethod: PASSKEY_LOGIN_METHOD }, undefined)).toEqual({ email: null });
    expect(accountEmailFor({ loginMethod: "whatsapp-manual" }, undefined)).toBeNull();
    expect(accountEmailFor({ loginMethod: "deleted" }, null)).toBeNull();
    expect(accountEmailFor({ loginMethod: PASSKEY_LOGIN_METHOD }, { verifiedEmail: "A@B.td" })).toEqual({ email: "a@b.td" });
  });

  it("ne donne jamais le rôle administrateur à un compte sans email confirmé", () => {
    expect(toAuthUser(createdUser as never, null, false)).toEqual({ id: 42, role: "user", isVerified: true, email: null, phoneVerified: false });
  });

  it("ouvre les routes membres (me, profil) mais pas l’administration", async () => {
    const caller = appRouter.createCaller(passkeyUserContext());
    await expect(caller.auth.me()).resolves.toMatchObject({ id: 42, email: null, isVerified: true });
    const admin = appRouter.createCaller(passkeyUserContext("admin"));
    await expect(admin.admin.cryptoRequests()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("empêche de supprimer la dernière Passkey d’un compte sans email", async () => {
    fake.queues.auth_passkeys = [[{ credentialId: "cred-abc" }]];
    fake.queues.auth_email_identities = [[]];
    await expect(deleteUserPasskey(42, passkeyHandle("cred-abc"))).rejects.toThrow("seule façon");
    expect(fake.inserts).toEqual([]);
  });
});

describe("ajout d’un email à un compte Passkey", () => {
  const supabaseUser = { id: "7d3f1f0e-9a4b-4c2d-8e1f-2a3b4c5d6e7f", email: "awa@example.com", email_confirmed_at: "2026-12-01T00:00:00Z" };
  beforeEach(() => {
    ENV.supabaseUrl = "https://abcdefghijklmnop.supabase.co";
    ENV.supabasePublishableKey = "sb_publishable_testtesttesttesttest";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(supabaseUser), { status: 200 })));
  });

  it("lie l’email confirmé au compte et efface l’email en attente", async () => {
    fake.queues.users = [[{ id: 42 }], [], [{ ...createdUser, email: "awa@example.com" }]];
    fake.queues.auth_email_identities = [[], [], []];
    const caller = appRouter.createCaller(passkeyUserContext());
    const result = await caller.account.linkEmail({ accessToken: "supabase-access-token-test" });
    expect(result).toMatchObject({ id: 42, email: "awa@example.com", role: "user" });
    expect(fake.inserts.find((entry) => entry.table === "auth_email_identities")?.values).toMatchObject({ userId: 42, verifiedEmail: "awa@example.com", subject: supabaseUser.id });
    expect(fake.updates.find((entry) => entry.table === "user_profiles")?.set).toMatchObject({ pendingEmail: null });
  });

  it("refuse un email déjà lié à un autre compte (pas de fusion)", async () => {
    fake.queues.users = [[{ id: 42 }], []];
    fake.queues.auth_email_identities = [[], [], [{ userId: 5 }]];
    const caller = appRouter.createCaller(passkeyUserContext());
    await expect(caller.account.linkEmail({ accessToken: "supabase-access-token-test" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.inserts).toEqual([]);
  });

  it("refuse l’email administrateur", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...supabaseUser, email: "kamfocus880@gmail.com" }), { status: 200 })));
    const caller = appRouter.createCaller(passkeyUserContext());
    await expect(caller.account.linkEmail({ accessToken: "supabase-access-token-test" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.inserts).toEqual([]);
  });
});
