import { useState } from "react";
import { Platform, View } from "react-native";
import { KAM, PrimaryButton } from "@/components/kam-focus-ui";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { copyTextToClipboard } from "@/lib/browser-environment";
import { androidChromeIntentUrl, canonicalLoginUrl, type BrowserEnvironment } from "@/shared/in-app-browser";

/**
 * Bandeau affiché dans WhatsApp, Facebook, Instagram, TikTok… : Google y refuse la connexion et les
 * Passkeys y sont peu fiables. On guide la personne vers Safari (iPhone) ou Chrome (Android).
 */
export function InAppBrowserNotice({ environment }: { environment: BrowserEnvironment }) {
  const { t } = useLocalization();
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const browser = environment.ios ? "Safari" : environment.android ? "Chrome" : t("votre navigateur");
  const origin = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : null;
  const link = canonicalLoginUrl(origin);
  const intent = environment.android ? androidChromeIntentUrl(link) : null;

  const copy = async () => {
    setCopied((await copyTextToClipboard(link)) ? "done" : "failed");
  };

  return (
    <View
      accessibilityRole="alert"
      style={{ gap: 8, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: KAM.warning, backgroundColor: KAM.surface }}
    >
      <Text style={{ color: KAM.text, fontSize: 15, fontWeight: "800", lineHeight: 21 }}>
        {t("Ouvrez Kam Focus dans {0} pour créer votre compte facilement", browser)}
      </Text>
      <Text style={{ color: KAM.muted, fontSize: 13, lineHeight: 19 }}>
        {t("Ce navigateur intégré à l’application bloque la connexion avec Google et les Passkeys.")}
      </Text>
      <Text style={{ color: KAM.muted, fontSize: 13, lineHeight: 19 }}>
        {environment.android
          ? t("Touchez ⋮ ou ⋯ en haut, puis « Ouvrir dans le navigateur » ou « Ouvrir dans Chrome ».")
          : t("Touchez ⋯ ou l’icône de partage, puis « Ouvrir dans le navigateur » ou « Ouvrir dans Safari ».")}
      </Text>
      <PrimaryButton
        title={copied === "done" ? t("Lien copié") : t("Copier le lien")}
        icon={copied === "done" ? "checkmark-circle-outline" : "copy-outline"}
        onPress={() => void copy()}
      />
      {intent ? (
        <PrimaryButton
          title={t("Ouvrir dans Chrome")}
          icon="open-outline"
          secondary
          onPress={() => { if (typeof window !== "undefined") window.location.href = intent; }}
        />
      ) : null}
      <Text selectable style={{ color: KAM.cyan, fontSize: 13, fontWeight: "700", textAlign: "center" }} translate={false}>
        {link.replace(/^https:\/\//, "")}
      </Text>
      <Text style={{ color: KAM.muted, fontSize: 12, lineHeight: 17 }}>
        {copied === "failed"
          ? t("La copie n’a pas fonctionné : maintenez le doigt sur l’adresse ci-dessus pour la copier.")
          : t("Collez ensuite l’adresse dans {0}.", browser)}
      </Text>
    </View>
  );
}
