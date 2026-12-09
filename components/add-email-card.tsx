import { useEffect, useState } from "react";
import { Field, GlassCard, InlineNotice, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { requestAccountEmailCode, verifyAndLinkEmail } from "@/lib/supabase-auth";
import { isEmailAddress } from "@/shared/email-auth";
import { AccountAuthError, EMAIL_OTP_MAX_LENGTH, EMAIL_OTP_MIN_LENGTH, accountAuthErrorMessage } from "@/shared/account-auth";
import { EmailSignInError } from "@/shared/email-sign-in";

/**
 * Compte créé par Passkey sans email confirmé : invite à ajouter un email (code reçu par email),
 * pour pouvoir récupérer le compte si l’appareil est perdu. Voir PASSKEY_SIGNUP.md.
 */
export function AddEmailCard({ pendingEmail, onLinked }: { pendingEmail: string | null; onLinked: () => void }) {
  const { t, error: localizeError } = useLocalization();
  const [email, setEmail] = useState(pendingEmail ?? "");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { if (pendingEmail && !email) setEmail(pendingEmail); }, [pendingEmail]); // eslint-disable-line react-hooks/exhaustive-deps

  const describe = (cause: unknown) => cause instanceof AccountAuthError || cause instanceof EmailSignInError || (cause instanceof Error && cause.message === "email_invalid")
    ? accountAuthErrorMessage(cause)
    : localizeError(cause);

  const sendCode = async () => {
    const address = email.trim();
    if (!isEmailAddress(address)) { setNotice(t("Saisissez une adresse courriel valide.")); return; }
    setBusy(true);
    setNotice(null);
    try {
      await requestAccountEmailCode(address, "signup");
      setCodeSent(true);
      setNotice(t("Code envoyé. Vérifiez votre boîte de réception et les courriers indésirables."));
    } catch (cause) {
      setNotice(describe(cause));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await verifyAndLinkEmail(email, code);
      setCode("");
      setCodeSent(false);
      onLinked();
    } catch (cause) {
      setNotice(describe(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard>
      <Text style={ui.cardTitle}>{t("Ajouter un email")}</Text>
      <InlineNotice tone="warning">{t("Ajoutez un email pour pouvoir récupérer votre compte si vous perdez votre appareil.")}</InlineNotice>
      <Field label={t("Adresse courriel")} value={email} onChangeText={(value) => { setEmail(value); setNotice(null); setCodeSent(false); }} placeholder="vous@exemple.com" keyboardType="email-address" autoCapitalize="none" maxLength={254} editable={!busy} />
      {codeSent ? <>
        <Field label={t("Code de vérification")} value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, EMAIL_OTP_MAX_LENGTH))} placeholder="12345678" keyboardType="number-pad" maxLength={EMAIL_OTP_MAX_LENGTH} editable={!busy} />
        <PrimaryButton title={busy ? t("Vérification…") : t("Confirmer l’email")} icon="shield-checkmark-outline" onPress={() => void confirm()} disabled={busy || code.length < EMAIL_OTP_MIN_LENGTH} />
      </> : null}
      <PrimaryButton title={busy && !codeSent ? t("Envoi en cours…") : codeSent ? t("Renvoyer le code") : t("Recevoir un code")} icon="mail-outline" secondary={codeSent} onPress={() => void sendCode()} disabled={busy || !email.trim()} />
      {notice ? <InlineNotice tone="muted">{notice}</InlineNotice> : null}
    </GlassCard>
  );
}
