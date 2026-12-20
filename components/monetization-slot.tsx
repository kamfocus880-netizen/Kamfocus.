import { useEffect, useState } from "react";
import { Linking, Platform, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text } from "@/lib/localization/runtime";
import { GlassCard, KAM, SmallLabel, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";
import type { PublicMonetizationConfig } from "@/shared/monetization";

function usePublicMonetizationConfig(): PublicMonetizationConfig | null {
  const [config, setConfig] = useState<PublicMonetizationConfig | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/monetization-config", { credentials: "omit" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (alive && data) setConfig(data as PublicMonetizationConfig); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return config;
}

function openLink(url: string) {
  if (!url) return;
  if (Platform.OS === "web" && typeof window !== "undefined") {
    if (url.startsWith("/")) window.location.assign(url);
    else window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void Linking.openURL(url.startsWith("/") ? "https://kamfocus.com" + url : url).catch(() => undefined);
}

/**
 * Emplacement publicité / sponsor DANS l’application : affiché uniquement aux comptes gratuits
 * n’ayant jamais acheté de crédits et sans Pack Créateur actif (décision prise par le serveur).
 */
export function MonetizationSlot() {
  const { serverAuthenticated } = useAuth();
  const config = usePublicMonetizationConfig();
  const eligibility = trpc.monetization.adEligibility.useQuery(undefined, { enabled: serverAuthenticated, staleTime: 30_000, refetchInterval: serverAuthenticated ? 60_000 : false });
  const adsenseId = config?.adsenseClientId ?? null;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined" || !adsenseId || !eligibility.data?.showAds) return;
    const id = "kf-adsense-script";
    if (document.getElementById(id)) return;
    const script = document.createElement("script");
    script.id = id;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(adsenseId);
    document.head.appendChild(script);
  }, [adsenseId, eligibility.data?.showAds]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || !adsenseId || !eligibility.data?.showAds) return;
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      w.adsbygoogle = w.adsbygoogle ?? [];
      w.adsbygoogle.push({});
    } catch { /* AdSense indisponible */ }
  }, [adsenseId, eligibility.data?.showAds]);

  if (!serverAuthenticated || !eligibility.data?.showAds || !config) return null;
  const sponsor = config.sponsor;
  if (!sponsor && !adsenseId) return null;
  return <GlassCard>
    <SmallLabel>SPONSORISÉ</SmallLabel>
    {sponsor ? <View style={{ gap: 6 }}>
      {sponsor.title ? <Text translate={false} style={ui.cardTitle}>{sponsor.title}</Text> : null}
      {sponsor.text ? <Text translate={false} style={ui.body}>{sponsor.text}</Text> : null}
      {sponsor.url ? <Pressable accessibilityRole="link" onPress={() => openLink(sponsor.url)}>
        <Text translate={false} style={{ color: KAM.violet, fontWeight: "800" }}>{sponsor.cta} →</Text>
      </Pressable> : null}
    </View> : null}
    {adsenseId && Platform.OS === "web" ? (
      <ins className="adsbygoogle" style={{ display: "block" }} data-ad-client={adsenseId} data-ad-format="auto" data-full-width-responsive="true" />
    ) : null}
  </GlassCard>;
}
