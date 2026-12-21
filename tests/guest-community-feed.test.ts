import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ feed: [] as unknown[][], comments: [] as unknown[][] }));

vi.mock("../server/services/community", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/services/community")>();
  return {
    ...actual,
    listCommunityFeed: async (...args: unknown[]) => {
      calls.feed.push(args);
      return [{ id: "post-1", kind: "text", content: "Bonjour", myReaction: null, isHidden: false, commentsPreview: [] }];
    },
    listCommunityComments: async (...args: unknown[]) => {
      calls.comments.push(args);
      return [{ id: "c1", content: "Salut", authorLabel: "Membre", isMine: false, isHidden: false }];
    },
  };
});

import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

function context(user: TrpcContext["user"], isVerified = Boolean(user)): TrpcContext {
  return {
    user,
    authSessionId: user ? "session" : null,
    isVerified,
    email: null,
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

const member = { id: 7, openId: "u", name: null, email: null, phone: null, loginMethod: "manual", role: "user", createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"];
const admin = { ...(member as object), id: 1, role: "admin" } as TrpcContext["user"];
const postId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";

beforeEach(() => {
  calls.feed.length = 0;
  calls.comments.length = 0;
});

describe("fil communautaire public en lecture seule pour les visiteurs", () => {
  it("returns public feed items to a visitor without any viewer identity", async () => {
    const feed = await appRouter.createCaller(context(null)).community.feed();
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ id: "post-1", myReaction: null });
    expect(calls.feed).toEqual([[null, false]]);
    expect(JSON.stringify(feed)).not.toMatch(/userId|authorUserId|email|phone/);
  });

  it("returns public comments to a visitor without any viewer identity", async () => {
    const comments = await appRouter.createCaller(context(null)).community.comments({ postId });
    expect(comments).toHaveLength(1);
    expect(calls.comments).toEqual([[postId, null, false]]);
  });

  it("keeps the viewer identity for signed-in members and hidden posts for admins only", async () => {
    await appRouter.createCaller(context(member)).community.feed();
    await appRouter.createCaller(context(admin)).community.feed();
    expect(calls.feed).toEqual([[7, false], [1, true]]);
  });

  it("still requires an account for reactions, comments and publishing", async () => {
    const guest = appRouter.createCaller(context(null));
    await expect(guest.community.react({ postId, emoji: "👍" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(guest.community.addComment({ postId, content: "Bonjour" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(guest.community.publish({ kind: "text", content: "Annonce" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(guest.media.createImage({ prompt: "Une maison au bord du fleuve" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
