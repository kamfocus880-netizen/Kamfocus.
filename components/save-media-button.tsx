import { useRef, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useLocalization } from "@/lib/localization/runtime";
import { saveMediaToDevice } from "@/lib/save-media";
import type { SaveMediaInput, SaveMediaResult } from "@/lib/save-media-types";
import { InlineNotice, PrimaryButton } from "@/components/kam-focus-ui";

type Props = {
  /** Fournit le fichier à enregistrer (lien signé et chemin de téléchargement) au moment du toucher. */
  getSource: () => Promise<SaveMediaInput>;
  title?: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
};

/**
 * Bouton « Télécharger » : enregistre le fichier sur l’appareil sans l’ouvrir ni l’aperçu
 * (téléchargements du navigateur, menu « Enregistrer » d’iPhone, galerie sur mobile).
 */
export function SaveMediaButton({ getSource, title = "Télécharger", style, disabled }: Props) {
  const { t } = useLocalization();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const [finish, setFinish] = useState<(() => Promise<SaveMediaResult>) | null>(null);
  const lock = useRef(false);

  const show = (result: SaveMediaResult) => {
    setFinish(null);
    switch (result.status) {
      case "downloaded":
        return setNotice({ tone: "success", text: t("Le téléchargement a commencé. Retrouvez le fichier dans les téléchargements de votre appareil.") });
      case "shared":
        return setNotice({ tone: "success", text: t("Dans le menu, touchez « Enregistrer la vidéo », « Enregistrer l’image » ou « Enregistrer dans Fichiers ».") });
      case "saved-gallery":
        return setNotice({ tone: "success", text: t("Enregistré dans votre galerie.") });
      case "saved-files":
        return setNotice({ tone: "success", text: t("Le fichier a été enregistré sur votre téléphone.") });
      case "cancelled":
        return setNotice({ tone: "warning", text: t("Le téléchargement a été annulé.") });
      case "permission-denied":
        return setNotice({ tone: "warning", text: t("Autorisez l’accès à la galerie dans les réglages pour enregistrer directement.") });
      case "ready":
        setFinish(() => result.finish);
        return setNotice({ tone: "success", text: t("Fichier prêt. Touchez « Enregistrer » pour le garder sur votre appareil.") });
    }
  };

  const run = async (action: () => Promise<SaveMediaResult>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      show(await action());
    } catch {
      setFinish(null);
      setNotice({ tone: "warning", text: t("La création ne peut pas être téléchargée pour le moment. Réessayez.") });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={[{ gap: 8 }, style]}>
      {finish ? (
        <PrimaryButton title="Enregistrer" icon="save-outline" onPress={() => void run(finish)} disabled={busy} />
      ) : (
        <PrimaryButton
          title={busy ? "Téléchargement…" : title}
          icon="download-outline"
          secondary
          onPress={() => void run(async () => saveMediaToDevice(await getSource()))}
          disabled={busy || disabled}
        />
      )}
      {notice ? <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice> : null}
    </View>
  );
}
