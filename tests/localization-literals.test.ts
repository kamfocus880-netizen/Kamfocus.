import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { lookupUiTranslation } from "../lib/localization/core";
import { frenchLiterals } from "./helpers/localization-literals";

const root = new URL("..", import.meta.url).pathname;

function walk(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

// Whole folders whose French literals may reach the screen.
const CLIENT_DIRS = ["app", "components", "lib", "hooks", "constants"];
// Files that hold copy for something other than the UI language selector (kept in French on purpose).
const SKIPPED_FILES = new Set([
  "lib/localization/core.ts", // fallback sentences are already written in every language
  "lib/localization/runtime.tsx", // restart hint is written in every language
  "app/+html.tsx", // static HTML shell: noscript SEO links stay in French for crawlers
  "components/legal-static.tsx", // static legal HTML: one document per language lives in shared/legal-content.ts
  "components/admin-moov-payments.tsx", // operator-only screen (the owner works in French)
  "components/admin-airtel-payments.tsx",
  "components/admin-credit-bonus.tsx",
  "components/admin-monetization.tsx",
  "components/admin-crypto-payments.tsx",
  "app/admin.tsx",
  // components/admin-dashboard/* : tableau de bord réservé à l’Admin (en français), exclu plus bas.
  "app/dev/theme-lab.tsx",
]);
// Server and shared files: only the ones whose messages are returned to people.
const SERVER_USER_FILES = [
  "server/routers.ts",
  "server/_core/security.ts",
  "server/_core/trpc.ts",
  "server/services/community.ts",
  "server/services/share-links.ts",
  "server/services/share-page.ts",
  "server/services/profile.ts",
  "server/services/manual-auth.ts",
  "server/services/webauthn.ts",
  "server/services/account-deletion.ts",
  "shared/account-auth.ts",
  "shared/email-sign-in.ts",
  "shared/job-failure.ts",
  "shared/payments.ts",
  "shared/pricing.ts",
  "shared/video-segments.ts",
  "shared/crypto-payments.ts",
];
// Literals that are not shown as copy (logs, prompts sent to AI, operator notes, config hints, code samples).
const NOT_UI = [
  /^\[[A-Za-z ]+\]/, // log prefixes
  /KAM_FOCUS_|EXPO_PUBLIC_|DATABASE_URL|GEMINI_|HF_TOKEN/, // configuration hints for the operator
  /^Compte n°/, /Compte n°\{0\}/, // administrator-only notifications
  /^Demande complémentaire/, /^Amélioration légère/, /^Créer une seule scène/, // prompts stored as project text
  /^(Nouveau paiement lancé|Crédit accordé|Preuve de paiement à vérifier)/, // administrator-only notification titles
  /^(Réclamation Kam Focus)/, // pre-written message sent to the owner (French)
  /^L’Admin|Admin confirme|l’Admin/, // administrator-facing payment notes
  /^délai dépassé$/, // internal timeout cause (logged, never shown)
];

// Texts that are built from smaller parts and covered through those parts or by their own tests.
const EXTRA_ALLOWED = new Set<string>([
  "{0} — Kam Focus", // page title built from a translated name
  ". Vous pourrez vous connecter avec cette adresse et ce mot de passe.", // JSX fragment, covered by its full sentence
]);

function check(path: string, failures: string[]) {
  const rel = relative(root, path);
  for (const literal of frenchLiterals(readFileSync(path, "utf8"), path)) {
    if (NOT_UI.some((pattern) => pattern.test(literal.text)) || EXTRA_ALLOWED.has(literal.text)) continue;
    for (const locale of ["en", "ar", "bn"] as const) {
      if (lookupUiTranslation(literal.text, locale) === undefined) failures.push(`${rel}:${literal.line} (${locale}) ${literal.text.slice(0, 120)}`);
    }
  }
}

describe("tous les textes français pouvant s’afficher sont traduits", () => {
  it("écrans, composants, bibliothèques et hooks", () => {
    const files = CLIENT_DIRS.flatMap((dir) => walk(join(root, dir)))
      .filter((path) => !SKIPPED_FILES.has(relative(root, path)) && !relative(root, path).startsWith("components/admin-dashboard/"));
    expect(files.length).toBeGreaterThan(60);
    const failures: string[] = [];
    for (const path of files) check(path, failures);
    expect(failures).toEqual([]);
  });

  it("messages du serveur et du code partagé renvoyés aux personnes", () => {
    const failures: string[] = [];
    for (const rel of SERVER_USER_FILES) check(join(root, rel), failures);
    expect(failures).toEqual([]);
  });
});
