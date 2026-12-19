import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { InlineNotice, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { ToggleRow } from "@/components/profile-parts";
import { registerForPushNotifications } from "@/lib/push-notifications";
import { disableWebPush, enableWebPush, getWebPushState, type WebPushState } from "@/lib/web-push";
import { getTRPCProxyClient } from "@/lib/trpc";

/** Profil > Notifications : notifications hors de l’application (navigateur ou APK) + bouton de test. */
export function OffAppPushControls({ userId }: { userId: number }) {
  const { t, locale } = useLocalization();
  const [state, setState] = useState<WebPushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const isWeb = Platform.OS === "web";

  useEffect(() => {
    if (!isWeb) return;
    let alive = true;
    void getWebPushState().then((value) => { if (alive) setState(value); }).catch(() => { if (alive) setState("unsupported"); });
    return () => { alive = false; };
  }, [isWeb]);

  const explain = (value: WebPushState): string | null => {
    if (value === "needs-install") return t("Sur iPhone, ajoutez Kam Focus à l’écran d’accueil (Partager > Sur l’écran d’accueil), puis ouvrez-le depuis l’icône pour activer les notifications.");
    if (value === "unsupported") return t("Ce navigateur ne permet pas les notifications hors de l’application. Essayez Chrome ou Safari.");
    if (value === "denied") return t("Les notifications sont bloquées pour kamfocus.com. Autorisez-les dans les réglages du navigateur.");
    if (value === "server-off") return t("Les notifications hors de l’application ne sont pas encore disponibles.");
    return null;
  };

  const toggle = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const value = next ? await enableWebPush(locale) : await disableWebPush();
      setState(value);
      setMessage(value === "on" ? t("Notifications activées : vous serez prévenu même quand Kam Focus est fermé.") : explain(value));
    } catch {
      setMessage(t("Les notifications n’ont pas pu être activées sur ce navigateur."));
    } finally {
      setBusy(false);
    }
  };

  const enableNative = async () => {
    const result = await registerForPushNotifications(userId);
    setMessage(result === "registered" ? t("Notifications activées sur cet appareil.")
      : result === "denied" ? t("Autorisez les notifications dans les réglages de l’appareil.")
        : t("Les notifications ne sont pas disponibles sur cet appareil."));
  };

  const test = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await getTRPCProxyClient().notifications.sendTestPush.mutate();
      setMessage(result.throttled ? t("Patientez quelques secondes avant un nouveau test.")
        : result.web + result.expo > 0 ? t("Notification de test envoyée. Elle doit apparaître dans quelques secondes.")
          : t("Aucun appareil n’est encore activé pour les notifications."));
    } catch {
      setMessage(t("La notification de test n’a pas pu être envoyée."));
    } finally {
      setBusy(false);
    }
  };

  const hint = isWeb && state && state !== "on" && state !== "off" ? explain(state) : null;
  return (
    <View style={{ gap: 10 }}>
      <Text style={ui.cardTitle}>{t("Notifications hors de l’application")}</Text>
      <Text style={ui.body}>{t("Recevez une alerte quand votre création est prête, même si Kam Focus ou le navigateur est fermé.")}</Text>
      <Text style={ui.body}>{t("Une fois activées, les notifications restent actives jusqu’à ce que vous les désactiviez ici.")}</Text>
      {isWeb ? (
        <ToggleRow
          label={t("Activer sur ce navigateur")}
          value={state === "on"}
          disabled={busy || state === null || (state !== "on" && state !== "off")}
          onChange={(value) => void toggle(value)}
        />
      ) : (
        <PrimaryButton title={t("Activer sur cet appareil")} icon="phone-portrait-outline" secondary onPress={() => void enableNative()} />
      )}
      {hint ? <InlineNotice>{hint}</InlineNotice> : null}
      <PrimaryButton title={t("Tester une notification")} icon="paper-plane-outline" secondary disabled={busy} onPress={() => void test()} />
      {message ? <InlineNotice>{message}</InlineNotice> : null}
    </View>
  );
}
