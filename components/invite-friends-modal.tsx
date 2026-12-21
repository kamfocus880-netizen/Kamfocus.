import { useEffect, useState } from "react";
import { Linking, Modal, Platform, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { openAuthModal } from "@/lib/auth-modal-store";
import { GlassCard, InlineNotice, KAM, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import { REFERRED_BONUS_CREDITS, REFERRER_REWARD_CREDITS } from "@/shared/referral";

const OPEN_INVITE_EVENT = "kamfocus:open-invite";

export function openInviteModal(): void {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_INVITE_EVENT));
  }
}

/** Carte compacte affichée sur l’Accueil (et Profil) pour inviter des amis et gagner des crédits. */
export function InviteFriendsCard() {
  const { t, number } = useLocalization();
  useThemeContext();

  return (
    <GlassCard>
      <View style={ui.spread}>
        <Text style={ui.cardTitle}>Inviter des amis</Text>
        <Pill tone="success">{t("+{0} crédits", number(REFERRER_REWARD_CREDITS))}</Pill>
      </View>
      <Text style={ui.body}>
        {t("Partagez votre lien Kam Focus : vous gagnez {0} crédits à chaque ami inscrit, et votre ami reçoit {1} crédits de bienvenue.", number(REFERRER_REWARD_CREDITS), number(REFERRED_BONUS_CREDITS))}
      </Text>
      <PrimaryButton
        title="Partager le lien"
        icon="gift-outline"
        onPress={openInviteModal}
      />
    </GlassCard>
  );
}

/** Fenêtre de partage du lien de parrainage (ouverte via le bouton ou via ?action=invite depuis une notification). */
export function InviteFriendsModal() {
  const { t, number, isRTL } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const { serverAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const summary = trpc.referrals.summary.useQuery(undefined, { enabled: open && serverAuthenticated });

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onOpen = () => { setFeedback(null); setOpen(true); };
    window.addEventListener(OPEN_INVITE_EVENT, onOpen);
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "invite") {
      setOpen(true);
      params.delete("action");
      const next = params.toString();
      const cleanUrl = window.location.pathname + (next ? `?${next}` : "") + window.location.hash;
      try { window.history.replaceState({}, "", cleanUrl); } catch { /* ignore */ }
    }
    return () => window.removeEventListener(OPEN_INVITE_EVENT, onOpen);
  }, []);

  if (!open) return null;

  const shareUrl = summary.data?.shareUrl ?? "https://kamfocus.com";
  const shareText = t("Rejoins-moi sur Kam Focus pour créer des vidéos, photos et musiques avec l’IA ! Inscris-toi avec mon lien et reçois {0} crédits gratuits :", number(REFERRED_BONUS_CREDITS));

  const copyLink = async () => {
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        await Clipboard.setStringAsync(shareUrl);
      }
      setFeedback(t("Lien copié ! Partagez-le à vos amis pour gagner des crédits."));
    } catch {
      setFeedback(shareUrl);
    }
  };

  const nativeShare = async () => {
    setFeedback(null);
    if (Platform.OS === "web" && typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Kam Focus", text: shareText, url: shareUrl });
        setFeedback(t("Merci pour votre partage ! Vos crédits arriveront dès l’inscription de votre ami."));
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    await copyLink();
  };

  const shareFacebook = async () => {
    const fbUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`;
    try { await Linking.openURL(fbUrl); } catch { await copyLink(); }
  };

  const shareWhatsApp = async () => {
    const waUrl = `https://wa.me/?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;
    try { await Linking.openURL(waUrl); } catch { await copyLink(); }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="invite-friends-modal">
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <Ionicons name="gift" size={22} color={KAM.violet} />
              <Text accessibilityRole="header" style={styles.title}>{t("Inviter des amis")}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={() => setOpen(false)} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={KAM.text} />
            </Pressable>
          </View>

          <Text style={styles.subtitle}>
            {t("Gagnez {0} crédits pour chaque ami inscrit grâce à votre lien. Votre ami reçoit {1} crédits de bienvenue.", number(REFERRER_REWARD_CREDITS), number(REFERRED_BONUS_CREDITS))}
          </Text>

          {!serverAuthenticated ? (
            <View style={styles.actions}>
              <InlineNotice tone="warning">Connectez-vous pour obtenir votre lien personnel et cumuler vos crédits d’invitation.</InlineNotice>
              <PrimaryButton title="Se connecter" icon="log-in-outline" onPress={() => { setOpen(false); openAuthModal("signup"); }} />
            </View>
          ) : (
            <View style={styles.actions}>
              <View style={styles.statsRow}>
                <View style={styles.statBox}>
                  <Text style={styles.statValue} translate={false}>{number(summary.data?.invitedCount ?? 0)}</Text>
                  <Text style={styles.statLabel}>Amis invités</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue} translate={false}>{number(summary.data?.totalCreditsEarned ?? 0)}</Text>
                  <Text style={styles.statLabel}>Crédits gagnés</Text>
                </View>
              </View>

              <View style={styles.linkBox}>
                <Text translate={false} numberOfLines={1} style={styles.linkText}>{shareUrl}</Text>
              </View>

              <PrimaryButton title="Partager le lien" icon="share-social-outline" onPress={() => void nativeShare()} />
              <View style={styles.secondaryRow}>
                <PrimaryButton title="Facebook" icon="logo-facebook" secondary onPress={() => void shareFacebook()} style={{ flex: 1 }} />
              </View>
              <View style={styles.secondaryRow}>
                <PrimaryButton title="Copier le lien" icon="copy-outline" secondary onPress={() => void copyLink()} style={{ flex: 1 }} />
                <PrimaryButton title="WhatsApp" icon="logo-whatsapp" secondary onPress={() => void shareWhatsApp()} style={{ flex: 1 }} />
              </View>
              {feedback ? <InlineNotice>{feedback}</InlineNotice> : null}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(10, 20, 40, 0.62)" },
  card: {
    width: "100%",
    maxWidth: 380,
    gap: 12,
    padding: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surface,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  headerTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: KAM.text, fontSize: 18, fontWeight: "800" },
  closeBtn: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: KAM.surfaceStrong },
  subtitle: { color: KAM.muted, fontSize: 13, lineHeight: 19 },
  actions: { gap: 10 },
  statsRow: { flexDirection: "row", gap: 10 },
  statBox: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surfaceStrong,
    alignItems: "center",
    gap: 2,
  },
  statValue: { color: KAM.cyan, fontSize: 20, fontWeight: "800" },
  statLabel: { color: KAM.muted, fontSize: 11, fontWeight: "700" },
  linkBox: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: KAM.violet,
    backgroundColor: KAM.selection,
  },
  linkText: { color: KAM.text, fontSize: 12, fontWeight: "700" },
  secondaryRow: { flexDirection: "row", gap: 8 },
});
