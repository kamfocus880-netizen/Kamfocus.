import Ionicons from "@expo/vector-icons/Ionicons";
import { useThemeContext } from "@/lib/theme-provider";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { router, useNavigation } from "expo-router";
import { openAuthModal } from "@/lib/auth-modal-store";
import { COMMUNITY_CONTENT_TYPES, COMMUNITY_KINDS, COMMUNITY_PHOTO_MAX_BYTES, COMMUNITY_VIDEO_MAX_BYTES, type CommunityKind } from "@/shared/community";
import { CommunityPostCard } from "@/components/community-post-card";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, SmallLabel, ui } from "@/components/kam-focus-ui";
import { HomeRulesModal } from "@/components/home-rules-modal";
import { InviteFriendsCard } from "@/components/invite-friends-modal";
import { LowCreditBanner, PaymentMethodsBadge } from "@/components/low-credit-banner";
import { MonetizationSlot } from "@/components/monetization-slot";
import { ProServiceCard } from "@/components/pro-service-card";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { linkPlatformLabel, normalizeLinkUrl, parseSocialLink } from "@/shared/social-links";

type PickedMedia = { uri: string; fileName: string; defaultName: boolean; contentType: string; size: number };

function mediaTypeFor(asset: ImagePicker.ImagePickerAsset, kind: "photo" | "video"): string {
  if (asset.mimeType) return asset.mimeType.toLowerCase();
  const filename = asset.fileName?.toLowerCase() ?? "";
  if (filename.endsWith(".png")) return "image/png";
  if (filename.endsWith(".webp")) return "image/webp";
  if (filename.endsWith(".mp4")) return "video/mp4";
  return kind === "photo" ? "image/jpeg" : "video/mp4";
}

function kindLabel(kind: CommunityKind) {
  return kind === "text" ? "Texte" : kind === "photo" ? "Photo" : kind === "video" ? "Vidéo" : "Lien";
}

export default function HomeScreen() {
  useThemeContext();
  const navigation = useNavigation();
  const { t, number } = useLocalization();
  useLayoutEffect(() => {
    navigation.setOptions({ title: t("Accueil") });
  }, [navigation, t]);

  const { serverUser, serverAuthenticated, serverAuthLoading } = useAuth();
  const isAdmin = serverAuthenticated && serverUser?.role === "admin";
  const [draftKind, setDraftKind] = useState<CommunityKind>("text");
  const [draft, setDraft] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [pickedMedia, setPickedMedia] = useState<PickedMedia | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const feed = trpc.community.feed.useQuery(undefined, { enabled: !serverAuthLoading, refetchInterval: 30_000, refetchOnReconnect: true });
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated });
  const uploadTarget = trpc.community.uploadTarget.useMutation();
  const publish = trpc.community.publish.useMutation({
    onSuccess: async () => {
      setDraft("");
      setLinkUrl("");
      setPickedMedia(null);
      setDraftKind("text");
      setComposerOpen(false);
      setNotice("Votre publication est maintenant visible dans le fil.");
      await utils.community.feed.invalidate();
    },
    onError: () => setNotice("La publication n’a pas pu être ajoutée. Vérifiez les informations et réessayez."),
  });

  const selectMedia = async () => {
    const mediaKind = draftKind === "video" ? "video" : "photo";
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: [mediaKind === "photo" ? "images" : "videos"],
        allowsEditing: mediaKind === "photo",
        quality: 0.82,
        videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      let fileSize: number | undefined;
      if (Platform.OS === "web") {
        fileSize = asset.fileSize;
      } else {
        const info = await FileSystem.getInfoAsync(asset.uri);
        fileSize = info.exists ? info.size : undefined;
      }
      if (typeof fileSize !== "number" || !Number.isFinite(fileSize) || fileSize <= 0) {
        setNotice("La taille du fichier ne peut pas être vérifiée. Choisissez-en un autre.");
        return;
      }
      const maximum = mediaKind === "photo" ? COMMUNITY_PHOTO_MAX_BYTES : COMMUNITY_VIDEO_MAX_BYTES;
      if (fileSize > maximum) {
        setNotice(mediaKind === "photo" ? "Choisissez une photo de 15 Mo maximum." : "Choisissez une vidéo MP4 de 25 Mo maximum.");
        return;
      }
      const contentType = mediaTypeFor(asset, mediaKind);
      const acceptedTypes = COMMUNITY_CONTENT_TYPES[mediaKind] as readonly string[];
      if (!acceptedTypes.includes(contentType)) {
        setNotice(mediaKind === "photo" ? "Choisissez une photo JPG, PNG ou WebP." : "Choisissez une vidéo MP4.");
        return;
      }
      setPickedMedia({ uri: asset.uri, fileName: asset.fileName || (mediaKind === "photo" ? "Photo choisie" : "Vidéo choisie"), defaultName: !asset.fileName, contentType, size: fileSize });
      setNotice(null);
    } catch {
      setNotice("La galerie ne peut pas être ouverte pour le moment.");
    }
  };

  const submitPost = async () => {
    if (!serverAuthenticated) {
      openAuthModal("signup");
      return;
    }
    setNotice(null);
    try {
      let mediaKey: string | undefined;
      if (draftKind === "photo" || draftKind === "video") {
        if (!pickedMedia) {
          setNotice(draftKind === "photo" ? "Choisissez une photo avant de publier." : "Choisissez une vidéo avant de publier.");
          return;
        }
        const target = await uploadTarget.mutateAsync({ kind: draftKind, contentType: pickedMedia.contentType, sizeBytes: pickedMedia.size });
        let uploadStatus: number;
        if (Platform.OS === "web") {
          const localResponse = await fetch(pickedMedia.uri);
          if (!localResponse.ok) throw new Error("Le fichier choisi n’a pas pu être lu.");
          const uploaded = await fetch(target.uploadUrl, { method: "PUT", headers: { "Content-Type": pickedMedia.contentType }, body: await localResponse.blob() });
          uploadStatus = uploaded.status;
        } else {
          const uploaded = await FileSystem.uploadAsync(target.uploadUrl, pickedMedia.uri, {
            httpMethod: "PUT",
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: { "Content-Type": pickedMedia.contentType },
          });
          uploadStatus = uploaded.status;
        }
        if (uploadStatus < 200 || uploadStatus >= 300) throw new Error("Le fichier n’a pas pu être envoyé.");
        mediaKey = target.mediaKey;
      }
      if (draftKind === "text" && !draft.trim()) {
        setNotice("Écrivez un message avant de publier.");
        return;
      }
      if (draftKind === "link" && !linkUrl.trim()) {
        setNotice("Ajoutez un lien sécurisé avant de publier.");
        return;
      }
      await publish.mutateAsync({
        kind: draftKind,
        content: draft.trim(),
        ...(mediaKey ? { mediaKey } : {}),
        ...(draftKind === "link" ? { linkUrl: normalizeLinkUrl(linkUrl)?.toString() ?? linkUrl.trim() } : {}),
      });
    } catch {
      setNotice("La publication n’a pas pu être envoyée. Vérifiez votre connexion et réessayez.");
    }
  };

  const busy = uploadTarget.isPending || publish.isPending;
  const detectedLabel = draftKind === "link" ? linkPlatformLabel(parseSocialLink(linkUrl)?.platform) : null;

  return (
    <Screen>
      {serverAuthenticated ? <HomeRulesModal /> : null}
      <View style={ui.spread}>
        <View style={ui.row}>
          <View style={{ width: 44, height: 44, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: KAM.selection }}><Ionicons name="sparkles-outline" size={22} color={KAM.violet} accessibilityElementsHidden importantForAccessibility="no" /></View>
          <View>
            <SmallLabel>LE FIL DE LA COMMUNAUTÉ</SmallLabel>
            <Text style={{ color: KAM.text, fontSize: 19, fontWeight: "800" }}>Kam Focus</Text>
          </View>
        </View>
        {serverAuthenticated ? <Pill tone={isAdmin ? "success" : "cyan"}>{isAdmin ? "ADMIN" : "MEMBRE"}</Pill> : null}
      </View>

      <ScreenHeader title="Les nouvelles de Kam Focus" subtitle="Annonces, idées et créations partagées par l’Administration." />

      {serverAuthLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {!serverAuthenticated && !serverAuthLoading ? <GlassCard>
        <Text style={ui.cardTitle}>Bienvenue sur Kam Focus</Text>
        <Text style={ui.body}>Parcourez librement le fil et les studios. Connectez-vous ou créez un compte pour créer, réagir et commenter.</Text>
        <PrimaryButton title="Connexion ou créer un compte" icon="person-add-outline" onPress={() => openAuthModal("signup")} />
      </GlassCard> : null}

      {serverAuthenticated ? <GlassCard>
        <View style={ui.spread}><Text style={ui.cardTitle}>Mes crédits</Text><Text style={{ color: KAM.cyan, fontWeight: "800", fontSize: 18 }}>{wallet.data?.balanceCredits == null ? "…" : number(wallet.data.balanceCredits)}</Text></View>
        <Text style={ui.body}>Solde disponible pour les créations payantes.</Text>
        <PaymentMethodsBadge />
        <PrimaryButton title="Acheter des crédits" icon="wallet-outline" onPress={() => router.push("/credits" as never)} />
      </GlassCard> : null}

      {serverAuthenticated ? <LowCreditBanner /> : null}

      <InviteFriendsCard />

      {isAdmin ? <GlassCard style={{ gap: 12 }}>
        <View style={ui.spread}>
          <View><SmallLabel>PUBLICATION ADMIN</SmallLabel><Text style={ui.cardTitle}>Partager avec la communauté</Text></View>
          <Pressable accessibilityRole="button" onPress={() => setComposerOpen((value) => !value)}><Text style={{ color: KAM.cyan, fontWeight: "800" }}>{composerOpen ? "Fermer" : "Publier"}</Text></Pressable>
        </View>
        {composerOpen ? <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
            {COMMUNITY_KINDS.map((kind) => {
              const active = draftKind === kind;
              return <Pressable key={kind} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => { setDraftKind(kind); setPickedMedia(null); setNotice(null); }} style={{ borderRadius: 12, borderWidth: 1, borderColor: active ? KAM.violet : KAM.border, backgroundColor: active ? KAM.selection : KAM.surfaceStrong, paddingHorizontal: 12, paddingVertical: 9 }}>
                <Text style={{ color: active ? KAM.text : KAM.muted, fontSize: 12, fontWeight: "700" }}>{kindLabel(kind)}</Text>
              </Pressable>;
            })}
          </View>
          {draftKind !== "link" ? <Field label={draftKind === "text" ? "Votre message" : "Petit texte (facultatif)"} value={draft} onChangeText={setDraft} placeholder={draftKind === "text" ? "Écrivez votre annonce…" : "Ajoutez quelques mots…"} multiline maxLength={4_000} /> : <>
            <Field label="Petit texte (facultatif)" value={draft} onChangeText={setDraft} placeholder="Dites de quoi parle ce lien…" maxLength={1_000} />
            <Field label="Lien du réseau social ou de la page" value={linkUrl} onChangeText={setLinkUrl} placeholder="Collez ici un lien YouTube, TikTok, Instagram, Facebook ou Snapchat…" autoCapitalize="none" keyboardType="url" maxLength={2_048} />
            {linkUrl.trim() ? <Text style={ui.body}>{detectedLabel ? t("Détecté : {0}. Le fil le lira automatiquement, sans le son.", detectedLabel) : t("Lien non reconnu : le fil affichera une carte avec un aperçu.")}</Text> : null}
          </>}
          {draftKind === "photo" || draftKind === "video" ? <>
            <PrimaryButton title={pickedMedia ? "Changer le fichier choisi" : draftKind === "photo" ? "Choisir une photo" : "Choisir une vidéo"} icon={draftKind === "photo" ? "image-outline" : "videocam-outline"} secondary onPress={() => void selectMedia()} />
            {pickedMedia ? <Text translate={false} style={ui.body}>{pickedMedia.defaultName ? t(pickedMedia.fileName) : pickedMedia.fileName} · {number(Math.ceil(pickedMedia.size / (1024 * 1024)))} MB</Text> : <Text style={ui.body}>Maximum : 15 Mo par photo et 25 Mo par vidéo MP4.</Text>}
          </> : null}
          <PrimaryButton title={busy ? "Publication en cours…" : "Publier dans le fil"} icon="paper-plane-outline" onPress={() => void submitPost()} disabled={busy || (draftKind === "photo" || draftKind === "video" ? !pickedMedia : draftKind === "text" ? !draft.trim() : !linkUrl.trim())} />
        </> : null}
        {notice ? <InlineNotice tone={notice.includes("maintenant visible") ? "success" : "warning"}>{notice}</InlineNotice> : null}
      </GlassCard> : null}

      {!serverAuthLoading ? <>
        <View style={ui.spread}>
          <Text style={ui.cardTitle}>Publications récentes</Text>
          <Pressable accessibilityRole="button" onPress={() => void feed.refetch()}><Text style={{ color: KAM.cyan, fontSize: 13, fontWeight: "700" }}>Actualiser</Text></Pressable>
        </View>
        {feed.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
        {feed.error ? <InlineNotice tone="warning">Le fil n’a pas pu être chargé. Vérifiez votre connexion et réessayez.</InlineNotice> : null}
        {feed.data?.length === 0 ? <GlassCard><Text style={ui.cardTitle}>Rien de nouveau pour l’instant</Text><Text style={ui.body}>Les publications de Kam Focus apparaîtront ici.</Text></GlassCard> : null}
        {feed.data?.map((post) => <CommunityPostCard key={post.id} post={post} isAdmin={isAdmin} canInteract={serverAuthenticated} onNeedLogin={() => openAuthModal("signin")} />)}
      </> : null}

      <View style={ui.section}>
        <Text style={ui.cardTitle}>Créer quelque chose</Text>
        <PrimaryButton title="Créer une image" icon="aperture-outline" onPress={() => router.push("/(tabs)/photos" as never)} />
        <PrimaryButton title="Créer une vidéo ou une musique" icon="videocam-outline" secondary onPress={() => router.push("/(tabs)/videos" as never)} />
        <PrimaryButton title="Créer une musique" icon="musical-notes-outline" secondary onPress={() => router.push("/(tabs)/music" as never)} />
      </View>
      <ProServiceCard />
      <MonetizationSlot />
    </Screen>
  );
}
