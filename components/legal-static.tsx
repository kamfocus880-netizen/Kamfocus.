import { LEGAL_UPDATED_ON, type LegalDocument } from "@/shared/legal-content";
import { SITE_ORIGIN } from "@/shared/seo";
import Head from "expo-router/head";

export const LEGAL_PAGE_STYLE = `
.kf-legal{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans",Arial,sans-serif;color:#F8F6F1;background:#08090D;color-scheme:dark;margin:0;line-height:1.6}
.kf-legal main{max-width:820px;margin:0 auto;padding:28px 20px 40px}
.kf-legal .brand{font-size:20px;font-weight:800;margin:0 0 18px;color:#F3D37A;letter-spacing:.06em}
.kf-legal h1{font-size:28px;margin:0 0 6px}
.kf-legal h2{font-size:18px;margin:22px 0 6px}
.kf-legal p{margin:0 0 8px;font-size:15px}
.kf-legal .meta{color:#A7AEBC;font-size:14px}
.kf-legal nav{margin-top:28px;display:flex;flex-wrap:wrap;gap:16px}
.kf-legal a{color:#F3D37A;font-weight:700;text-decoration:underline}
`;

/** Plain HTML fallback rendered into the static export, so crawlers and browsers without JavaScript read the legal text. */
export function LegalStaticArticle({
  document,
  otherHref,
  otherTitle,
  canonicalPath,
}: {
  document: LegalDocument;
  otherHref: "/privacy" | "/terms";
  otherTitle: string;
  /** Page courante, pour la canonique ; par défaut déduite du lien « autre page ». */
  canonicalPath?: "/privacy" | "/terms" | "/data-deletion";
}) {
  return (
    <div className="kf-legal">
      <Head>
        <title>{`${document.title} — Kam Focus`}</title>
        <meta name="description" content={document.intro} />
        <link rel="canonical" href={`${SITE_ORIGIN}${canonicalPath ?? (otherHref === "/terms" ? "/privacy" : "/terms")}`} />
      </Head>
      <style dangerouslySetInnerHTML={{ __html: LEGAL_PAGE_STYLE }} />
      <main>
        <p className="brand">Kam Focus</p>
        <h1>{document.title}</h1>
        <p className="meta">{`${document.updatedLabel} : ${LEGAL_UPDATED_ON.fr}`}</p>
        <p>{document.intro}</p>
        {document.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </section>
        ))}
        <nav>
          <a href={otherHref}>{otherTitle}</a>
          <a href="/login">Accès</a>
        </nav>
      </main>
    </div>
  );
}
