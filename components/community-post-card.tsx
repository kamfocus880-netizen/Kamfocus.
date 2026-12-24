import { useState } from "react";
import { Platform, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";
import { COMMUNITY_REACTIONS } from "@/shared/community";
import { Field, GlassCard, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { SaveMediaButton } from "@/components/save-media-button";
import { ShareLinkButtons } from "@/components/share-link-buttons";
import { SocialEmbed } from "@/components/social-embed";
import { openExternal, SocialLinkCard } from "@/components/social-link-card";
import { isAllowedEmbedUrl, isSocialPlatform, parseSocialLink } from "@/shared/social-links";

export type CommunityPost = inferRouterOutputs<AppRouter>["community"]["feed"][number];

function NativeCommunityVideo({ uri, autoPlayMuted = false }: { uri: string; autoPlayMuted?: boolean }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = autoPlayMuted;
    if (autoPlayMuted) {
      instance.muted = true;
      instance.play();
    }
  });
  return <VideoView player={player} style={{ width: "100%", height: 220, borderRadius: 16, backgroundColor: "#08050C" }} nativeControls contentFit="contain" />;
}

function CommunityVideo({ uri, autoPlayMuted = false }: { uri: string; autoPlayMuted?: boolean }) {
  if (Platform.OS === "web") {
    // Sur le web, preload="none" évite de télécharger des mégaoctets de vidéo dès l’ouverture de l’accueil.
    return (
      <video
        src={uri}
        controls
        playsInline
        preload="none"
        muted={autoPlayMuted}
        loop={autoPlayMuted}
        style={{ width: "100%", height: 220, borderRadius: 16, backgroundColor: "#08050C", objectFit: "contain", display: "block" }}
      />
    );
  }
  return <NativeCommunityVideo uri={uri} autoPlayMuted={autoPlayMuted} />;
}

/** Lien partagé par l’Admin : lecteur intégré (lecture auto, sans son) ou carte avec aperçu ; un toucher ouvre la plateforme. */
function LinkPost({ post }: { post: CommunityPost }) {
  const url = post.sourceUrl ?? post.linkUrl ?? "";
  const parsed = parseSocialLink(url);
  const card = { url, platform: post.platform, title: post.previewTitle, author: post.previewAuthor, imageUrl: post.previewImageUrl };
  if (post.platform === "image" && post.previewImageUrl) {
    return (
      <Pressable accessibilityRole="link" onPress={() => openExternal(url)}>
        <Image source={{ uri: post.previewImageUrl }} style={{ width: "100%", height: 250, borderRadius: 16, backgroundColor: KAM.surfaceStrong }} contentFit="cover" />
      </Pressable>
    );
  }
  if (post.platform === "video" && post.embedUrl) {
    return (
      <View style={{ gap: 8 }}>
        <CommunityVideo uri={post.embedUrl} autoPlayMuted />
        <Pressable accessibilityRole="link" onPress={() => openExternal(url)}><Text style={{ color: KAM.cyan, fontWeight: "700" }}>Ouvrir le lien</Text></Pressable>
      </View>
    );
  }
  if (isSocialPlatform(post.platform) && post.embedUrl && isAllowedEmbedUrl(post.embedUrl)) {
    return <SocialEmbed {...card} embedUrl={post.embedUrl} autoplay={Boolean(parsed?.autoplay)} aspect={parsed?.aspect} />;
  }
  return <SocialLinkCard {...card} aspect={parsed?.aspect} />;
}

export function CommunityPostCard({ post, isAdmin, canInteract, onNeedLogin }: {
  post: CommunityPost;
  isAdmin: boolean;
  canInteract: boolean;
  onNeedLogin: () => void;
}) {
  const { t, number, date } = useLocalization();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const comments = trpc.community.comments.useQuery({ postId: post.id }, { enabled: commentsOpen, refetchInterval: commentsOpen && canInteract ? 15_000 : false });
  const react = trpc.community.react.useMutation({
    onSuccess: async () => { await utils.community.feed.invalidate(); },
    onError: () => setNotice("Votre réaction n’a pas pu être enregistrée. Réessayez."),
  });
  const addComment = trpc.community.addComment.useMutation({
    onSuccess: async () => {
      setCommentText("");
      setNotice(null);
      await Promise.all([utils.community.comments.invalidate({ postId: post.id }), utils.community.feed.invalidate()]);
    },
    onError: () => setNotice("Le commentaire n’a pas pu être envoyé. Réessayez."),
  });
  const hidePost = trpc.community.hidePost.useMutation({
    onSuccess: async () => { await utils.community.feed.invalidate(); },
    onError: () => setNotice("La publication n’a pas pu être modifiée."),
  });
  const hideComment = trpc.community.hideComment.useMutation({
    onSuccess: async () => { await Promise.all([utils.community.comments.invalidate({ postId: post.id }), utils.community.feed.invalidate()]); },
    onError: () => setNotice("Le commentaire n’a pas pu être modifié."),
  });

  const submitComment = async () => {
    if (!canInteract) { onNeedLogin(); return; }
    const content = commentText.trim();
    if (!content) return;
    setNotice(null);
    await addComment.mutateAsync({ postId: post.id, content });
  };

  return (
    <GlassCard style={{ gap: 12 }}>
      <View style={ui.spread}>
        <View>
          <Text style={{ color: KAM.text, fontSize: 15, fontWeight: "800" }}>Kam Focus</Text>
          <Text translate={false} style={ui.body}>{date(post.createdAt)}</Text>
        </View>
        {post.isHidden ? <InlineNotice tone="warning">Masquée</InlineNotice> : null}
      </View>
      {post.content ? <Text translate={false} style={{ color: KAM.text, fontSize: 15, lineHeight: 23 }}>{post.content}</Text> : null}
      {post.kind === "photo" ? post.mediaUrl ? <Image source={{ uri: post.mediaUrl }} style={{ width: "100%", height: 250, borderRadius: 16, backgroundColor: KAM.surfaceStrong }} contentFit="cover" /> : <InlineNotice tone="warning">La photo n’est pas disponible pour le moment.</InlineNotice> : null}
      {post.kind === "video" ? post.mediaUrl ? <CommunityVideo uri={post.mediaUrl} /> : <InlineNotice tone="warning">La vidéo n’est pas disponible pour le moment.</InlineNotice> : null}
      {post.kind === "link" && post.linkUrl ? <LinkPost post={post} /> : null}
      {(post.kind === "photo" || post.kind === "video") && post.mediaUrl && !post.isHidden && canInteract ? <ShareLinkButtons source="post" id={post.id} /> : null}
      {(post.kind === "photo" || post.kind === "video") && post.mediaUrl && post.downloadFileName && post.downloadContentType ? (
        <SaveMediaButton getSource={async () => ({ url: post.mediaUrl!, downloadPath: post.downloadPath, fileName: post.downloadFileName!, contentType: post.downloadContentType!, kind: post.kind === "video" ? "video" : "image" })} />
      ) : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {COMMUNITY_REACTIONS.map((emoji) => {
          const count = post.reactions.find((item) => item.emoji === emoji)?.count ?? 0;
          const selected = post.myReaction === emoji;
          return (
            <Pressable
              key={emoji}
              accessibilityRole="button"
              accessibilityLabel={t("Réagir {0}, {1} réaction(s)", emoji, number(count))}
              accessibilityState={{ selected }}
              onPress={() => canInteract ? react.mutate({ postId: post.id, emoji }) : onNeedLogin()}
              style={{ minHeight: 38, minWidth: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 14, borderWidth: 1, borderColor: selected ? KAM.violet : KAM.border, backgroundColor: selected ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 10 }}
            >
              <Text style={{ fontSize: 17 }}>{emoji}</Text>
              {count > 0 ? <Text style={{ color: KAM.text, fontSize: 12, fontWeight: "700" }}>{number(count)}</Text> : null}
            </Pressable>
          );
        })}
        <Pressable accessibilityRole="button" onPress={() => setCommentsOpen((value) => !value)} style={{ minHeight: 38, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10 }}>
          <Text translate={false} style={{ color: KAM.muted, fontSize: 13 }}>{t(commentsOpen ? "Masquer · {0}" : "Commentaires · {0}", number(post.commentCount))}</Text>
        </Pressable>
      </View>

      {isAdmin ? <PrimaryButton title={post.isHidden ? "Rendre visible" : "Masquer la publication"} icon={post.isHidden ? "eye-outline" : "eye-off-outline"} secondary onPress={() => hidePost.mutate({ postId: post.id, hidden: !post.isHidden })} disabled={hidePost.isPending} /> : null}

      {commentsOpen ? (
        <View style={{ gap: 10, borderTopWidth: 1, borderTopColor: KAM.border, paddingTop: 12 }}>
          {comments.isLoading ? <Text style={ui.body}>Chargement des commentaires…</Text> : null}
          {comments.error ? <InlineNotice tone="warning">Les commentaires ne sont pas disponibles pour le moment.</InlineNotice> : null}
          {comments.data?.length === 0 ? <Text style={ui.body}>Soyez le premier à commenter.</Text> : null}
          {comments.data?.map((comment) => (
            <View key={comment.id} style={{ borderRadius: 12, backgroundColor: comment.isHidden ? KAM.selection : KAM.surfaceStrong, padding: 10, gap: 4 }}>
              <View style={ui.spread}>
                <Text translate={false} style={{ color: KAM.cyan, fontSize: 12, fontWeight: "800" }}>{t(comment.isHidden ? "Membre · masqué" : "Membre")}</Text>
                <Text translate={false} style={{ color: KAM.muted, fontSize: 10 }}>{date(comment.createdAt)}</Text>
              </View>
              <Text translate={false} style={ui.body}>{comment.content}</Text>
              {isAdmin ? <Pressable accessibilityRole="button" onPress={() => hideComment.mutate({ commentId: comment.id, hidden: !comment.isHidden })}>
                <Text style={{ color: KAM.warning, fontSize: 12, fontWeight: "700" }}>{comment.isHidden ? "Rendre visible" : "Masquer ce commentaire"}</Text>
              </Pressable> : null}
            </View>
          ))}
          {canInteract ? <>
            <Field label="Votre commentaire" value={commentText} onChangeText={setCommentText} placeholder="Écrivez avec respect…" multiline maxLength={1_000} />
            <PrimaryButton title={addComment.isPending ? "Envoi…" : "Envoyer le commentaire"} icon="chatbubble-ellipses-outline" onPress={() => void submitComment()} disabled={!commentText.trim() || addComment.isPending} />
          </> : (
            <PrimaryButton title="Connectez-vous pour commenter" icon="chatbubble-ellipses-outline" secondary onPress={onNeedLogin} />
          )}
          {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
        </View>
      ) : null}
    </GlassCard>
  );
}
