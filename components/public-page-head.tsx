import Head from "expo-router/head";
import { SEO_PAGES, SITE_ORIGIN } from "@/shared/seo";

/** Titre, description et adresse canonique en français pour les pages publiques (connues de Google). */
export function PublicPageHead({ page }: { page: keyof typeof SEO_PAGES }) {
  const seo = SEO_PAGES[page];
  const url = `${SITE_ORIGIN}${seo.path === "/" ? "/" : seo.path}`;
  return (
    <Head>
      <title>{seo.title}</title>
      <meta name="description" content={seo.description} />
      <link rel="canonical" href={url} />
      <meta property="og:title" content={seo.title} />
      <meta property="og:description" content={seo.description} />
      <meta property="og:url" content={url} />
      <meta property="og:type" content="website" />
      <meta property="og:locale" content="fr_FR" />
    </Head>
  );
}
