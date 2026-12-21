import { useEffect, useLayoutEffect, useState } from "react";
import { Linking, Platform, View } from "react-native";
import Constants from "expo-constants";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { router, useNavigation } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, SettingsSection, ui } from "@/components/kam-focus-ui";
import { BuyCreditsSheet } from "@/components/buy-credits-sheet";
import { AddEmailCard } from "@/components/add-email-card";
import { LegalLinks } from "@/components/legal-links";
import { Avatar, DeleteAccountSheet, LinkRow, ToggleRow, WalletHistory, initialsOf } from "@/components/profile-parts";
import { useAuth } from "@/hooks/use-auth";
import { pickAvatar } from "@/lib/avatar-upload";
import { getApiBaseUrl } from "@/constants/app";
import { OffAppPushControls } from "@/components/off-app-push";
import { InviteFriendsCard } from "@/components/invite-friends-modal";
import { readSignInIdentity, type SignInIdentity } from "@/lib/supabase-identity";
import { getTRPCProxyClient, trpc } from "@/lib/trpc";
import { isManualCode, MANUAL_CODE_DIGITS } from "@/shared/auth";
import { useThemeContext } from "@/lib/theme-provider";
import type { AppLocale } from "@/lib/localization/core";
import { AuthPanel } from "@/components/auth-panel";
import { CreatorStatusLine } from "@/components/creator-status-line";
import { PaymentMethodsBadge } from "@/components/low-credit-banner";

const ADMIN_WHATSAPP = "https://wa.me/23566698848";
const SUPPORT_EMAIL = "kamfocus880@gmail.com";
const NAME_MAX = 60;

const themeChoices = [
  { value: "classic", label: "Ancien thème" },
  { value: "sky", label: "Ciel bleu" },
] as const;
const languageChoices = [
  { value: "auto", label: "Automatique" },
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
  { value: "bn", label: "বাংলা" },
] as const;

function validPhone(value: string) {
  return /^\+?[0-9 ()-]{8,24}$/.test(value.trim());
}

function Chip({ label, selected, translate = true, onPress }: { label: string; selected: boolean; translate?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 42, justifyContent: "center", borderRadius: 13, borderWidth: 1, borderColor: selected ? KAM.violet : KAM.border, backgroundColor: selected ? KAM.selection : KAM.surface, paddingHorizontal: 12, opacity: pressed ? 0.75 : 1 })}
    >
      <Text translate={translate}>{label}</Text>
    </Pressable>
  );
}

export default function ProfileScreen() {
  const { t, number, languagePreference, setLanguagePreference, error: localizeError } = useLocalization();
  const { theme, setTheme } = useThemeContext();
  const navigation = useNavigation();
  const { error, serverUser, serverAuthenticated, serverAuthLoading, refresh, logout } = useAuth();
  const queryClient = useQueryClient();
  const api = getTRPCProxyClient();
  const providers = trpc.auth.providers.useQuery();
  const [busy, setBusy] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const phoneIsValid = validPhone(phone);
  const canRequestPhoneVerification = serverAuthenticated && contactName.trim().length > 0 && phoneIsValid && !serverUser?.phoneVerified;

  useLayoutEffect(() => {
    navigation.setOptions({ title: t("Profil") });
  }, [navigation, t]);

  const profile = trpc.profile.get.useQuery(undefined, { enabled: serverAuthenticated });
  const wallet = trpc.wallet.summary.useQuery(undefined, { enabled: serverAuthenticated });
  const saveName = trpc.profile.updateName.useMutation();
  const uploadAvatar = trpc.profile.uploadAvatar.useMutation();
  const removeAvatar = trpc.profile.removeAvatar.useMutation();
  const savePrefs = trpc.profile.setNotificationPrefs.useMutation();
  const [identity, setIdentity] = useState<SignInIdentity>({ method: "email", picture: null });
  const [draftName, setDraftName] = useState<string | null>(null);
  const [localPrefs, setLocalPrefs] = useState<{ payments: boolean; generation: boolean; feed: boolean } | null>(null);
  const [buyOpen, setBuyOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const savedName = profile.data?.displayName ?? "";
  const displayName = draftName ?? savedName;
  const prefs = localPrefs ?? profile.data?.notifications ?? { payments: true, generation: true, feed: true };
  const setDisplayName = (value: string) => setDraftName(value);
  const isAdmin = serverUser?.role === "admin";
  const avatarUri = profile.data?.avatarUrl ? `${getApiBaseUrl()}${profile.data.avatarUrl}` : identity.picture;

  useEffect(() => { if (serverAuthenticated) void readSignInIdentity().then(setIdentity); }, [serverAuthenticated]);

  const submitName = async () => {
    setNotice(null);
    try {
      await saveName.mutateAsync({ displayName });
      await profile.refetch();
      setDraftName(null);
      setNotice(t("Nom enregistré."));
    } catch {
      setNotice(t("Le nom n’a pas pu être enregistré."));
    }
  };

  const changePhoto = async () => {
    setNotice(null);
    try {
      const picked = await pickAvatar();
      if (!picked) return;
      await uploadAvatar.mutateAsync(picked);
      await profile.refetch();
    } catch {
      setNotice(t("La photo n’a pas pu être enregistrée. Choisissez une image de moins de 2 Mo."));
    }
  };

  const deletePhoto = async () => {
    setNotice(null);
    try {
      await removeAvatar.mutateAsync();
      await profile.refetch();
    } catch {
      setNotice(t("La photo n’a pas pu être retirée."));
    }
  };

  const togglePref = async (key: "payments" | "generation" | "feed", value: boolean) => {
    setLocalPrefs({ ...prefs, [key]: value });
    try {
      setLocalPrefs(await savePrefs.mutateAsync({ [key]: value }));
    } catch {
      setLocalPrefs(null);
      setNotice(t("Le réglage n’a pas pu être enregistré."));
    }
  };

  const chooseLanguage = async (value: AppLocale | "auto") => {
    try { await setLanguagePreference(value); } catch { setNotice(t("Le choix de langue n’a pas pu être enregistré.")); }
  };

  const openSupport = async () => {
    const message = t("Bonjour, j’ai besoin d’aide avec Kam Focus. Mon compte : {0}", serverUser?.email ?? (serverUser ? `#${serverUser.id}` : ""));
    try { await Linking.openURL(`${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`); } catch { setNotice(t("WhatsApp n’a pas pu être ouvert.")); }
  };

  const openEmail = async () => {
    try { await Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Kam Focus")}`); } catch { setNotice(`${SUPPORT_EMAIL}`); }
  };

  const leave = async () => {
    try { await logout(); } catch { /* the session may already be gone */ }
    queryClient.clear();
    router.replace("/(tabs)" as never);
  };

  const signOut = async () => {
    setSigningOut(true);
    setNotice(null);
    try {
      await leave();
    } catch {
      setNotice(t("La déconnexion n’a pas pu être terminée. Réessayez."));
      setSigningOut(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.account.delete.mutate({ confirmation: "SUPPRIMER" });
      setDeleteOpen(false);
      await leave();
    } catch (cause) {
      setDeleteError(localizeError(cause));
      setDeleting(false);
    }
  };

  const sendVerificationRequest = async () => {
    if (!canRequestPhoneVerification) return;
    const message = t("Bonjour, je souhaite activer mon compte Kam Focus. Mon nom est {0} et mon numéro est {1}.", contactName.trim(), phone.trim());
    setNotice(null);
    try {
      await Linking.openURL(`${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`);
      setNotice(t("WhatsApp est ouvert. Vérifiez le message puis envoyez-le vous-même."));
    } catch {
      setNotice(t("WhatsApp n’a pas pu être ouvert."));
    }
  };

  const verifyCode = async () => {
    if (!serverAuthenticated || !phoneIsValid || !isManualCode(verificationCode.trim())) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.auth.verifyManualCode.mutate({ phone: phone.trim(), code: verificationCode.trim() });
      if (!result.phoneVerified) throw new Error("verification_failed");
      setVerificationCode("");
      setContactName("");
      setPhone("");
      await refresh();
      await queryClient.invalidateQueries();
      setNotice(t("Votre numéro est vérifié. Cette étape reste facultative."));
    } catch {
      setNotice(t("Le code n’a pas pu être vérifié. Réessayez."));
    } finally {
      setBusy(false);
    }
  };

  const creations = profile.data?.creations ?? { image: 0, video: 0, music: 0 };
  const version = Constants.expoConfig?.version ?? "";

  return (
    <Screen>
      <ScreenHeader eyebrow="VOTRE ESPACE" title="Profil" subtitle="Votre compte Kam Focus." />
      {serverAuthLoading ? <Text style={ui.body}>{t("Vérification de votre compte…")}</Text> : null}
      {error ? <InlineNotice tone="warning">{t("Votre compte n’a pas pu être actualisé. Réessayez.")}</InlineNotice> : null}
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}

      {serverAuthenticated && serverUser ? <>
        <GlassCard>
          <View style={{ alignItems: "center", gap: 10 }}>
            <Avatar uri={avatarUri} initials={initialsOf(profile.data?.displayName, serverUser.email)} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
              <PrimaryButton title={uploadAvatar.isPending ? t("Envoi…") : t("Changer la photo")} icon="camera-outline" secondary onPress={() => void changePhoto()} disabled={uploadAvatar.isPending} />
              {profile.data?.avatarUrl ? <PrimaryButton title={t("Retirer")} icon="trash-outline" secondary onPress={() => void deletePhoto()} disabled={removeAvatar.isPending} /> : null}
            </View>
            {serverUser.email ? <Text translate={false} selectable style={ui.body}>{serverUser.email}</Text> : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pill tone="cyan">{profile.data?.loginMethod === "phone-simple" ? t("Téléphone") : identity.method === "google" ? "Google" : identity.method === "facebook" || profile.data?.loginMethod === "supabase-oauth" ? "Facebook" : !serverUser.email ? t("Téléphone") : t("E-mail")}</Pill>
              <Pill tone={isAdmin ? "success" : "violet"}>{isAdmin ? t("Administrateur") : t("Membre")}</Pill>
            </View>
          </View>
          <Field label={t("Nom affiché")} value={displayName} onChangeText={setDisplayName} placeholder={t("Votre nom")} autoCapitalize="words" maxLength={NAME_MAX} />
          <PrimaryButton title={saveName.isPending ? t("Enregistrement…") : t("Enregistrer")} icon="checkmark-outline" onPress={() => void submitName()} disabled={saveName.isPending || !displayName.trim() || displayName.trim() === savedName} />
        </GlassCard>

        {!serverUser.email ? <AddEmailCard pendingEmail={profile.data?.pendingEmail ?? null} onLinked={() => {
          void refresh();
          void profile.refetch();
          setNotice(t("Email ajouté. Vous pourrez aussi vous connecter avec cette adresse."));
        }} /> : null}

        <GlassCard>
          <View style={ui.spread}>
            <Text style={ui.cardTitle}>{t("Mes crédits")}</Text>
            <Text translate={false} style={ui.number}>{number(wallet.data?.balanceCredits ?? 0)}</Text>
          </View>
          <CreatorStatusLine />
          <PaymentMethodsBadge />
          <PrimaryButton title={t("Acheter des crédits")} icon="wallet-outline" onPress={() => setBuyOpen(true)} />
          <SettingsSection title="Historique" icon="receipt-outline">
            <WalletHistory />
          </SettingsSection>
        </GlassCard>

        <GlassCard>
          <Text style={ui.cardTitle}>{t("Mes créations")}</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {([["Vidéos", creations.video], ["Photos", creations.image], ["Musique", creations.music]] as const).map(([label, count]) => (
              <View key={label} style={{ flex: 1, alignItems: "center", gap: 2, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surface }}>
                <Text translate={false} style={ui.number}>{number(count)}</Text>
                <Text style={{ color: KAM.muted, fontSize: 12 }}>{t(label)}</Text>
              </View>
            ))}
          </View>
          <PrimaryButton title={t("Voir mes créations")} icon="albums-outline" secondary onPress={() => router.push("/(tabs)/projects" as never)} />
        </GlassCard>

        <SettingsSection title="Notifications" icon="notifications-outline">
          <GlassCard>
            <ToggleRow label={t("Paiements et crédits")} value={prefs.payments} onChange={(value) => void togglePref("payments", value)} />
            <ToggleRow label={t("Création terminée")} value={prefs.generation} onChange={(value) => void togglePref("generation", value)} />
            <ToggleRow label={t("Nouveaux posts du fil")} value={prefs.feed} onChange={(value) => void togglePref("feed", value)} />
            {serverUser ? <OffAppPushControls userId={serverUser.id} /> : null}
            <PrimaryButton title={t("Voir mes notifications")} icon="notifications-outline" secondary onPress={() => router.push("/notifications" as never)} />
          </GlassCard>
      <InviteFriendsCard />
        </SettingsSection>

        <SettingsSection title="Apparence et langue" icon="color-palette-outline">
          <GlassCard>
            <Text style={ui.cardTitle}>{t("Thème")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {themeChoices.map((choice) => <Chip key={choice.value} label={choice.label} selected={theme === choice.value} onPress={() => setTheme(choice.value)} />)}
            </View>
            <Text style={ui.cardTitle}>{t("Langue")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {languageChoices.map((choice) => <Chip key={choice.value} label={choice.label} translate={choice.value === "auto"} selected={languagePreference === choice.value} onPress={() => void chooseLanguage(choice.value)} />)}
            </View>
          </GlassCard>
        </SettingsSection>

        <SettingsSection title="Aide" icon="help-circle-outline">
          <GlassCard>
            <PrimaryButton title={t("Contacter le support")} icon="logo-whatsapp" onPress={() => void openSupport()} />
            <PrimaryButton title={SUPPORT_EMAIL} icon="mail-outline" secondary onPress={() => void openEmail()} />
          </GlassCard>
        </SettingsSection>

        <SettingsSection title="Vérification du numéro" summary={t("Facultatif")} icon="call-outline">
          <GlassCard>
            {serverUser.phoneVerified ? <InlineNotice tone="success">{t("Un numéro est déjà vérifié.")}</InlineNotice> : <>
              <InlineNotice>{t("Facultatif. Cela ne change pas vos accès ni vos achats.")}</InlineNotice>
              <Field label={t("Nom pour le message")} value={contactName} onChangeText={setContactName} placeholder={t("Votre nom")} autoCapitalize="words" maxLength={100} />
              <Field label={t("Numéro de téléphone")} value={phone} onChangeText={setPhone} placeholder="+235 XX XX XX XX" keyboardType="phone-pad" maxLength={24} />
              <PrimaryButton title={t("Ouvrir WhatsApp")} icon="logo-whatsapp" onPress={() => void sendVerificationRequest()} disabled={!canRequestPhoneVerification} />
              {providers.data?.manualCodes === true ? <>
                <Field label={t("Code de vérification")} value={verificationCode} onChangeText={(value) => setVerificationCode(value.replace(/\D/g, "").slice(0, MANUAL_CODE_DIGITS))} placeholder={t("Code à 4 chiffres")} keyboardType="number-pad" maxLength={MANUAL_CODE_DIGITS} />
                <PrimaryButton title={busy ? t("Vérification…") : t("Vérifier le code")} icon="shield-checkmark-outline" onPress={() => void verifyCode()} disabled={busy || !isManualCode(verificationCode.trim())} />
              </> : null}
              {providers.data?.manualCodes === false ? <InlineNotice tone="warning">{t("La vérification facultative est indisponible.")}</InlineNotice> : null}
            </>}
          </GlassCard>
        </SettingsSection>

        {isAdmin ? <GlassCard>
          <Text style={ui.cardTitle}>{t("Administration")}</Text>
          <PrimaryButton title={t("Ouvrir le Dashboard Admin")} icon="analytics-outline" onPress={() => router.push("/admin" as never)} />
        </GlassCard> : null}

        <SettingsSection title="Sécurité" icon="shield-checkmark-outline">
          <GlassCard>
            <LinkRow title={t("Mot de passe et sécurité")} onPress={() => router.push("/settings" as never)} />
            {!serverUser.email ? <InlineNotice tone="warning">{t("Attention : aucun email n’est encore confirmé. Si vous vous déconnectez maintenant, vous ne pourrez pas récupérer ce compte.")}</InlineNotice> : null}
        <PrimaryButton title={signingOut ? t("Déconnexion…") : t("Se déconnecter")} icon="log-out-outline" secondary onPress={() => void signOut()} disabled={signingOut} />
            {isAdmin ? <InlineNotice tone="muted">{t("Un compte administrateur ne peut pas être supprimé.")}</InlineNotice>
              : <LinkRow danger title={t("Supprimer mon compte")} onPress={() => { setDeleteError(null); setDeleteOpen(true); }} />}
          </GlassCard>
        </SettingsSection>

        <LegalLinks />
        {version ? <Text translate={false} style={{ color: KAM.muted, fontSize: 12, textAlign: "center" }}>{`Kam Focus v${version}`}</Text> : null}

        <BuyCreditsSheet visible={buyOpen} onClose={() => { setBuyOpen(false); void wallet.refetch(); void profile.refetch(); }} />
        <DeleteAccountSheet visible={deleteOpen} balance={wallet.data?.balanceCredits ?? 0} busy={deleting} error={deleteError} onCancel={() => setDeleteOpen(false)} onConfirm={() => void confirmDelete()} />
      </> : !serverAuthLoading ? <>
        <Text style={ui.body}>{t("Connectez-vous ou créez un compte pour ouvrir votre profil, vos crédits et vos créations.")}</Text>
        <AuthPanel embedded initialMode="signin" />
      </> : null}
    </Screen>
  );
}
