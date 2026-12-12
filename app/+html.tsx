import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";
import { BRAND_MARK_SVG, LOADER_CSS, LOADER_SCRIPT } from "@/constants/brand-loader";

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
        <meta name="theme-color" content="#7654C8" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Kam Focus" />
        <style id="kf-loader-style" dangerouslySetInnerHTML={{ __html: LOADER_CSS }} />
        <script id="kf-loader-script" dangerouslySetInnerHTML={{ __html: LOADER_SCRIPT }} />
        <noscript><style>{"#kf-loader{display:none}"}</style></noscript>
        <ScrollViewStyleReset />
      </head>
      <body>
        <div id="kf-loader" role="progressbar" aria-label="Kam Focus">
          <div className="kf-shrink">
            <div className="kf-spin" dangerouslySetInnerHTML={{ __html: BRAND_MARK_SVG }} />
          </div>
        </div>
        {children}
      </body>
    </html>
  );
}
