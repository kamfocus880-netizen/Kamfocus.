import { useThemeContext } from "@/lib/theme-provider";
import {
  FocusMark,
  InlineNotice,
  KAM,
  PrimaryButton,
  Screen,
  ScreenHeader,
  ui,
} from "@/components/kam-focus-ui";
import {
  completeEmailCallback,
  completeExistingEmailSession,
  removeCallbackSecretsFromBrowserUrl,
} from "@/lib/supabase-auth";
import {
  NATIVE_EMAIL_REDIRECT_URL,
  callbackErrorIsOAuthFailure,
  isValidEmailCallbackCode,
  parseEmailCallbackUrl,
  type EmailCallbackPayload,
} from "@/shared/email-auth";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, View } from "react-native";
import { LocalizedText as Text } from "@/lib/localization/runtime";

type CallbackState = "processing" | "error";

const PROVIDER_FAILURE_NOTICE = "La connexion n’a pas abouti ou a été annulée. Revenez à l’accès et réessayez.";

export default function EmailCallbackScreen() {
  useThemeContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string | string[]; error?: string | string[]; error_code?: string | string[] }>();
  const [state, setState] = useState<CallbackState>("processing");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("Vérification de votre lien…");
  const attempted = useRef<string | null>(null);
  const webPayload = useRef<EmailCallbackPayload | null>(
    Platform.OS === "web" && typeof window !== "undefined" ? parseEmailCallbackUrl(window.location.href) : null,
  );

  const nativeErrorCode = Array.isArray(params.error_code) ? params.error_code[0] : params.error_code;
  // A refused or cancelled provider sign-in (Google) is not an expired email link.
  const providerFailure = useRef(
    Platform.OS === "web" && typeof window !== "undefined"
      ? callbackErrorIsOAuthFailure(window.location.href)
      : Boolean(params.error) && nativeErrorCode !== "otp_expired",
  );

  const finish = useCallback(async (payload: EmailCallbackPayload | null) => {
    if (!payload || payload.kind === "error") {
      if (providerFailure.current) {
        setState("error");
        setNotice(PROVIDER_FAILURE_NOTICE);
        return;
      }
    }
    if (!payload) {
      setState("error");
      setNotice("Ce lien ne peut pas être ouvert. Revenez à l’accès et demandez-en un nouveau.");
      return;
    }
    if (payload.kind === "error") {
      setState("error");
      setNotice("Ce lien a expiré ou a déjà été utilisé. Revenez à l’accès, attendez la fin du délai et ouvrez seulement le courriel le plus récent.");
      return;
    }
    if (attempted.current === payload.code) return;
    attempted.current = payload.code;
    setState("processing");
    setNotice("Vérification de votre lien…");
    try {
      await completeEmailCallback(payload.code);
      router.replace("/(tabs)" as never);
    } catch (error) {
      attempted.current = null;
      setState("error");
      setNotice(error instanceof Error && error.message === "email_callback_invalid"
        ? "Ce lien n’est plus valable ou a été demandé dans un autre navigateur. Demandez un nouveau lien ici et ouvrez le courriel le plus récent dans ce même navigateur ou dans l’application qui l’a demandé."
        : "La connexion n’a pas pu être terminée. Réessayez sans renvoyer de courriel; votre compte et vos données sont conservés.");
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    const scheduleFinish = (payload: EmailCallbackPayload | null) => {
      void Promise.resolve().then(() => {
        if (active) return finish(payload);
        return undefined;
      });
    };
    const handleUrl = (url: string) => {
      const payload = parseEmailCallbackUrl(url);
      if (active && payload) void finish(payload);
    };

    if (Platform.OS === "web") {
      const payload = webPayload.current;
      removeCallbackSecretsFromBrowserUrl();
      void Promise.resolve().then(() => {
        if (active) return finish(payload);
        return undefined;
      });
    } else {
      const code = Array.isArray(params.code) ? params.code[0] : params.code;
      const error = Array.isArray(params.error) ? params.error[0] : params.error;
      if (error) scheduleFinish({ kind: "error" });
      else if (isValidEmailCallbackCode(code)) {
        const nativeUrl = `${NATIVE_EMAIL_REDIRECT_URL}?code=${encodeURIComponent(code)}`;
        scheduleFinish(parseEmailCallbackUrl(nativeUrl));
      }
      void Linking.getInitialURL().then((url) => {
        if (url) handleUrl(url);
        else if (!code && !error && active) void finish(null);
      }).catch(() => {
        if (!code && !error && active) void finish(null);
      });
      const subscription = Linking.addEventListener("url", ({ url }) => handleUrl(url));
      return () => {
        active = false;
        subscription.remove();
      };
    }

    return () => {
      active = false;
    };
  }, [finish, params.code, params.error]);

  const retryExistingSession = async () => {
    setBusy(true);
    try {
      if (attempted.current === null && webPayload.current?.kind === "code") {
        await finish(webPayload.current);
        return;
      }
      await completeExistingEmailSession();
      router.replace("/(tabs)" as never);
    } catch {
      setNotice("Le lien ne peut plus être utilisé. Revenez à l’accès et demandez-en un nouveau.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ alignItems: "center", gap: 12, paddingTop: 18, paddingBottom: 4 }}>
        <FocusMark size={70} />
        <Text style={{ color: KAM.text, fontSize: 22, fontWeight: "800" }}>Kam Focus</Text>
      </View>
      <ScreenHeader
        eyebrow="OUVERTURE DE VOTRE COMPTE"
        title={state === "processing" ? "Un instant…" : "Reprenons l’accès"}
        subtitle={state === "processing" ? "Nous vérifions le lien avant d’ouvrir votre espace." : "Vos projets et crédits restent sur votre compte, même si un lien ne fonctionne plus."}
      />
      {state === "processing" ? (
        <View className="items-center gap-3 py-8">
          <ActivityIndicator color={KAM.violet} />
          <Text style={ui.body}>{notice}</Text>
        </View>
      ) : (
        <>
          <InlineNotice tone="warning">{notice}</InlineNotice>
          <PrimaryButton
            title={busy ? "Vérification…" : "Réessayer"}
            onPress={() => void retryExistingSession()}
            disabled={busy}
          />
          <PrimaryButton
            title="Revenir à l’accès"
            onPress={() => router.replace("/login" as never)}
            secondary
          />
        </>
      )}
    </Screen>
  );
}
