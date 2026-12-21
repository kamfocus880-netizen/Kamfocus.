import { useThemeContext } from "@/lib/theme-provider";
import {
  FocusMark, InlineNotice, KAM, PrimaryButton, Screen, ScreenHeader, Field, ui,
} from "@/components/kam-focus-ui";
import {
  getEmailResendSeconds,
  requestAccountEmailCode,
  saveConfirmedPassword,
  finishWithoutPassword,
  signInWithEmailPassword,
  verifyAccountEmailCode,
  restorePasswordSetup,
  cancelPasswordSetup,
} from "@/lib/supabase-auth";
import { useAuth } from "@/hooks/use-auth";
import { isEmailAddress } from "@/shared/email-auth";
import {
  EMAIL_OTP_LENGTH,
  EMAIL_OTP_MIN_LENGTH,
  EMAIL_OTP_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  accountAuthErrorMessage,
  validateNewPassword,
} from "@/shared/account-auth";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import type { ReactNode } from "react";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { LegalLinks } from "@/components/legal-links";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
import { googleSignInErrorMessage, signInWithGoogle } from "@/lib/google-auth";
import { GoogleIdentityButton } from "@/components/google-identity-button";
import { loadGoogleIdentityClientId, signInWithGoogleCredential } from "@/lib/google-identity";
import { FacebookSignInButton } from "@/components/facebook-sign-in-button";
import { facebookSignInErrorMessage, isFacebookProviderEnabled, signInWithFacebook } from "@/lib/facebook-auth";
import { acceptServerSession } from "@/lib/server-auth";
import { normalizePhoneNumber } from "@/shared/simple-signup";
import { trpc } from "@/lib/trpc";
import { InAppBrowserNotice } from "@/components/in-app-browser-notice";
import { useBrowserEnvironment } from "@/lib/browser-environment";

type AuthMode = "signin" | "signup" | "recovery";
type FlowStep = "form" | "code" | "password";
type NoticeTone = "muted" | "warning" | "success";
type PasswordSetup = { email: string; purpose: "signup" | "recovery" };

function TextAction({
  children,
  onPress,
  disabled = false,
}: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: disabled ? 0.45 : pressed ? 0.7 : 1, paddingVertical: 7 })}
    >
      <Text style={{ color: KAM.cyan, fontSize: 13, fontWeight: "700", textAlign: "center" }}>{children}</Text>
    </Pressable>
  );
}

export type AuthPanelMode = "signin" | "signup";

export type AuthPanelProps = {
  /** Onglet affiché au départ (« signup » via ?mode=signup par exemple). */
  initialMode?: AuthPanelMode;
  /**
   * Variante intégrée (fenêtre modale ou onglet Profil) : pas de redirection vers l’accueil après connexion,
   * le composant parent décide quoi afficher. onSuccess est appelé dès que la session est ouverte.
   */
  embedded?: boolean;
  onSuccess?: () => void;
};

export function AuthPanel({ initialMode = "signin", embedded = false, onSuccess }: AuthPanelProps) {
  useThemeContext();
  const router = useRouter();
  const { t, number, locale } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const providers = trpc.auth.providers.useQuery();
  const [mode, setMode] = useState<AuthMode>(initialMode === "signup" ? "signup" : "signin");
  const [step, setStep] = useState<FlowStep>("form");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<NoticeTone>("muted");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [setupRestored, setSetupRestored] = useState(false);
  const [setupRestoreFailed, setSetupRestoreFailed] = useState(false);
  const [setupRestoreAttempt, setSetupRestoreAttempt] = useState(0);
  const operationInFlight = useRef(false);
  const browser = useBrowserEnvironment();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  // Les Passkeys sont désactivées pour tous les comptes (téléphone et email).
  const passkeysUsable = false;
  const simpleSignupMutation = trpc.auth.simpleSignup.useMutation();
  // Le bouton Facebook n’apparaît que si le fournisseur Facebook est activé dans Supabase.
  const [facebookEnabled, setFacebookEnabled] = useState(false);
  // Bouton Google d’origine kamfocus.com (web) : actif seulement si le serveur fournit l’ID client ; sinon redirection classique.
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [googleIdentityFailed, setGoogleIdentityFailed] = useState(false);

  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  useEffect(() => {
    if (serverAuthLoading || !serverAuthenticated) return;
    if (embedded) onSuccessRef.current?.();
    else router.replace("/(tabs)" as never);
  }, [router, serverAuthenticated, serverAuthLoading, embedded]);

  useEffect(() => {
    let active = true;
    void restorePasswordSetup()
      .then((pending: PasswordSetup | null) => {
        if (!active) return;
        setSetupRestoreFailed(false);
        if (!pending) return;
        setMode(pending.purpose);
        setEmail(pending.email);
        setStep("password");
        setNotice("Votre code a déjà été vérifié. Choisissez un mot de passe pour terminer la configuration.");
        setNoticeTone("muted");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSetupRestoreFailed(true);
        setNotice(accountAuthErrorMessage(error));
        setNoticeTone("warning");
      })
      .finally(() => {
        if (active) setSetupRestored(true);
      });
    return () => { active = false; };
  }, [setupRestoreAttempt]);

  useEffect(() => {
    let active = true;
    const update = async () => {
      const seconds = await getEmailResendSeconds();
      if (active) setRemaining(seconds);
    };
    void update();
    const timer = setInterval(() => void update(), 1000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const resetEphemeralInputs = () => {
    setCode("");
    setPassword("");
    setConfirmation("");
    setNotice(null);
    setNoticeTone("muted");
    setSetupRestoreFailed(false);
  };

  const cancelSetupAndReturn = async (destination: "signin" | "form") => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    try {
      await cancelPasswordSetup();
      resetEphemeralInputs();
      setStep("form");
      if (destination === "form") setEmail("");
      else setMode("signin");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  const chooseMode = async (nextMode: AuthMode) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    try {
      // This only discards an unfinished password setup; it never deletes an account or its data.
      await cancelPasswordSetup();
      resetEphemeralInputs();
      setMode(nextMode);
      setStep("form");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  const requestCode = async (resend = false) => {
    if (operationInFlight.current || remaining > 0) return;
    const address = email.trim();
    setNotice(null);
    if (!isEmailAddress(address)) {
      setNoticeTone("warning");
      setNotice("Saisissez une adresse courriel valide.");
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    try {
      await requestAccountEmailCode(address, mode === "signup" ? "signup" : "recovery");
      setEmail(address);
      setStep("code");
      setNotice("Code envoyé. Vérifiez votre boîte de réception et vos courriers indésirables.");
      setNoticeTone("muted");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      setRemaining(await getEmailResendSeconds());
      operationInFlight.current = false;
      setBusy(false);
    }
    if (resend) setCode("");
  };

  const verifyCode = async () => {
    if (operationInFlight.current) return;
    const address = email.trim();
    if (!isEmailAddress(address)) {
      setNoticeTone("warning");
      setNotice("Saisissez une adresse courriel valide.");
      return;
    }
    if (code.length < EMAIL_OTP_MIN_LENGTH) {
      setNoticeTone("warning");
      setNotice(t("Saisissez les {0} chiffres du code reçu.", number(EMAIL_OTP_LENGTH)));
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await verifyAccountEmailCode(address, code, mode === "signup" ? "signup" : "recovery");
      setPassword("");
      setConfirmation("");
      setStep("password");
      setNotice("Adresse confirmée. Choisissez un mot de passe, ou continuez sans.");
      setNoticeTone("success");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  const submitPassword = async () => {
    if (operationInFlight.current) return;
    const validationError = validateNewPassword(password, confirmation);
    if (validationError) {
      setNoticeTone("warning");
      const minimumLengthMessage = `Choisissez un mot de passe d’au moins ${PASSWORD_MIN_LENGTH} caractères.`;
      const maximumLengthMessage = `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`;
      setNotice(validationError === minimumLengthMessage
        ? t("Choisissez un mot de passe d’au moins {0} caractères.", number(PASSWORD_MIN_LENGTH))
        : validationError === maximumLengthMessage
          ? t("Le mot de passe ne doit pas dépasser {0} caractères.", number(PASSWORD_MAX_LENGTH))
          : validationError);
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await saveConfirmedPassword(password);
      // The shared auth hook observes the server-authenticated session and performs navigation.
      setNotice("Votre compte est ouvert. Redirection en cours…");
      setNoticeTone("success");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  const skipPassword = async () => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await finishWithoutPassword();
      // The shared auth hook observes the server-authenticated session and performs navigation.
      setNotice("Votre compte est ouvert. Redirection en cours…");
      setNoticeTone("success");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  // Le code complet est vérifié tout seul : une étape de moins (le clavier iPhone propose le code reçu).
  useEffect(() => {
    if (step === "code" && code.length === EMAIL_OTP_LENGTH && !operationInFlight.current) void verifyCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, step]);

  const signIn = async () => {
    if (operationInFlight.current) return;
    const address = email.trim();
    if (!isEmailAddress(address)) {
      setNoticeTone("warning");
      setNotice("Saisissez une adresse courriel valide.");
      return;
    }
    if (!password) {
      setNoticeTone("warning");
      setNotice("Saisissez votre mot de passe.");
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await signInWithEmailPassword(address, password);
      setNotice("Connexion réussie. Redirection en cours…");
      setNoticeTone("success");
    } catch (error) {
      setNotice(accountAuthErrorMessage(error));
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  const continueWithGoogle = async () => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const user = await signInWithGoogle();
      if (user) {
        // The shared auth hook observes the server-authenticated session and performs navigation.
        setNotice("Connexion avec Google réussie. Redirection en cours…");
        setNoticeTone("success");
      } else if (Platform.OS === "web") {
        setNotice("Redirection vers Google…");
        setNoticeTone("muted");
        // The browser leaves for Google: keep the button locked until the page unloads.
        return;
      }
    } catch (error) {
      setNotice(googleSignInErrorMessage(error));
      setNoticeTone("warning");
    }
    operationInFlight.current = false;
    setBusy(false);
  };

  useEffect(() => {
    let active = true;
    void loadGoogleIdentityClientId().then((id) => { if (active) setGoogleClientId(id); });
    return () => { active = false; };
  }, []);

  const continueWithGoogleCredential = async (credential: string, rawNonce: string) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await signInWithGoogleCredential(credential, rawNonce);
      // The shared auth hook observes the server-authenticated session and performs navigation.
      setNotice("Connexion avec Google réussie. Redirection en cours…");
      setNoticeTone("success");
    } catch (error) {
      setNotice(googleSignInErrorMessage(error));
      setNoticeTone("warning");
    }
    operationInFlight.current = false;
    setBusy(false);
  };

  useEffect(() => {
    let active = true;
    void isFacebookProviderEnabled().then((enabled) => { if (active) setFacebookEnabled(enabled); });
    return () => { active = false; };
  }, []);

  const continueWithFacebook = async () => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const user = await signInWithFacebook();
      if (user) {
        setNotice("Connexion avec Facebook réussie. Redirection en cours…");
        setNoticeTone("success");
      } else if (Platform.OS === "web") {
        setNotice("Redirection vers Facebook…");
        setNoticeTone("muted");
        // The browser leaves for Facebook: keep the button locked until the page unloads.
        return;
      }
    } catch (error) {
      setNotice(facebookSignInErrorMessage(error));
      setNoticeTone("warning");
    }
    operationInFlight.current = false;
    setBusy(false);
  };

  const googleBlock = (
    <>
      {browser.inApp ? (
        <InlineNotice tone="warning">
          La connexion avec Google n’est pas possible dans ce navigateur intégré. Ouvrez Kam Focus dans Safari ou Chrome, ou utilisez votre adresse courriel ci-dessous.
        </InlineNotice>
      ) : googleClientId && Platform.OS === "web" && !googleIdentityFailed ? (
        <GoogleIdentityButton
          clientId={googleClientId}
          signup={mode === "signup"}
          locale={locale}
          disabled={busy}
          onCredential={(credential, rawNonce) => void continueWithGoogleCredential(credential, rawNonce)}
          onError={() => setGoogleIdentityFailed(true)}
        />
      ) : (
        <GoogleSignInButton
          title={mode === "signup" ? "S’inscrire avec Google" : "Continuer avec Google"}
          onPress={() => void continueWithGoogle()}
          disabled={busy}
        />
      )}
      {facebookEnabled ? (
        <FacebookSignInButton
          title={mode === "signup" ? "S’inscrire avec Facebook" : "Continuer avec Facebook"}
          onPress={() => void continueWithFacebook()}
          disabled={busy}
        />
      ) : null}
      <Text style={{ color: KAM.muted, fontSize: 12, textAlign: "center" }}>ou avec votre adresse courriel</Text>
    </>
  );

  const submitSimpleSignup = async () => {
    if (operationInFlight.current) return;
    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setNotice(t("Saisissez votre nom complet (au moins 2 caractères)."));
      setNoticeTone("warning");
      return;
    }
    if (!normalizePhoneNumber(phone)) {
      setNotice(t("Saisissez un numéro de téléphone valide (6 à 15 chiffres)."));
      setNoticeTone("warning");
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await simpleSignupMutation.mutateAsync({ fullName: trimmedName, phone: phone.trim() });
      await acceptServerSession(result);
      setNotice(t("Compte créé ! Redirection en cours…"));
      setNoticeTone("success");
    } catch (caught) {
      const msg = caught instanceof Error && caught.message.trim()
        ? t(caught.message)
        : t("L’inscription n’a pas pu aboutir. Réessayez plus tard.");
      setNotice(msg);
      setNoticeTone("warning");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  };

  if (serverAuthLoading || !setupRestored) {
    return (
      <PanelFrame embedded={embedded}>
        <View className="items-center gap-3 py-12">
          <ActivityIndicator color={KAM.violet} />
          <Text style={ui.body}>Vérification de votre connexion…</Text>
        </View>
      </PanelFrame>
    );
  }

  const screenTitle = step === "password"
    ? "Mot de passe (facultatif)"
    : step === "code"
      ? "Vérifier votre adresse"
      : mode === "signin"
        ? "Se connecter"
        : mode === "signup"
          ? "Créer votre compte"
          : "Mot de passe oublié";
  const screenSubtitle = step === "password"
    ? "Après confirmation, votre session sera conservée sur cet appareil."
    : step === "code"
      ? t("Saisissez le code à {0} chiffres envoyé à {1}.", number(EMAIL_OTP_LENGTH), email)
      : mode === "signin"
        ? "Créez facilement vos photos, vidéos et musiques grâce à l’IA, et retrouvez toutes vos créations en un seul endroit."
        : mode === "signup"
          ? "Inscription rapide avec votre nom complet et votre numéro, sans email ni confirmation de numéro."
          : "Un code courriel vous permettra de définir un nouveau mot de passe pour votre compte existant.";

  return (
    <PanelFrame embedded={embedded}>
      <View style={{ alignItems: "center", gap: 12, paddingTop: embedded ? 4 : 18, paddingBottom: 4 }}>
        <FocusMark size={embedded ? 52 : 70} />
        <Text style={{ color: KAM.text, fontSize: 22, fontWeight: "800" }}>Kam Focus</Text>
      </View>
      <ScreenHeader eyebrow="ACCÈS SÉCURISÉ" title={screenTitle} subtitle={screenSubtitle} />

      {browser.inApp && step === "form" ? <InAppBrowserNotice environment={browser} /> : null}

      {step === "form" && (mode === "signin" || mode === "signup") && (
        <>
          {googleBlock}
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surfaceStrong }}
          >
            {(["signin", "signup"] as const).map((item) => {
              const active = mode === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active, disabled: busy }}
                  disabled={busy}
                  onPress={() => { if (!active) void chooseMode(item); }}
                  style={{ flex: 1, minHeight: 42, borderRadius: 11, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, backgroundColor: active ? KAM.violet : "transparent", opacity: busy ? 0.6 : 1 }}
                >
                  <Text style={{ color: active ? KAM.onPrimary : KAM.muted, fontSize: 14, fontWeight: "800", textAlign: "center" }}>
                    {item === "signin" ? "Connexion" : "Créer un compte"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {mode === "signin" ? (
            <>
              <Field
                label="Adresse courriel" value={email}
                onChangeText={(value) => { setEmail(value); setNotice(null); }}
                placeholder="vous@exemple.com" keyboardType="email-address" autoCapitalize="none" maxLength={254}
                autoComplete="email" textContentType="emailAddress" inputMode="email" autoCorrect={false}
              />
              <Field
                label="Mot de passe" value={password}
                onChangeText={(value) => { setPassword(value); setNotice(null); }}
                placeholder="Votre mot de passe" autoCapitalize="none" maxLength={PASSWORD_MAX_LENGTH} secureTextEntry
                autoComplete="current-password" textContentType="password"
              />
              {notice && <InlineNotice tone={noticeTone}>{notice}</InlineNotice>}
              {setupRestoreFailed && <TextAction onPress={() => {
                setNotice(null);
                setSetupRestored(false);
                setSetupRestoreAttempt((attempt) => attempt + 1);
              }} disabled={busy}>Réessayer la vérification</TextAction>}
              <PrimaryButton title={busy ? "Connexion en cours…" : "Se connecter"} onPress={() => void signIn()} disabled={busy || !email.trim() || !password} />
              <TextAction onPress={() => void chooseMode("recovery")} disabled={busy}>Mot de passe oublié ?</TextAction>
              <InlineNotice tone="muted">Votre compte et vos projets restent liés; aucune session invitée ou locale n’est créée.</InlineNotice>
            </>
          ) : (
            <>
              <Field
                label="Nom complet"
                value={fullName}
                onChangeText={(value) => { setFullName(value); setNotice(null); }}
                placeholder="Ex. Abdoulaye Habib"
                autoCapitalize="words"
                maxLength={80}
                autoComplete="name"
                textContentType="name"
              />
              <Field
                label="Numéro de téléphone"
                value={phone}
                onChangeText={(value) => { setPhone(value); setNotice(null); }}
                placeholder="Ex. +235 66 00 00 00"
                keyboardType="phone-pad"
                autoCapitalize="none"
                maxLength={32}
                autoComplete="tel"
                textContentType="telephoneNumber"
              />
              {notice && <InlineNotice tone={noticeTone}>{notice}</InlineNotice>}
              <PrimaryButton
                title={busy ? "Création du compte…" : "Créer mon compte"}
                icon="person-add-outline"
                onPress={() => void submitSimpleSignup()}
                disabled={busy || !fullName.trim() || !phone.trim()}
              />
              <InlineNotice tone="muted">Sans email ni confirmation de numéro. Aucune récupération de compte n’est possible tant que vous n’avez pas confirmé un email.</InlineNotice>
              <Text style={{ color: KAM.muted, fontSize: 12, textAlign: "center" }}>ou continuer autrement</Text>
              <Field
                label="Adresse courriel" value={email}
                onChangeText={(value) => { setEmail(value); setNotice(null); }}
                placeholder="vous@exemple.com" keyboardType="email-address" autoCapitalize="none" maxLength={254}
                autoComplete="email" textContentType="emailAddress" inputMode="email" autoCorrect={false}
              />
              <PrimaryButton
                title={busy ? "Envoi en cours…" : remaining > 0 ? t("Réessayez dans {0} s", number(remaining)) : "Recevoir mon code"}
                onPress={() => void requestCode()}
                disabled={busy || remaining > 0 || !email.trim()}
                secondary
              />
              <InlineNotice tone="muted">Un téléphone est facultatif; il n’est pas nécessaire pour créer le compte.</InlineNotice>
              <InlineNotice tone="muted">Pour protéger les comptes, la réponse ne confirme pas si une adresse est déjà inscrite.</InlineNotice>
            </>
          )}
        </>
      )}

      {step === "form" && mode === "recovery" && (
        <>
          <Field
            label="Adresse courriel" value={email}
            onChangeText={(value) => { setEmail(value); setNotice(null); }}
            placeholder="vous@exemple.com" keyboardType="email-address" autoCapitalize="none" maxLength={254}
            autoComplete="email" textContentType="emailAddress" inputMode="email" autoCorrect={false}
          />
          {notice && <InlineNotice tone={noticeTone}>{notice}</InlineNotice>}
          <PrimaryButton
            title={busy ? "Envoi en cours…" : remaining > 0 ? t("Réessayez dans {0} s", number(remaining)) : "Recevoir un code de réinitialisation"}
            onPress={() => void requestCode()}
            disabled={busy || remaining > 0 || !email.trim()}
          />
          <TextAction onPress={() => void chooseMode("signin")} disabled={busy}>Retour à la connexion</TextAction>
          <InlineNotice tone="muted">Pour protéger les comptes, la réponse ne confirme pas si une adresse est déjà inscrite.</InlineNotice>
        </>
      )}

      {step === "code" && (
        <>
          <Field
            label="Code de vérification" value={code}
            onChangeText={(value) => {
              setCode(value.replace(/\s/g, "").replace(/\D/g, "").slice(0, EMAIL_OTP_MAX_LENGTH));
              setNotice(null);
            }}
            placeholder="12345678" keyboardType="number-pad" autoCapitalize="none" maxLength={32}
            autoComplete="one-time-code" textContentType="oneTimeCode" inputMode="numeric" autoCorrect={false} large
            onSubmitEditing={() => void verifyCode()}
          />
          {notice && <InlineNotice tone={noticeTone}>{notice}</InlineNotice>}
          <PrimaryButton
            title={busy ? "Vérification…" : "Vérifier mon code"}
            onPress={() => void verifyCode()}
            disabled={busy || code.length < EMAIL_OTP_MIN_LENGTH}
          />
          <PrimaryButton
            title={busy ? "Envoi en cours…" : remaining > 0 ? t("Renvoyer dans {0} s", number(remaining)) : "Renvoyer le code"}
            onPress={() => void requestCode(true)}
            disabled={busy || remaining > 0}
            secondary
          />
          <TextAction onPress={() => void cancelSetupAndReturn("form")} disabled={busy}>Changer l’adresse courriel</TextAction>
          <TextAction onPress={() => void cancelSetupAndReturn("signin")} disabled={busy}>Retour à la connexion</TextAction>
        </>
      )}

      {step === "password" && (
        <>
          <InlineNotice tone="muted">Compte : {email}. Vous pourrez vous connecter avec cette adresse et ce mot de passe.</InlineNotice>
          <Field
            label={t("Nouveau mot de passe ({0} à {1} caractères)", number(PASSWORD_MIN_LENGTH), number(PASSWORD_MAX_LENGTH))} value={password}
            onChangeText={(value) => { setPassword(value); setNotice(null); }}
            placeholder="Créer un mot de passe" autoCapitalize="none" maxLength={PASSWORD_MAX_LENGTH} secureTextEntry
            autoComplete="new-password" textContentType="newPassword"
          />
          <Field
            label="Confirmer le mot de passe" value={confirmation}
            onChangeText={(value) => { setConfirmation(value); setNotice(null); }}
            placeholder="Saisir à nouveau le mot de passe" autoCapitalize="none" maxLength={PASSWORD_MAX_LENGTH} secureTextEntry
            autoComplete="new-password" textContentType="newPassword"
          />
          {notice && <InlineNotice tone={noticeTone}>{notice}</InlineNotice>}
          <PrimaryButton
            title={busy ? "Ouverture du compte…" : "Valider et ouvrir mon compte"}
            onPress={() => void submitPassword()}
            disabled={busy || !password || !confirmation}
          />
          <PrimaryButton
            title={busy ? "Ouverture du compte…" : mode === "signup" ? "Continuer sans mot de passe" : "Me connecter sans changer le mot de passe"}
            onPress={() => void skipPassword()}
            disabled={busy}
            secondary
          />
          <InlineNotice tone="muted">Vous pourrez définir un mot de passe plus tard dans Paramètres.</InlineNotice>
          <TextAction onPress={() => void cancelSetupAndReturn("form")} disabled={busy}>Changer l’adresse courriel</TextAction>
          <TextAction onPress={() => void cancelSetupAndReturn("signin")} disabled={busy}>Retour à la connexion</TextAction>
        </>
      )}

      <LegalLinks />
    </PanelFrame>
  );
}

/** Page complète (/login) : défilement de l’écran. Variante intégrée : simple colonne (la fenêtre ou l’onglet défile). */
function PanelFrame({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  if (!embedded) return <Screen>{children}</Screen>;
  return <View style={{ gap: 14 }}>{children}</View>;
}
