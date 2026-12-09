import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, View } from "react-native";
import { Field, InlineNotice, KAM, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { signUpWithPasskey } from "@/lib/passkey-auth";
import { isEmailAddress } from "@/shared/email-auth";

type Step = "intro" | "form";

function Point({ icon, children }: { icon: string; children: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
      <Text translate={false} style={{ color: KAM.violet, fontSize: 16, lineHeight: 21 }}>{icon}</Text>
      <Text style={[ui.body, { flex: 1 }]}>{children}</Text>
    </View>
  );
}

/**
 * Explique ce qu’est une Passkey AVANT de créer le compte, puis demande un nom (obligatoire)
 * et un email (facultatif, conseillé pour récupérer le compte). Voir PASSKEY_SIGNUP.md.
 */
export function PasskeySignupSheet({ visible, onClose, onCreated }: {
  visible: boolean; onClose: () => void; onCreated: () => void;
}) {
  const { t, error: localizeError } = useLocalization();
  useThemeContext();
  const [step, setStep] = useState<Step>("intro");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setStep("intro");
    setNotice(null);
    onClose();
  };

  const create = async () => {
    if (busy) return;
    if (!name.trim()) {
      setNotice(t("Saisissez votre nom."));
      return;
    }
    if (email.trim() && !isEmailAddress(email.trim())) {
      setNotice(t("Saisissez une adresse email valide, ou laissez le champ vide."));
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await signUpWithPasskey({ displayName: name, email: email.trim() || null });
      setStep("intro");
      setName("");
      setEmail("");
      onCreated();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setNotice(/annul|cancel|NotAllowed/i.test(message)
        ? t("La création de la Passkey a été annulée.")
        : localizeError(cause) || t("Le compte n’a pas pu être créé. Réessayez."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityLabel="Fermer" onPress={close} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "90%", backgroundColor: KAM.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: KAM.border, width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 12 }}>
            {step === "intro" ? <>
              <Text style={ui.cardTitle}>{t("Créer un compte avec une Passkey")}</Text>
              <Point icon="•">{t("Une Passkey remplace le mot de passe : vous vous connectez avec Face ID, votre empreinte ou le code de votre appareil.")}</Point>
              <Point icon="•">{t("Elle est enregistrée sur votre appareil ou dans votre gestionnaire de mots de passe (Google, iCloud…). Personne ne peut la deviner ni la voler par email.")}</Point>
              <Point icon="•">{t("Sans email, votre compte ne pourra pas être récupéré si vous perdez cet appareil.")}</Point>
              <Point icon="•">{t("Vous pourrez ajouter un email plus tard dans Profil.")}</Point>
              <PrimaryButton title={t("Continuer")} icon="arrow-forward-outline" onPress={() => { setNotice(null); setStep("form"); }} />
              <PrimaryButton title={t("Annuler")} secondary onPress={close} />
            </> : <>
              <Text style={ui.cardTitle}>{t("Votre compte Passkey")}</Text>
              <Field label={t("Nom affiché")} value={name} onChangeText={(value) => { setName(value); setNotice(null); }} placeholder={t("Votre nom")} autoCapitalize="words" maxLength={60} editable={!busy} />
              <Field label={t("Email (facultatif, conseillé)")} value={email} onChangeText={(value) => { setEmail(value); setNotice(null); }} placeholder="vous@exemple.com" keyboardType="email-address" autoCapitalize="none" maxLength={254} editable={!busy} />
              <InlineNotice tone="muted">{t("L’email sert à récupérer votre compte. Vous le confirmerez plus tard dans Profil.")}</InlineNotice>
              {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
              <PrimaryButton title={busy ? t("Création du compte…") : t("Créer mon compte")} icon="finger-print-outline" onPress={() => void create()} disabled={busy || !name.trim()} />
              <PrimaryButton title={t("Retour")} secondary onPress={() => setStep("intro")} disabled={busy} />
            </>}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
