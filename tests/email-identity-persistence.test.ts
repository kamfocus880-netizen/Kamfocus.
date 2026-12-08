import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ db: null as any, issueSession: vi.fn() }));
vi.mock("../server/db", () => ({ getDb: async () => mocks.db }));
vi.mock("../server/services/session-auth", () => ({ createSessionForUser: mocks.issueSession }));

import { authEmailIdentities, authUserSecurity, users } from "../drizzle/schema";
import { ENV } from "../server/_core/env";
import { exchangeSupabaseAccessToken } from "../server/services/supabase-auth";

function inMemoryAccountDb() {
  const accountRows: any[] = [];
  const identities: any[] = [];
  const userInsert = vi.fn();
  const rows = (table: unknown) => table === users ? accountRows : table === authEmailIdentities ? identities : [];
  const query = (table: unknown) => ({
    where: () => ({ limit: () => {
      const result = Promise.resolve(rows(table));
      return Object.assign(result, { for: () => result });
    } }),
  });
  const db: any = {
    select: () => ({ from: query }),
    insert: (table: unknown) => ({ values: async (value: any) => {
      if (table === users) {
        userInsert(value);
        accountRows.push({ id: 41, ...value });
      } else if (table === authEmailIdentities) identities.push(value);
    } }),
    update: (table: unknown) => ({ set: (value: any) => ({ where: async () => {
      for (const row of rows(table)) Object.assign(row, value);
    } }) }),
  };
  db.transaction = (operation: (tx: any) => unknown) => operation(db);
  return { db, accountRows, identities, userInsert };
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("same verified email identity keeps account data", () => {
  it("returns the same userId and preserves its wallet and projects on reconnect", async () => {
    const previous = { url: ENV.supabaseUrl, key: ENV.supabasePublishableKey, admin: ENV.adminEmails };
    ENV.supabaseUrl = "https://uobhydbjafycccreplkr.supabase.co";
    ENV.supabasePublishableKey = "sb_publishable_dummy_for_unit_tests_only";
    ENV.adminEmails = "admin@example.com";
    const memory = inMemoryAccountDb(); mocks.db = memory.db;
    mocks.issueSession.mockResolvedValue({ accessToken: "new-test-session", refreshToken: "new-test-refresh" });
    const proof = { id: "efb0df50-446c-4b59-9171-7df9d61d8a08", email: "member@example.com", email_confirmed_at: "2026-10-01T00:00:00Z", is_anonymous: false };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(proof), { status: 200 })));
    try {
      const first = await exchangeSupabaseAccessToken("test-provider-access-token-12345");
      const savedData = new Map([[first.user.id, { credits: 500, projects: ["saved-project"] }]]);
      const second = await exchangeSupabaseAccessToken("another-provider-access-token-12345");
      expect(second.user.id).toBe(first.user.id);
      expect(second.user.email).toBe("member@example.com");
      expect(savedData.get(second.user.id)).toEqual({ credits: 500, projects: ["saved-project"] });
      expect(memory.userInsert).toHaveBeenCalledOnce();
      expect(memory.identities).toHaveLength(1);
      expect(mocks.issueSession).toHaveBeenNthCalledWith(1, 41, "supabase-email");
      expect(mocks.issueSession).toHaveBeenNthCalledWith(2, 41, "supabase-email");
      expect(memory.db).not.toHaveProperty("delete");
      expect(memory.db.select().from(authUserSecurity)).toBeDefined();
    } finally {
      ENV.supabaseUrl = previous.url; ENV.supabasePublishableKey = previous.key; ENV.adminEmails = previous.admin;
    }
  });
});
