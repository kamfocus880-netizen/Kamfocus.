import { createElement, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { KAM, ui } from "@/components/kam-focus-ui";
import { openExternal, PlatformBadge } from "@/components/social-link-card";
import { isAllowedEmbedUrl, linkPlatformLabel, type SocialPlatform } from "@/shared/social-links";
import type { SocialEmbedProps } from "@/components/social-embed";
import { SocialLinkCard } from "@/components/social-link-card";

export type { SocialEmbedProps };

/**
 * Lecteur intégré du fil (Web) : le cadre de la plateforme ne se charge que lorsqu’il est à l’écran
 * (lecture automatique, sans le son) et se décharge quand il sort de l’écran. Un toucher n’importe où
 * ouvre la publication sur la plateforme d’origine ; la miniature reste affichée tant que le lecteur charge.
 */
export function SocialEmbed({ url, platform, title, author, imageUrl, aspect = 16 / 9, embedUrl, autoplay }: SocialEmbedProps) {
  const { t } = useLocalization();
  const holder = useRef<unknown>(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const label = linkPlatformLabel(platform);

  useEffect(() => {
    const node = holder.current as Element | null;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      const next = entries.some((entry) => entry.isIntersecting);
      setVisible(next);
      if (!next) setLoaded(false);
    }, { threshold: 0.45 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  if (!label || !isAllowedEmbedUrl(embedUrl)) {
    return <SocialLinkCard url={url} platform={platform} title={title} author={author} imageUrl={imageUrl} aspect={aspect} />;
  }

  const vertical = aspect < 1;
  return (
    <View style={{ gap: 8 }}>
      <View
        ref={holder as never}
        style={{ width: "100%", maxWidth: vertical ? 300 : 680, alignSelf: "center", aspectRatio: aspect, borderRadius: 16, overflow: "hidden", backgroundColor: "#08050C", borderWidth: 1, borderColor: KAM.border }}
      >
        {visible ? createElement("iframe", {
          src: embedUrl,
          title: title ?? label,
          allow: "accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share",
          referrerPolicy: "strict-origin-when-cross-origin",
          scrolling: "no",
          onLoad: () => setLoaded(true),
          "data-autoplay": autoplay ? "muted" : "none",
          style: { position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0, pointerEvents: "none", background: platform === "snapchat" ? "#FFFFFF" : "#08050C" },
        }) : null}
        {imageUrl ? (
          <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: loaded ? 0 : 1 }}>
            <Image source={{ uri: imageUrl }} style={{ width: "100%", height: "100%" }} contentFit="cover" accessibilityIgnoresInvertColors />
          </View>
        ) : null}
        <View pointerEvents="none" style={{ position: "absolute", left: 10, top: 10 }}>
          <PlatformBadge platform={platform as SocialPlatform} />
        </View>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t("Ouvrir sur {0}", label)}
          onPress={() => openExternal(url)}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        >
          <View />
        </Pressable>
      </View>
      {title || author ? (
        <View style={{ gap: 2 }}>
          {title ? <Text translate={false} numberOfLines={2} style={{ color: KAM.text, fontSize: 14, fontWeight: "700" }}>{title}</Text> : null}
          {author ? <Text translate={false} numberOfLines={1} style={ui.body}>{author}</Text> : null}
        </View>
      ) : null}
      <Pressable accessibilityRole="link" onPress={() => openExternal(url)} style={{ borderRadius: 14, backgroundColor: KAM.selection, borderWidth: 1, borderColor: KAM.border, padding: 12, alignItems: "center" }}>
        <Text translate={false} style={{ color: KAM.cyan, fontWeight: "800" }}>{t("Ouvrir sur {0}", label)}</Text>
      </Pressable>
    </View>
  );
}
