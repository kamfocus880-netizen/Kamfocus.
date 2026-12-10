import { and, count, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { communityComments, communityPosts, communityReactions, users } from "../../drizzle/schema";
import type { CommunityKind, CommunityReaction } from "../../shared/community";
import { isSafeCommunityLink } from "../../shared/community";
import { getDb, writeAuditLog } from "../db";
import { COMMUNITY_CONTENT_TYPES, COMMUNITY_PHOTO_MAX_BYTES, COMMUNITY_VIDEO_MAX_BYTES, extensionForCommunityMedia } from "../../shared/community";
import { storageCreateUploadUrl, storageGetClientUrl, storageGetSignedUrl, storagePut } from "../storage";
import { buildLinkPreview, fetchThumbnail } from "./link-preview";
import { downloadPathFor } from "./download-token";

export class CommunityRateLimitError extends Error {
  constructor() {
    super("Vous avez écrit plusieurs commentaires récemment. Réessayez dans un instant.");
    this.name = "CommunityRateLimitError";
  }
}

export async function createCommunityUploadTarget(input: {
  userId: number;
  kind: "photo" | "video";
  contentType: string;
  sizeBytes: number;
}) {
  const extension = extensionForCommunityMedia(input.kind, input.contentType);
  if (!extension || !COMMUNITY_CONTENT_TYPES[input.kind].includes(input.contentType as never)) {
    throw new Error("Ce format de fichier n’est pas accepté. Choisissez une photo JPG, PNG ou WebP, ou une vidéo MP4.");
  }
  const maxBytes = input.kind === "photo" ? COMMUNITY_PHOTO_MAX_BYTES : COMMUNITY_VIDEO_MAX_BYTES;
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > maxBytes) {
    throw new Error(`Le fichier dépasse la taille autorisée (${input.kind === "photo" ? "15 Mo" : "25 Mo"}).`);
  }
  const target = await storageCreateUploadUrl(`kam-focus/community/${input.userId}/${randomUUID()}.${extension}`);
  return { mediaKey: target.key, uploadUrl: target.url };
}

function isOwnedCommunityMedia(userId: number, kind: "photo" | "video", key: string): boolean {
  if (key.length > 512 || key.includes("..")) return false;
  const prefix = `kam-focus/community/${userId}/`;
  if (!key.startsWith(prefix)) return false;
  const leaf = key.slice(prefix.length);
  if (leaf.includes("/")) return false;
  const extension = kind === "photo" ? "(?:jpg|png|webp)" : "mp4";
  return new RegExp(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}_[a-f0-9]{8}\\.${extension}$`).test(leaf);
}

function hasExpectedMediaSignature(head: Uint8Array, size: number, contentType: string): boolean {
  if (contentType === "image/jpeg") return size >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (contentType === "image/png") return size >= 8 && head.slice(0, 8).every((value, index) => value === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index]);
  if (contentType === "image/webp") return size >= 12 && String.fromCharCode(...head.slice(0, 4)) === "RIFF" && String.fromCharCode(...head.slice(8, 12)) === "WEBP";
  if (contentType === "video/mp4") return size >= 12 && String.fromCharCode(...head.slice(4, 8)) === "ftyp";
  return false;
}

async function verifyCommunityMedia(userId: number, kind: "photo" | "video", key: string): Promise<void> {
  if (!isOwnedCommunityMedia(userId, kind, key)) throw new Error("Choisissez une photo ou une vidéo avant de publier.");
  const contentType = kind === "photo"
    ? key.endsWith(".jpg") ? "image/jpeg" : key.endsWith(".png") ? "image/png" : "image/webp"
    : "video/mp4";
  const maxBytes = kind === "photo" ? COMMUNITY_PHOTO_MAX_BYTES : COMMUNITY_VIDEO_MAX_BYTES;
  const url = await storageGetSignedUrl(key);
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Le fichier n’a pas encore été envoyé. Réessayez.");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body.cancel().catch(() => undefined);
    throw new Error("Le fichier dépasse la taille autorisée.");
  }
  const reader = response.body.getReader();
  const head = new Uint8Array(12);
  let headLength = 0;
  let totalLength = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalLength += part.value.length;
      if (totalLength > maxBytes) {
        await reader.cancel();
        throw new Error("Le fichier dépasse la taille autorisée.");
      }
      const take = Math.min(head.length - headLength, part.value.length);
      if (take > 0) {
        head.set(part.value.subarray(0, take), headLength);
        headLength += take;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!hasExpectedMediaSignature(head, totalLength, contentType)) throw new Error("Le fichier choisi ne correspond pas au format annoncé.");
}

export async function listCommunityFeed(viewerUserId: number | null, includeHidden = false) {
  const db = await getDb();
  if (!db) throw new Error("Le fil est momentanément indisponible.");
  const posts = await db.select().from(communityPosts)
    .where(includeHidden ? undefined : isNull(communityPosts.hiddenAt))
    .orderBy(desc(communityPosts.createdAt)).limit(50);
  if (posts.length === 0) return [];
  const postIds = posts.map((post) => post.id);
  const commentVisibility = includeHidden ? undefined : isNull(communityComments.hiddenAt);
  const [commentCounts, commentRows, reactionRows, myReactionRows] = await Promise.all([
    db.select({ postId: communityComments.postId, total: count() }).from(communityComments)
      .where(and(inArray(communityComments.postId, postIds), isNull(communityComments.hiddenAt)))
      .groupBy(communityComments.postId),
    db.select().from(communityComments)
      .where(and(inArray(communityComments.postId, postIds), commentVisibility))
      .orderBy(desc(communityComments.createdAt)).limit(300),
    db.select({ postId: communityReactions.postId, emoji: communityReactions.emoji, total: count() })
      .from(communityReactions).where(inArray(communityReactions.postId, postIds))
      .groupBy(communityReactions.postId, communityReactions.emoji),
    viewerUserId === null ? Promise.resolve([]) : db.select().from(communityReactions)
      .where(and(inArray(communityReactions.postId, postIds), eq(communityReactions.userId, viewerUserId))),
  ]);
  const commenterIds = [...new Set(commentRows.map((comment) => comment.userId))];
  const commenterRoles = commenterIds.length ? await db.select({ id: users.id, role: users.role })
    .from(users).where(inArray(users.id, commenterIds)) : [];
  const roleById = new Map(commenterRoles.map((user) => [user.id, user.role]));
  const countByPost = new Map(commentCounts.map((row) => [row.postId, Number(row.total)]));
  const myReactionByPost = new Map(myReactionRows.map((row) => [row.postId, row.emoji]));
  const commentsByPost = new Map<string, typeof commentRows>();
  for (const comment of commentRows) {
    const current = commentsByPost.get(comment.postId) ?? [];
    if (current.length < 3) current.push(comment);
    commentsByPost.set(comment.postId, current);
  }
  const reactionsByPost = new Map<string, { emoji: string; count: number }[]>();
  for (const reaction of reactionRows) {
    const current = reactionsByPost.get(reaction.postId) ?? [];
    current.push({ emoji: reaction.emoji, count: Number(reaction.total) });
    reactionsByPost.set(reaction.postId, current);
  }

  return Promise.all(posts.map(async (post) => {
    let mediaUrl: string | null = null;
    if (post.mediaKey) {
      try { mediaUrl = await storageGetClientUrl(post.mediaKey); } catch { mediaUrl = null; }
    }
    let previewImageUrl: string | null = post.previewImageUrl;
    if (post.previewImageKey) {
      try { previewImageUrl = await storageGetClientUrl(post.previewImageKey); } catch { previewImageUrl = post.previewImageUrl; }
    }
    const mediaExtension = post.mediaKey ? /\.([a-z0-9]+)$/i.exec(post.mediaKey)?.[1]?.toLowerCase() ?? "" : "";
    const mediaType = post.kind === "video" ? "video/mp4" : mediaExtension === "png" ? "image/png" : mediaExtension === "webp" ? "image/webp" : "image/jpeg";
    const downloadFileName = `kam-focus-${post.kind === "video" ? "video" : "photo"}-${post.id.slice(0, 8)}.${post.kind === "video" ? "mp4" : mediaExtension || "jpg"}`;
    const downloadPath = post.mediaKey && (post.kind === "photo" || post.kind === "video")
      ? downloadPathFor({ key: post.mediaKey, fileName: downloadFileName, contentType: mediaType })
      : null;
    const preview = (commentsByPost.get(post.id) ?? []).reverse().map((comment) => ({
      id: comment.id,
      content: comment.content,
      createdAt: comment.createdAt,
      authorLabel: roleById.get(comment.userId) === "admin" ? "Kam Focus" : comment.userId === viewerUserId ? "Vous" : "Membre",
      isHidden: Boolean(comment.hiddenAt),
    }));
    return {
      id: post.id,
      kind: post.kind,
      content: post.content,
      mediaUrl,
      downloadPath,
      downloadFileName: downloadPath ? downloadFileName : null,
      downloadContentType: downloadPath ? mediaType : null,
      linkUrl: post.linkUrl,
      platform: post.platform,
      sourceUrl: post.sourceUrl ?? post.linkUrl,
      embedUrl: post.embedUrl,
      previewTitle: post.previewTitle,
      previewAuthor: post.previewAuthor,
      previewImageUrl,
      createdAt: post.createdAt,
      isHidden: Boolean(post.hiddenAt),
      commentCount: countByPost.get(post.id) ?? 0,
      reactions: reactionsByPost.get(post.id) ?? [],
      myReaction: myReactionByPost.get(post.id) ?? null,
      commentsPreview: preview,
    };
  }));
}

export async function listCommunityComments(postId: string, viewerUserId: number | null, includeHidden = false) {
  const db = await getDb();
  if (!db) throw new Error("Les commentaires sont momentanément indisponibles.");
  const [post] = await db.select({ id: communityPosts.id, hiddenAt: communityPosts.hiddenAt })
    .from(communityPosts).where(eq(communityPosts.id, postId)).limit(1);
  if (!post || (post.hiddenAt && !includeHidden)) return [];
  const comments = await db.select().from(communityComments).where(and(
    eq(communityComments.postId, postId),
    includeHidden ? undefined : isNull(communityComments.hiddenAt),
  )).orderBy(desc(communityComments.createdAt)).limit(50);
  const authorIds = [...new Set(comments.map((comment) => comment.userId))];
  const authorRows = authorIds.length ? await db.select({ id: users.id, role: users.role })
    .from(users).where(inArray(users.id, authorIds)) : [];
  const roles = new Map(authorRows.map((author) => [author.id, author.role]));
  return comments.reverse().map((comment) => ({
    id: comment.id,
    content: comment.content,
    createdAt: comment.createdAt,
    authorLabel: roles.get(comment.userId) === "admin" ? "Kam Focus" : comment.userId === viewerUserId ? "Vous" : "Membre",
    isMine: comment.userId === viewerUserId,
    isHidden: Boolean(comment.hiddenAt),
  }));
}

/**
 * Lien partagé (YouTube, TikTok, Instagram, Facebook, Snapchat, image, page web) : reconnaît la plateforme,
 * prépare le lecteur intégré et garde titre, auteur et miniature dans la publication.
 * Ne bloque jamais la publication : sans aperçu, le fil affiche une carte avec le lien.
 */
export async function prepareLinkPost(postId: string, linkUrl: string) {
  try {
    const preview = await buildLinkPreview(linkUrl);
    let previewImageKey: string | null = null;
    if (preview.imageUrl) {
      const thumbnail = await fetchThumbnail(preview.imageUrl);
      if (thumbnail) {
        try {
          previewImageKey = (await storagePut(`kam-focus/community-previews/${postId}.${thumbnail.extension}`, thumbnail.bytes, thumbnail.contentType)).key;
        } catch { previewImageKey = null; }
      }
    }
    return {
      platform: preview.platform,
      sourceUrl: preview.sourceUrl,
      embedUrl: preview.embedUrl,
      previewTitle: preview.title,
      previewAuthor: preview.author,
      previewImageKey,
      previewImageUrl: previewImageKey ? null : preview.imageUrl,
    };
  } catch (error) {
    console.error(`[community] aperçu du lien indisponible : ${error instanceof Error ? error.message : "erreur"}`);
    return null;
  }
}

export async function publishCommunityPost(input: {
  authorUserId: number;
  kind: CommunityKind;
  content: string;
  mediaKey?: string;
  linkUrl?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("La publication n’a pas pu être préparée.");
  const content = input.content.trim();
  if (input.kind === "text" && !content) throw new Error("Écrivez un message avant de publier.");
  if (input.kind === "link" && (!input.linkUrl || !isSafeCommunityLink(input.linkUrl))) {
    throw new Error("Utilisez un lien qui commence par https://.");
  }
  if (input.kind === "photo" || input.kind === "video") {
    if (!input.mediaKey || !isOwnedCommunityMedia(input.authorUserId, input.kind, input.mediaKey)) {
      throw new Error("Choisissez une photo ou une vidéo avant de publier.");
    }
    await verifyCommunityMedia(input.authorUserId, input.kind, input.mediaKey);
  }
  const id = randomUUID();
  const createdAt = new Date();
  const social = input.kind === "link" && input.linkUrl ? await prepareLinkPost(id, input.linkUrl) : null;
  await db.insert(communityPosts).values({
    id,
    authorUserId: input.authorUserId,
    kind: input.kind,
    content,
    mediaKey: input.mediaKey ?? null,
    linkUrl: input.linkUrl ?? null,
    ...(social ?? {}),
    createdAt,
    updatedAt: createdAt,
  });
  await writeAuditLog({ actorUserId: input.authorUserId, action: "community.post_published", targetType: "community_post", targetId: id, metadata: JSON.stringify({ kind: input.kind }) });
  return { id, createdAt };
}

export async function addCommunityComment(postId: string, userId: number, content: string) {
  const db = await getDb();
  if (!db) throw new Error("Votre commentaire n’a pas pu être envoyé.");
  const [post] = await db.select({ id: communityPosts.id, hiddenAt: communityPosts.hiddenAt })
    .from(communityPosts).where(eq(communityPosts.id, postId)).limit(1);
  if (!post || post.hiddenAt) throw new Error("Cette publication n’est plus disponible.");
  const createdAt = new Date();
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    const [recent] = await tx.select({ total: count() }).from(communityComments).where(and(
      eq(communityComments.userId, userId),
      gte(communityComments.createdAt, new Date(createdAt.getTime() - 60_000)),
    ));
    if (Number(recent?.total ?? 0) >= 6) throw new CommunityRateLimitError();
    await tx.insert(communityComments).values({ id: randomUUID(), postId, userId, content: content.trim(), createdAt });
  });
  return { success: true as const };
}

export async function toggleCommunityReaction(postId: string, userId: number, emoji: CommunityReaction) {
  const db = await getDb();
  if (!db) throw new Error("Votre réaction n’a pas pu être enregistrée.");
  const [post] = await db.select({ id: communityPosts.id, hiddenAt: communityPosts.hiddenAt })
    .from(communityPosts).where(eq(communityPosts.id, postId)).limit(1);
  if (!post || post.hiddenAt) throw new Error("Cette publication n’est plus disponible.");
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(communityReactions).where(and(
      eq(communityReactions.postId, postId),
      eq(communityReactions.userId, userId),
    )).limit(1).for("update");
    if (existing?.emoji === emoji) {
      await tx.delete(communityReactions).where(eq(communityReactions.id, existing.id));
      return { selected: false as const, emoji: null };
    }
    if (existing) {
      await tx.update(communityReactions).set({ emoji, createdAt: new Date() }).where(eq(communityReactions.id, existing.id));
    } else {
      await tx.insert(communityReactions).values({ postId, userId, emoji });
    }
    return { selected: true as const, emoji };
  });
}

export async function setCommunityPostHidden(postId: string, hidden: boolean, adminUserId: number) {
  const db = await getDb();
  if (!db) throw new Error("La publication n’a pas pu être modifiée.");
  const hiddenAt = hidden ? new Date() : null;
  await db.update(communityPosts).set({ hiddenAt }).where(eq(communityPosts.id, postId));
  await writeAuditLog({ actorUserId: adminUserId, action: hidden ? "community.post_hidden" : "community.post_restored", targetType: "community_post", targetId: postId });
  return { hidden };
}

export async function setCommunityCommentHidden(commentId: string, hidden: boolean, adminUserId: number) {
  const db = await getDb();
  if (!db) throw new Error("Le commentaire n’a pas pu être modifié.");
  const hiddenAt = hidden ? new Date() : null;
  await db.update(communityComments).set({ hiddenAt }).where(eq(communityComments.id, commentId));
  await writeAuditLog({ actorUserId: adminUserId, action: hidden ? "community.comment_hidden" : "community.comment_restored", targetType: "community_comment", targetId: commentId });
  return { hidden };
}
