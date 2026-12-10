import { SocialLinkCard, type SocialLinkCardProps } from "@/components/social-link-card";

export type SocialEmbedProps = SocialLinkCardProps & {
  embedUrl: string;
  autoplay: boolean;
};

/**
 * Application mobile : l’intégration en cadre n’existe pas (pas de navigateur intégré dans cette version).
 * La carte avec miniature, titre et plateforme s’affiche ; un toucher ouvre l’application de la plateforme.
 * (La version Web, social-embed.web.tsx, lit la vidéo dans le fil.)
 */
export function SocialEmbed(props: SocialEmbedProps) {
  const { embedUrl: _embedUrl, autoplay: _autoplay, ...card } = props;
  return <SocialLinkCard {...card} />;
}
