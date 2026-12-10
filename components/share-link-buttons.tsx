import { useRef, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useLocalization } from "@/lib/localization/runtime";
import { trpc } from "@/lib/trpc";
import { copyShareLink, shareLinkNative } from "@/lib/share-link";
import { InlineNotice, PrimaryButton } from "@/components/kam-focus-ui";

type Props = {
  /** « project » : création de l’utilisateur ; « post » : publication du fil. */
  source: "project" | "post";
  id: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * « Partager » et « Copier le lien » : le lien est une adresse kamfocus.com permanente (/s/<id>),
 * créée seulement au moment où la personne choisit de partager.
 */
export function ShareLinkButtons({ source, id, disabled, style }: Props) {
  const { t } = useLocalization();
  const create = trpc.shares.create.useMutation();
  const [busy, setBusy] = useState<"share" | "copy" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const lock = useRef(false);

  const run = async (mode: "share" | "copy") => {
    if (lock.current) return;
    lock.current = true;
    setBusy(mode);
    setNotice(null);
    try {
      const { url } = await create.mutateAsync(source === "project" ? { source, id } : { source, id });
      if (mode === "copy") {
        setNotice((await copyShareLink(url))
          ? { tone: "success", text: t("Lien copié. Collez-le dans une conversation.") }
          : { tone: "warning", text: t("Le lien n’a pas pu être copié. Réessayez.") });
        return;
      }
      const outcome = await shareLinkNative(url);
      if (outcome === "copied") setNotice({ tone: "success", text: t("Lien copié. Collez-le dans une conversation.") });
      else if (outcome === "failed") setNotice({ tone: "warning", text: t("Le lien n’a pas pu être partagé. Réessayez.") });
    } catch {
      setNotice({ tone: "warning", text: t("Le lien n’a pas pu être partagé. Réessayez.") });
    } finally {
      lock.current = false;
      setBusy(null);
    }
  };

  return (
    <View style={[{ gap: 8 }, style]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <PrimaryButton
          title={busy === "share" ? "Préparation…" : "Partager"}
          icon="share-social-outline"
          secondary
          onPress={() => void run("share")}
          disabled={Boolean(busy) || disabled}
          style={{ flex: 1 }}
        />
        <PrimaryButton
          title={busy === "copy" ? "Préparation…" : "Copier le lien"}
          icon="link-outline"
          secondary
          onPress={() => void run("copy")}
          disabled={Boolean(busy) || disabled}
          style={{ flex: 1 }}
        />
      </View>
      {notice ? <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice> : null}
    </View>
  );
}
