import { useLayoutEffect, useState } from "react";
import { Platform, View } from "react-native";
import { router, useNavigation } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";

import { Field, GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, SettingsSection, SmallLabel, ui } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { LegalLinks } from "@/components/legal-links";
import { useThemeContext } from "@/lib/theme-provider";
import { useAuth } from "@/hooks/use-auth";
import { changeSignedInPassword } from "@/lib/supabase-auth";
import { registerPasskey, isPasskeyAvailable } from "@/lib/passkey-auth";
import { trpc } from "@/lib/trpc";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validateNewPassword } from "@/shared/account-auth";
import type { AppLocale } from "@/lib/localization/core";

const languageLabels: Record<AppLocale, string> = {
  fr: "Français",
  en: "English",
  ar: "العربية",
  bn: "বাংলা",
};

const themeChoices = [
  { value: "classic", label: "Ancien thème" },
  { value: "sky", label: "Ciel bleu" },
] as const;

export default function SettingsScreen() {
  const navigation = useNavigation();
  const { t, number, date, locale, languagePreference, setLanguagePreference } = useLocalization();
  const { theme, setTheme } = useThemeContext();
  const { serverUser, serverAuthenticated, serverAuthLoading, logout } = useAuth();
  const queryClient = useQueryClient();
  const providers = trpc.auth.providers.useQuery();
  const passkeys = trpc.auth.passkeys.useQuery(undefined, { enabled: serverAuthenticated });
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: t("Paramètres") });
  }, [navigation, t]);

  const chooseLanguage = async (value: AppLocale | "auto") => {
    setNotice(null);
    try {
      await setLanguagePreference(value);
    } catch {
      setNotice(t("Le choix de langue n’a pas pu être enregistré."));
    }
  };

  const deletePasskey = trpc.auth.deletePasskey.useMutation();
  const [removingId, setRemovingId] = useState<string | null>(null);

  const removePasskey = async (id: string) => {
    if (removingId) return;
    setRemovingId(id);
    setNotice(null);
    try {
      await deletePasskey.mutateAsync({ id });
      await passkeys.refetch();
      setNotice(t("Passkey supprimée."));
    } catch {
      setNotice(t("La Passkey n’a pas pu être supprimée. Réessayez plus tard."));
    } finally {
      setRemovingId(null);
    }
  };

  const addPasskey = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await registerPasskey();
      await passkeys.refetch();
      setNotice(t("Passkey ajoutée."));
    } catch {
      setNotice(t("La Passkey n’a pas pu être ajoutée. Réessayez plus tard."));
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async () => {
    if (validateNewPassword(password, confirmation)) {
      setNotice(t("Saisissez un mot de passe de 10 à 128 caractères et confirmez-le."));
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await changeSignedInPassword(password);
      setPassword("");
      setConfirmation("");
      setNotice(t("Mot de passe modifié."));
    } catch {
      setNotice(t("Le mot de passe n’a pas pu être modifié. Vérifiez votre connexion et réessayez."));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await logout();
      queryClient.clear();
      router.replace("/login" as never);
    } catch {
      setNotice(t("La déconnexion n’a pas pu être terminée. Réessayez."));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScreenHeader title="Paramètres du profil" subtitle="Apparence, langue et compte." />
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}

      <SettingsSection title="Apparence" summary="Choix du thème" icon="color-palette-outline" defaultExpanded>
        <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
          <Text style={ui.body}>Choisissez un thème. Votre choix est conservé.</Text>
          {themeChoices.map((choice) => {
            const selected = theme === choice.value;
            return (
              <Pressable
                key={choice.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setTheme(choice.value)}
                style={({ pressed }) => ({
                  minHeight: 56,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: selected ? KAM.violet : KAM.border,
                  backgroundColor: selected ? KAM.selection : KAM.surface,
                  paddingHorizontal: 14,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text style={ui.cardTitle}>{choice.label}</Text>
                {selected ? <Pill tone="success">{t("Actif")}</Pill> : null}
              </Pressable>
            );
          })}
        </GlassCard>
      </SettingsSection>

      <SettingsSection title="Langue" icon="language-outline" defaultExpanded>
        <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
          <View style={ui.spread}>
            <SmallLabel>{t("Langue actuelle")}</SmallLabel>
            <Text style={ui.cardTitle} translate={false}>{languageLabels[locale]}</Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {([
              { value: "auto", label: "Automatique" },
              { value: "fr", label: "Français" },
              { value: "en", label: "English" },
              { value: "ar", label: "العربية" },
              { value: "bn", label: "বাংলা" },
            ] as const).map((option) => {
              const selected = languagePreference === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => void chooseLanguage(option.value)}
                  style={({ pressed }) => ({
                    minHeight: 42,
                    justifyContent: "center",
                    borderRadius: 13,
                    borderWidth: 1,
                    borderColor: selected ? KAM.violet : KAM.border,
                    backgroundColor: selected ? KAM.selection : KAM.surface,
                    paddingHorizontal: 12,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Text translate={option.value !== "auto"}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </GlassCard>
      </SettingsSection>

      {serverAuthLoading ? <InlineNotice>{t("Vérification de votre compte…")}</InlineNotice> : null}
      {serverAuthenticated && serverUser ? <>
        <SettingsSection title="Informations du profil" icon="person-circle-outline">
          <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
            <SmallLabel>{t("Adresse courriel")}</SmallLabel>
            {serverUser.email ? <Text selectable translate={false} style={ui.body}>{serverUser.email}</Text> : <Text style={ui.body}>{t("Compte Passkey, sans email. Ajoutez un email dans Profil pour pouvoir récupérer votre compte.")}</Text>}
            <SmallLabel>{t("Identifiant du compte")}</SmallLabel>
            <Text selectable translate={false} style={ui.number}>{serverUser.id}</Text>
            <View style={ui.spread}>
              <SmallLabel>{t("Rôle")}</SmallLabel>
              <Pill tone={serverUser.role === "admin" ? "success" : "violet"}>{serverUser.role === "admin" ? t("Administrateur") : t("Membre")}</Pill>
            </View>
          </GlassCard>
        </SettingsSection>

        <SettingsSection title="Sécurité" summary="Passkey et mot de passe" icon="shield-checkmark-outline">
          <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
            <Text style={ui.cardTitle}>Passkey</Text>
            <Text style={ui.body}>{t("Passkeys enregistrées : {0}.", number(passkeys.data?.length ?? 0))}</Text>
            {(passkeys.data ?? []).map((item, index) => <View key={item.id} style={ui.spread}>
              <Text style={ui.body}>{t("Passkey {0} · {1}", number(index + 1), date(new Date(item.createdAt)))}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Supprimer la Passkey {0}", number(index + 1))}
                disabled={removingId !== null}
                onPress={() => void removePasskey(item.id)}
                style={{ paddingHorizontal: 10, paddingVertical: 8, opacity: removingId !== null ? 0.55 : 1 }}
              >
                <Text style={{ color: KAM.violet, fontSize: 13, fontWeight: "700" }}>{removingId === item.id ? "…" : t("Supprimer")}</Text>
              </Pressable>
            </View>)}
            {providers.data?.passkeys === false ? <InlineNotice>{t("Passkey indisponible pour le moment. Utilisez votre adresse courriel.")}</InlineNotice> : null}
            {providers.data?.passkeys === true && !isPasskeyAvailable(true) && !(Platform.OS === "web") ? <InlineNotice>{t("Passkey indisponible pour le moment. Utilisez votre adresse courriel.")}</InlineNotice> : null}
            {providers.data?.passkeys === true && Platform.OS === "web" && !isPasskeyAvailable(true) ? <InlineNotice>{t("Cet appareil ne prend pas en charge la Passkey.")}</InlineNotice> : null}
            {isPasskeyAvailable(providers.data?.passkeys === true) ? <PrimaryButton
              title={busy ? t("Enregistrement…") : t("Ajouter une Passkey")}
              icon="finger-print-outline"
              onPress={() => void addPasskey()}
              disabled={busy}
            /> : null}
          </GlassCard>

          {serverUser.email ? <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
            <Text style={ui.cardTitle}>{t("Changer le mot de passe")}</Text>
            <Field
              label={t("Nouveau mot de passe ({0} à {1} caractères)", number(PASSWORD_MIN_LENGTH), number(PASSWORD_MAX_LENGTH))}
              value={password}
              onChangeText={(value) => { setPassword(value); setNotice(null); }}
              placeholder={t("Créer un mot de passe")}
              secureTextEntry
              autoCapitalize="none"
              maxLength={PASSWORD_MAX_LENGTH}
            />
            <Field
              label={t("Confirmer le mot de passe")}
              value={confirmation}
              onChangeText={(value) => { setConfirmation(value); setNotice(null); }}
              placeholder={t("Saisir à nouveau le mot de passe")}
              secureTextEntry
              autoCapitalize="none"
              maxLength={PASSWORD_MAX_LENGTH}
            />
            <PrimaryButton
              title={busy ? t("Enregistrement…") : t("Enregistrer le mot de passe")}
              icon="lock-closed-outline"
              onPress={() => void savePassword()}
              disabled={busy || !password || !confirmation}
            />
          </GlassCard> : <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
            <Text style={ui.body}>{t("Votre compte utilise une Passkey, sans mot de passe. Après avoir ajouté un email dans Profil, vous pourrez aussi définir un mot de passe.")}</Text>
          </GlassCard>}
        </SettingsSection>

        <SettingsSection title="Déconnexion" icon="log-out-outline">
          <GlassCard style={{ backgroundColor: KAM.surfaceStrong }}>
            <Text style={ui.body}>{t("La déconnexion ne supprime pas votre compte ni vos données.")}</Text>
            <PrimaryButton title={busy ? t("Déconnexion…") : t("Se déconnecter")} icon="log-out-outline" secondary onPress={() => void signOut()} disabled={busy} />
          </GlassCard>
        </SettingsSection>
      </> : !serverAuthLoading ? <GlassCard>
        <Text style={ui.cardTitle}>{t("Connectez-vous pour gérer votre compte.")}</Text>
        <PrimaryButton title={t("Se connecter")} icon="mail-outline" onPress={() => router.push("/login" as never)} />
      </GlassCard> : null}

      <PrimaryButton title={t("Retour au profil")} icon="person-circle-outline" secondary onPress={() => router.back()} />
      <LegalLinks />
    </Screen>
  );
}
