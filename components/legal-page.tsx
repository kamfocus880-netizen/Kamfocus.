import { FocusMark, KAM, PrimaryButton, Screen, ui } from "@/components/kam-focus-ui";
import { SITE_ORIGIN } from "@/shared/seo";
import { LEGAL_UPDATED_ON, type LegalDocument } from "@/shared/legal-content";
import { useThemeContext } from "@/lib/theme-provider";
import { Link, useRouter } from "expo-router";
import Head from "expo-router/head";
import { View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";

export function LegalPage({
  documents,
  otherHref,
  otherTitle,
  canonicalPath,
}: {
  documents: Record<"fr" | "en" | "ar" | "bn", LegalDocument>;
  otherHref: "/privacy" | "/terms";
  otherTitle: string;
  /** Page courante, pour la canonique ; par défaut déduite du lien « autre page ». */
  canonicalPath?: "/privacy" | "/terms" | "/data-deletion";
}) {
  useThemeContext();
  const router = useRouter();
  const { locale, t } = useLocalization();
  const document = documents[locale];

  return (
    <Screen>
      <Head>
        <title>{`${document.title} — Kam Focus`}</title>
        <meta name="description" content={document.intro} />
        <link rel="canonical" href={`${SITE_ORIGIN}${canonicalPath ?? (otherHref === "/terms" ? "/privacy" : "/terms")}`} />
      </Head>
      <View style={{ alignItems: "center", gap: 10, paddingTop: 12 }}>
        <FocusMark size={56} />
        <Text style={{ color: KAM.text, fontSize: 20, fontWeight: "800" }}>Kam Focus</Text>
      </View>
      <View style={{ gap: 6 }}>
        <Text translate={false} accessibilityRole="header" style={{ color: KAM.text, fontSize: 24, fontWeight: "800" }}>{document.title}</Text>
        <Text translate={false} style={ui.body}>{`${document.updatedLabel} : ${LEGAL_UPDATED_ON[locale]}`}</Text>
        <Text translate={false} style={[ui.body, { color: KAM.text }]}>{document.intro}</Text>
      </View>
      {document.sections.map((section) => (
        <View key={section.heading} style={{ gap: 6 }}>
          <Text translate={false} accessibilityRole="header" style={ui.cardTitle}>{section.heading}</Text>
          {section.paragraphs.map((paragraph) => (
            <Text key={paragraph} translate={false} selectable style={ui.body}>{paragraph}</Text>
          ))}
        </View>
      ))}
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 18, paddingTop: 6 }}>
        <Link href={otherHref} style={{ color: KAM.cyan, fontSize: 13, fontWeight: "700" }}>{t(otherTitle)}</Link>
        <Link href="/login" style={{ color: KAM.cyan, fontSize: 13, fontWeight: "700" }}>{t("Accès")}</Link>
      </View>
      <PrimaryButton title="Retour" secondary onPress={() => (router.canGoBack() ? router.back() : router.replace("/login" as never))} />
    </Screen>
  );
}
