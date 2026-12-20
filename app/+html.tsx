import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";
import { BRAND_MARK_SVG, LOADER_CSS, LOADER_SCRIPT } from "@/constants/brand-loader";
import { SEO_PAGES } from "@/shared/seo";

/**
 * Données structurées Schema.org de la page d’accueil (Organization, WebSite, WebApplication).
 * Aucune note ni aucun avis : uniquement des informations réelles sur Kam Focus.
 */
export const HOME_STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://kamfocus.com/#organization",
      name: "Kam Focus",
      url: "https://kamfocus.com/",
      logo: { "@type": "ImageObject", url: "https://kamfocus.com/icon-512.png", width: 512, height: 512 },
    },
    {
      "@type": "WebSite",
      "@id": "https://kamfocus.com/#website",
      name: "Kam Focus",
      url: "https://kamfocus.com/",
      inLanguage: "fr",
      description: SEO_PAGES.home.description,
      publisher: { "@id": "https://kamfocus.com/#organization" },
    },
    {
      "@type": ["WebApplication", "SoftwareApplication"],
      "@id": "https://kamfocus.com/#app",
      name: "Kam Focus",
      url: "https://kamfocus.com/",
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Web, Android",
      inLanguage: "fr",
      description: SEO_PAGES.home.description,
      image: "https://kamfocus.com/icon-512.png",
      publisher: { "@id": "https://kamfocus.com/#organization" },
    },
  ],
} as const;

/** Fond obsidienne et sélection dorée avant même le rendu React (évite un flash clair au chargement). */
const LUXURY_BASE_CSS = "html,body{background-color:#08090D;color:#F8F6F1}::selection{background:rgba(212,175,55,.35);color:#F8F6F1}html{scrollbar-color:rgba(212,175,55,.45) #0F1118}input,textarea{caret-color:#D4AF37}";

const HOME_STRUCTURED_DATA_JSON = JSON.stringify(HOME_STRUCTURED_DATA).replace(/</g, "\\u003c");

/** Pages publiques de présentation, liées discrètement pour les robots et les navigateurs sans JavaScript. */
const SEO_LINKS_CSS = "#kf-seo-links{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:960px;margin:24px auto;padding:16px 20px;text-align:center;font-size:14px;color:#A7AEBC;background:#08090D}#kf-seo-links a{color:#F3D37A;font-weight:600;margin:0 8px}";

/**
 * Static HTML shell of the web export. The site is French by default (language detection then
 * switches `lang`/`dir` in lib/localization/runtime.tsx), so crawlers and screen readers get "fr".
 * Icons are vector (SVG) or PNG rendered from the vector master, so they stay sharp on HiDPI screens.
 * #kf-loader sits outside #root (React only hydrates #root) and removes itself once the page is ready.
 */
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="fr">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <meta name="theme-color" content="#08090D" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Kam Focus" />
        {/* Aperçu des liens (réseaux sociaux, messageries) : image = icône publique de Kam Focus. */}
        <meta property="og:site_name" content="Kam Focus" />
        <meta property="og:image" content="https://kamfocus.com/icon-512.png" />
        <meta property="og:image:width" content="512" />
        <meta property="og:image:height" content="512" />
        <meta property="og:image:alt" content="Logo Kam Focus" />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:title" content={SEO_PAGES.home.title} />
        <meta name="twitter:description" content={SEO_PAGES.home.description} />
        <meta name="twitter:image" content="https://kamfocus.com/icon-512.png" />
        <script
          id="kf-structured-data"
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: HOME_STRUCTURED_DATA_JSON }}
        />
        <style id="kf-loader-style" dangerouslySetInnerHTML={{ __html: LOADER_CSS }} />
        <script id="kf-loader-script" dangerouslySetInnerHTML={{ __html: LOADER_SCRIPT }} />
        <noscript>
          <style>{"#kf-loader{display:none}"}</style>
          <style>{SEO_LINKS_CSS}</style>
        </noscript>
        <ScrollViewStyleReset />
        <style id="kf-luxury-base" dangerouslySetInnerHTML={{ __html: LUXURY_BASE_CSS }} />
      </head>
      <body>
        <div id="kf-loader" role="progressbar" aria-label="Kam Focus">
          <div className="kf-shrink">
            <div className="kf-spin" dangerouslySetInnerHTML={{ __html: BRAND_MARK_SVG }} />
          </div>
        </div>
        {children}
        {/* Visible seulement sans JavaScript : l’interface de l’application n’est pas modifiée. */}
        <noscript>
          <nav id="kf-seo-links" aria-label="Découvrir Kam Focus">
            <a href="/generateur-video-ia">Générateur de vidéo IA</a>
            <a href="/generateur-photo-ia">Générateur de photo IA</a>
            <a href="/generateur-musique-ia">Générateur de musique IA</a>
            <a href="/faq">FAQ</a>
            <a href="/commander-pro">Commander une pub / un clip pro</a>
          </nav>
        </noscript>
      </body>
    </html>
  );
}
