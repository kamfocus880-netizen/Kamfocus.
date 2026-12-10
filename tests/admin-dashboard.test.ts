import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ getDb: vi.fn(), writeAuditLog: vi.fn() }));
import { getDb } from "../server/db";
import { pageVisits } from "../drizzle/schema";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { defaultRateRules } from "../server/_core/security";
import { ipToBytes, isPublicIp, lookupIpLocation, resetGeoReaders } from "../server/services/geoip";
import {
  dailyVisitorHash, headerCountry, normalizeVisitPath, parseUserAgent, recordVisit, referrerHost, resetVisitDedupe,
} from "../server/services/visit-tracking";
import { dayKeys, describeLoginMethod } from "../server/services/admin-dashboard";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

function context(role: "user" | "admin" | null, overrides: Partial<TrpcContext> = {}): TrpcContext {
  return {
    user: role ? { id: role === "admin" ? 1 : 17, openId: "u", name: null, email: "a@example.com", phone: null, loginMethod: "supabase-email", role, createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"] : null,
    authSessionId: null,
    isVerified: role !== null,
    email: role ? "a@example.com" : null,
    phoneVerified: false,
    req: { protocol: "https", headers: { "user-agent": IPHONE, "cf-connecting-ip": "8.8.8.8" }, socket: {} } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    ...overrides,
  };
}

function mockInsertDb() {
  const inserted: Record<string, unknown>[] = [];
  const db = {
    insert: (table: unknown) => ({ values: async (value: Record<string, unknown>) => { if (table === pageVisits) inserted.push(value); } }),
    delete: () => ({ where: () => Promise.resolve() }),
    execute: vi.fn(async () => []),
  };
  vi.mocked(getDb).mockResolvedValue(db as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { inserted, db };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetVisitDedupe();
});

describe("tableau de bord Admin : accès", () => {
  const procedures = [
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardOverview(),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardUsers({}),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardUser({ userId: 1 }),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardVisits({ days: 30 }),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardCreations({ days: 30 }),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.dashboardEvolution({ days: 30 }),
    (caller: ReturnType<typeof appRouter.createCaller>) => caller.admin.creationMedia({ projectId: "12345678-1234-4123-8123-123456789012" }),
  ];

  it("refuse les visiteurs, les membres et un admin non vérifié, sans toucher la base", async () => {
    for (const ctx of [context(null), context("user"), context("admin", { isVerified: false }), context("admin", { email: null })]) {
      const caller = appRouter.createCaller(ctx);
      for (const call of procedures) await expect(call(caller)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(getDb).not.toHaveBeenCalled();
  });

  it("accepte l’admin vérifié et renvoie des statistiques remplies jour par jour", async () => {
    mockInsertDb();
    const caller = appRouter.createCaller(context("admin"));
    const overview = await caller.admin.dashboardOverview();
    expect(overview.users.total).toBe(0);
    const visits = await caller.admin.dashboardVisits({ days: 7 });
    expect(visits.series).toHaveLength(7);
    const evolution = await caller.admin.dashboardEvolution({ days: 30 });
    expect(evolution.series).toHaveLength(30);
    expect(evolution.series.every((entry) => entry.users === 0 && entry.totalUsers === 0)).toBe(true);
  });

  it("n’accepte que des périodes connues", async () => {
    const caller = appRouter.createCaller(context("admin"));
    await expect(caller.admin.dashboardVisits({ days: 12 as 7 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("suivi des visites", () => {
  it("enregistre une page vue sans adresse IP, avec pays/ville et empreinte quotidienne", async () => {
    const { inserted } = mockInsertDb();
    const caller = appRouter.createCaller(context(null));
    await expect(caller.analytics.trackVisit({ path: "/(tabs)/videos?x=1", referrer: "https://www.facebook.com/abc", timezone: "Africa/Ndjamena", language: "fr-FR", screenWidth: 390 }))
      .resolves.toEqual({ ok: true, recorded: true });
    expect(inserted).toHaveLength(1);
    const row = inserted[0]!;
    expect(row.path).toBe("/videos");
    expect(row.referrerHost).toBe("facebook.com");
    expect(row.country).toBe("US");
    expect(row.deviceType).toBe("mobile");
    expect(row.os).toBe("iOS");
    expect(row.userId).toBeNull();
    expect(String(row.visitorHash)).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(row)).not.toContain("8.8.8.8");
  });

  it("relie la visite au compte connecté et préfère le pays Cloudflare", async () => {
    const { inserted } = mockInsertDb();
    const ctx = context("user");
    (ctx.req.headers as Record<string, string>)["cf-ipcountry"] = "TD";
    await appRouter.createCaller(ctx).analytics.trackVisit({ path: "/" });
    expect(inserted[0]).toMatchObject({ userId: 17, country: "TD", city: null });
  });

  it("ignore robots, pages admin, doublons rapides et chemins invalides", async () => {
    const { inserted } = mockInsertDb();
    const base = { ip: "8.8.8.8", userId: null };
    expect(await recordVisit({ ...base, userAgent: "Googlebot/2.1", input: { path: "/" } })).toBe(false);
    expect(await recordVisit({ ...base, userAgent: IPHONE, input: { path: "/admin" } })).toBe(false);
    expect(await recordVisit({ ...base, userAgent: IPHONE, input: { path: "https://evil.example/" } })).toBe(false);
    expect(await recordVisit({ ...base, userAgent: IPHONE, input: { path: "/login" } })).toBe(true);
    expect(await recordVisit({ ...base, userAgent: IPHONE, input: { path: "/login" } })).toBe(false);
    expect(inserted).toHaveLength(1);
  });

  it("ne bloque jamais le visiteur si la base est absente", async () => {
    vi.mocked(getDb).mockResolvedValue(null);
    await expect(appRouter.createCaller(context(null)).analytics.trackVisit({ path: "/" })).resolves.toEqual({ ok: true, recorded: false });
  });

  it("a sa propre limite de débit", () => {
    expect(defaultRateRules().some((rule) => rule.name === "visit" && rule.match("analytics.trackVisit"))).toBe(true);
  });

  it("analyse le navigateur, l’appareil, le chemin et la provenance", () => {
    expect(parseUserAgent(ANDROID)).toEqual({ deviceType: "mobile", browser: "Chrome", os: "Android", isBot: false });
    expect(parseUserAgent(DESKTOP)).toMatchObject({ deviceType: "desktop", browser: "Edge", os: "Windows" });
    expect(parseUserAgent(IPHONE)).toMatchObject({ browser: "Safari", os: "iOS" });
    expect(parseUserAgent("Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131").isBot).toBe(true);
    expect(parseUserAgent("").isBot).toBe(true);
    expect(normalizeVisitPath("/profile/12345")).toBe("/profile/:id");
    expect(normalizeVisitPath("/a/<script>")).toBeNull();
    expect(normalizeVisitPath("//evil.com")).toBeNull();
    expect(referrerHost("https://kamfocus.com/login", ["kamfocus.com"])).toBeNull();
    expect(referrerHost("javascript:alert(1)", [])).toBeNull();
    expect(headerCountry("XX")).toBeNull();
    expect(headerCountry("td")).toBe("TD");
  });

  it("change d’empreinte chaque jour", () => {
    const a = dailyVisitorHash("1.2.3.4", IPHONE, "2026-12-10");
    expect(a).toBe(dailyVisitorHash("1.2.3.4", IPHONE, "2026-12-10"));
    expect(a).not.toBe(dailyVisitorHash("1.2.3.4", IPHONE, "2026-12-11"));
  });
});

describe("géolocalisation hors ligne", () => {
  it("lit la base DB-IP sans la charger entièrement", () => {
    resetGeoReaders();
    expect(lookupIpLocation("8.8.8.8")).toMatchObject({ country: "US" });
    expect(lookupIpLocation("::ffff:8.8.8.8")).toMatchObject({ country: "US" });
    expect(lookupIpLocation("2001:4860:4860::8888")?.country).toMatch(/^[A-Z]{2}$/);
    expect(lookupIpLocation("192.168.1.10")).toBeNull();
    expect(lookupIpLocation("::1")).toBeNull();
    expect(lookupIpLocation("pas une ip")).toBeNull();
  });

  it("convertit et filtre les adresses", () => {
    expect(Array.from(ipToBytes("1.2.3.4")!)).toEqual([1, 2, 3, 4]);
    expect(ipToBytes("2001:db8::1")).toHaveLength(16);
    expect(isPublicIp(ipToBytes("10.0.0.1")!)).toBe(false);
    expect(isPublicIp(ipToBytes("100.64.1.1")!)).toBe(false);
    expect(isPublicIp(ipToBytes("fe80::1")!)).toBe(false);
    expect(isPublicIp(ipToBytes("41.202.207.1")!)).toBe(true);
  });
});

describe("utilitaires du tableau de bord", () => {
  it("compte les jours à l’heure de N’Djamena", () => {
    expect(dayKeys(2, new Date("2026-12-10T23:30:00Z"))).toEqual(["2026-12-10", "2026-12-11"]);
  });

  it("décrit le moyen de connexion", () => {
    expect(describeLoginMethod("supabase-email", 1)).toBe("Email + Passkey");
    expect(describeLoginMethod(null, 0, "supabase_abc")).toBe("Google / Facebook");
  });
});
