import { useLayoutEffect, useState } from "react";
import { Linking, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { router, useNavigation } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { Field, GlassCard, InlineNotice, Pill, PrimaryButton, Screen, ScreenHeader, SettingsSection, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { getTRPCProxyClient, trpc } from "@/lib/trpc";
import { isManualCode, MANUAL_CODE_DIGITS } from "@/shared/auth";
import { useThemeContext } from "@/lib/theme-provider";

const ADMIN_WHATSAPP = "https://wa.me/23566698848";

function validPhone(value: string) {
  return /^\+?[0-9 ()-]{8,24}$/.test(value.trim());
}

export default function ProfileScreen() {
  const { t } = useLocalization();
  useThemeContext();
  const navigation = useNavigation();
  const { error, serverUser, serverAuthenticated, serverAuthLoading, refresh } = useAuth();
  const queryClient = useQueryClient();
  const api = getTRPCProxyClient();
  const providers = trpc.auth.providers.useQuery();
  const [busy, setBusy] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const phoneIsValid = validPhone(phone);
  const canRequestPhoneVerification = serverAuthenticated && name.trim().length > 0 && phoneIsValid && !serverUser?.phoneVerified;

  useLayoutEffect(() => {
    navigation.setOptions({ title: t("Profil") });
  }, [navigation, t]);

  const sendVerificationRequest = async () => {
    if (!canRequestPhoneVerification) return;
    const message = t("Bonjour, je souhaite activer mon compte Kam Focus. Mon nom est {0} et mon numéro est {1}.", name.trim(), phone.trim());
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
      setName("");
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

  return (
    <Screen>
      <ScreenHeader eyebrow="VOTRE ESPACE" title="Profil" subtitle="Votre compte Kam Focus." />
      {serverAuthLoading ? <Text style={ui.body}>{t("Vérification de votre compte…")}</Text> : null}
      {error ? <InlineNotice tone="warning">{t("Votre compte n’a pas pu être actualisé. Réessayez.")}</InlineNotice> : null}
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}

      {serverAuthenticated && serverUser ? <>
        <GlassCard>
          <View style={ui.spread}>
            <Text style={ui.cardTitle}>{serverUser.email}</Text>
            <Pill tone={serverUser.role === "admin" ? "success" : "violet"}>{serverUser.role === "admin" ? t("Administrateur") : t("Membre")}</Pill>
          </View>
          <PrimaryButton title={t("Paramètres du profil")} icon="settings-outline" onPress={() => router.push("/settings" as never)} />
        </GlassCard>

        <SettingsSection title="Vérification du numéro" summary={t("Facultatif")} icon="call-outline">
          <GlassCard>
            {serverUser.phoneVerified ? <InlineNotice tone="success">{t("Un numéro est déjà vérifié.")}</InlineNotice> : <>
              <InlineNotice>{t("Facultatif. Cela ne change pas vos accès ni vos achats.")}</InlineNotice>
              <Field label={t("Nom pour le message")} value={name} onChangeText={setName} placeholder={t("Votre nom")} autoCapitalize="words" maxLength={100} />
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

        {serverUser.role === "admin" ? <GlassCard>
          <Text style={ui.cardTitle}>{t("Administration")}</Text>
          <PrimaryButton title={t("Ouvrir le Dashboard Admin")} icon="analytics-outline" onPress={() => router.push("/admin" as never)} />
        </GlassCard> : null}

        <SettingsSection title="Mes crédits" summary={t("Solde et achats")} icon="wallet-outline">
          <GlassCard>
            <Text style={ui.body}>{t("Consultez votre solde et vos demandes de paiement.")}</Text>
            <PrimaryButton title={t("Acheter des crédits")} icon="wallet-outline" onPress={() => router.push("/credits" as never)} />
          </GlassCard>
        </SettingsSection>
      </> : !serverAuthLoading ? <GlassCard>
        <Text style={ui.cardTitle}>{t("Connectez-vous pour ouvrir votre profil")}</Text>
        <PrimaryButton title={t("Se connecter")} icon="mail-outline" onPress={() => router.push("/login" as never)} />
      </GlassCard> : null}
    </Screen>
  );
}
