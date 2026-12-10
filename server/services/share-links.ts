import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { communityPosts, mediaShares, projects } from "../../drizzle/schema";
import { SHARE_ID_LENGTH, type ShareKind } from "../../shared/share-links";
import { getDb } from "../db";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Identifiant aléatoire sans biais de modulo (rejet des octets ≥ 248 = 4 × 62). */
export function generateShareId(): string {
  let id = "";
  while (id.length < SHARE_ID_LENGTH) {
    for (const byte of randomBytes(SHARE_ID_LENGTH * 2)) {
      if (byte >= 248) continue;
      id += ALPHABET[byte % 62];
      if (id.length === SHARE_ID_LENGTH) break;
    }
  }
  return id;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

export function shareMediaType(kind: ShareKind, mediaKey: string): { contentType: string; extension: string } {
  const stored = /\.([a-z0-9]+)$/i.exec(mediaKey)?.[1]?.toLowerCase();
  const fallback = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  const extension = stored && MIME_BY_EXTENSION[stored] ? stored : fallback;
  return { contentType: MIME_BY_EXTENSION[extension]!, extension };
}

export type ResolvedShare = {
  id: string;
  kind: ShareKind;
  mediaKey: string;
  contentType: string;
  extension: string;
  /** Texte public de la publication du fil (jamais la demande privée d’une création). */
  description: string | null;
  createdAt: Date;
};

export class ShareUnavailableError extends Error {
  constructor(message = "Ce contenu ne peut pas être partagé.") {
    super(message);
    this.name = "ShareUnavailableError";
  }
}

/** Retrouve le contenu derrière un lien de partage. Rien n’est renvoyé si le lien est révoqué ou si le contenu a disparu. */
export async function resolveShare(id: string): Promise<ResolvedShare | null> {
  const db = await getDb();
  if (!db) throw new ShareUnavailableError("La base de données est indisponible.");
  const [share] = await db.select().from(mediaShares).where(and(eq(mediaShares.id, id), isNull(mediaShares.revokedAt))).limit(1);
  if (!share) return null;
  if (share.source === "project" && share.projectId) {
    const [project] = await db.select({ kind: projects.kind, status: projects.status, mediaKey: projects.mediaKey })
      .from(projects).where(eq(projects.id, share.projectId)).limit(1);
    if (!project || project.status !== "completed" || !project.mediaKey) return null;
    return { id, kind: project.kind, mediaKey: project.mediaKey, ...shareMediaType(project.kind, project.mediaKey), description: null, createdAt: share.createdAt };
  }
  if (share.source === "post" && share.postId) {
    const [post] = await db.select({ kind: communityPosts.kind, content: communityPosts.content, mediaKey: communityPosts.mediaKey, hiddenAt: communityPosts.hiddenAt })
      .from(communityPosts).where(eq(communityPosts.id, share.postId)).limit(1);
    if (!post || post.hiddenAt || !post.mediaKey || (post.kind !== "photo" && post.kind !== "video")) return null;
    const kind: ShareKind = post.kind === "video" ? "video" : "image";
    return { id, kind, mediaKey: post.mediaKey, ...shareMediaType(kind, post.mediaKey), description: post.content.trim() || null, createdAt: share.createdAt };
  }
  return null;
}

export type ShareSource = { source: "project" | "post"; id: string };

/** Crée (ou retrouve) le lien permanent d’une création de l’utilisateur ou d’une publication visible du fil. */
export async function createShare(userId: number, input: ShareSource): Promise<{ id: string; kind: ShareKind }> {
  const db = await getDb();
  if (!db) throw new ShareUnavailableError("Le partage est indisponible pour le moment.");
  let kind: ShareKind;
  if (input.source === "project") {
    const [project] = await db.select({ kind: projects.kind, status: projects.status, mediaKey: projects.mediaKey })
      .from(projects).where(and(eq(projects.id, input.id), eq(projects.userId, userId))).limit(1);
    if (!project || project.status !== "completed" || !project.mediaKey) throw new ShareUnavailableError("Le média terminé est introuvable dans votre compte.");
    kind = project.kind;
  } else {
    const [post] = await db.select({ kind: communityPosts.kind, mediaKey: communityPosts.mediaKey, hiddenAt: communityPosts.hiddenAt })
      .from(communityPosts).where(eq(communityPosts.id, input.id)).limit(1);
    if (!post || post.hiddenAt || !post.mediaKey || (post.kind !== "photo" && post.kind !== "video")) throw new ShareUnavailableError("Cette publication n’est plus disponible.");
    kind = post.kind === "video" ? "video" : "image";
  }
  const column = input.source === "project" ? mediaShares.projectId : mediaShares.postId;
  const find = async () => (await db.select({ id: mediaShares.id, revokedAt: mediaShares.revokedAt }).from(mediaShares).where(eq(column, input.id)).limit(1))[0];
  let existing = await find();
  if (!existing) {
    await db.insert(mediaShares).values({
      id: generateShareId(),
      source: input.source,
      projectId: input.source === "project" ? input.id : null,
      postId: input.source === "post" ? input.id : null,
      userId,
    }).onConflictDoNothing();
    existing = await find();
  }
  if (!existing) throw new ShareUnavailableError("Le lien de partage n’a pas pu être créé.");
  if (existing.revokedAt) {
    await db.update(mediaShares).set({ revokedAt: null }).where(eq(mediaShares.id, existing.id));
  }
  return { id: existing.id, kind };
}
