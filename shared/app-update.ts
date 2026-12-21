/**
 * Mise à jour de l’application Android (APK) : métadonnées de la dernière version publiée
 * et comparaison avec la version installée. Partagé entre le serveur (GET /api/app-version,
 * admin.publishAppUpdate) et l’application (écran « Mise à jour disponible »).
 */

export type AppUpdateInfo = {
  latestVersion: string;
  latestVersionCode: number;
  apkUrl: string;
  releaseNotes: string;
  mandatory: boolean;
  publishedAt: string;
};

/** Clé de la ligne app_settings qui contient la dernière version Android (JSON). */
export const APP_RELEASE_SETTING_KEY = "android_app_release";
export const DEFAULT_APK_URL = "https://kamfocus.com/kamfocus.apk";
/** Version embarquée dans ce code : sert de repli tant qu’aucune version n’a été publiée par l’Admin. */
export const CURRENT_APP_VERSION = "1.0.27";
export const CURRENT_APP_VERSION_CODE = 10027;
export const DEFAULT_RELEASE_NOTES = "Onglet Musique dans la barre de navigation à la place de Projets. Nouveau bouton « Ma voix + mélodie » : enregistrez votre voix au micro ou importez-la, elle est mixée sur la mélodie de votre chanson de référence. La recharge de crédits se trouve désormais uniquement dans le Portefeuille.";
export const DEFAULT_PUBLISHED_AT = "2026-12-21T16:30:00.000Z";
/** « Plus tard » masque une mise à jour facultative pendant 6 heures. */
export const UPDATE_SNOOZE_MS = 6 * 60 * 60 * 1000;
/** Vérification au retour dans l’application : au plus une fois toutes les 5 minutes. */
export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
export const UPDATE_SNOOZE_STORAGE_KEY = "kam_focus_apk_update_snooze";

export const SEMVER_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const MAX_VERSION_CODE = 2_100_000_000;

export function defaultAppUpdateInfo(): AppUpdateInfo {
  return {
    latestVersion: CURRENT_APP_VERSION,
    latestVersionCode: CURRENT_APP_VERSION_CODE,
    apkUrl: DEFAULT_APK_URL,
    releaseNotes: DEFAULT_RELEASE_NOTES,
    mandatory: false,
    publishedAt: DEFAULT_PUBLISHED_AT,
  };
}

function semverParts(value: string): number[] {
  const core = String(value ?? "").trim().replace(/^v/i, "").split(/[-+]/)[0];
  return core.split(".").map((part) => {
    const number = Number.parseInt(part, 10);
    return Number.isFinite(number) && number >= 0 ? number : 0;
  });
}

/** Compare deux versions « 1.2.3 » : -1 si a < b, 0 si égales, 1 si a > b. Le préfixe « v » est ignoré. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const left = semverParts(a);
  const right = semverParts(b);
  const length = Math.max(left.length, right.length, 3);
  for (let index = 0; index < length; index += 1) {
    const x = left[index] ?? 0;
    const y = right[index] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function validCode(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/**
 * Vrai quand la version publiée est plus récente que celle installée. Le numéro de build Android
 * (versionCode) fait foi quand les deux sont connus ; sinon on compare les versions « 1.0.24 ».
 */
export function isAppUpdateAvailable(input: {
  currentVersion?: string | null;
  currentVersionCode?: number | null;
  latest: Pick<AppUpdateInfo, "latestVersion" | "latestVersionCode"> | null | undefined;
}): boolean {
  const latest = input.latest;
  if (!latest) return false;
  if (validCode(input.currentVersionCode) && validCode(latest.latestVersionCode)) {
    return latest.latestVersionCode > input.currentVersionCode;
  }
  if (!input.currentVersion || !latest.latestVersion) return false;
  return compareSemver(latest.latestVersion, input.currentVersion) > 0;
}

/** Adresse d’APK acceptée : https uniquement (ou chemin du site « /kamfocus.apk »). */
export function isSafeApkUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return /^\/[\w./-]*$/.test(value);
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Relit la valeur JSON stockée (ou reçue) et la complète ; une valeur invalide donne null. */
export function parseAppUpdateInfo(raw: unknown): AppUpdateInfo | null {
  const fallback = defaultAppUpdateInfo();
  let value: unknown = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const latestVersion = typeof data.latestVersion === "string" ? data.latestVersion.trim().replace(/^v/i, "") : "";
  const latestVersionCode = typeof data.latestVersionCode === "number" ? data.latestVersionCode : Number(data.latestVersionCode);
  if (!SEMVER_PATTERN.test(latestVersion) || !Number.isSafeInteger(latestVersionCode) || latestVersionCode <= 0 || latestVersionCode > MAX_VERSION_CODE) {
    return null;
  }
  const publishedAt = typeof data.publishedAt === "string" && !Number.isNaN(Date.parse(data.publishedAt)) ? new Date(data.publishedAt).toISOString() : fallback.publishedAt;
  return {
    latestVersion,
    latestVersionCode,
    apkUrl: isSafeApkUrl(data.apkUrl) ? data.apkUrl : fallback.apkUrl,
    releaseNotes: typeof data.releaseNotes === "string" ? data.releaseNotes.trim().slice(0, 1_000) : "",
    mandatory: data.mandatory === true,
    publishedAt,
  };
}

/** La version la plus récente entre la valeur publiée et celle embarquée dans le serveur. */
export function newestAppUpdateInfo(stored: AppUpdateInfo | null, builtIn: AppUpdateInfo = defaultAppUpdateInfo()): AppUpdateInfo {
  if (!stored) return builtIn;
  return stored.latestVersionCode >= builtIn.latestVersionCode ? stored : builtIn;
}

/** Une mise à jour facultative reportée (« Plus tard ») reste masquée 6 h ; une mise à jour obligatoire jamais. */
export function isUpdateSnoozed(input: { mandatory: boolean; snoozedVersionCode?: number | null; snoozedAt?: number | null; latestVersionCode: number; now: number }): boolean {
  if (input.mandatory) return false;
  if (!input.snoozedAt || input.snoozedVersionCode !== input.latestVersionCode) return false;
  return input.now - input.snoozedAt < UPDATE_SNOOZE_MS && input.now >= input.snoozedAt;
}

/** Texte de la notification envoyée à tous les appareils quand l’Admin publie une version. */
export function appUpdatePushText(info: Pick<AppUpdateInfo, "latestVersion" | "releaseNotes" | "mandatory">): { title: string; body: string } {
  const notes = info.releaseNotes.replace(/\s+/g, " ").trim();
  const summary = notes.length > 150 ? notes.slice(0, 149) + "…" : notes;
  const lead = info.mandatory ? "Mise à jour obligatoire. " : "";
  return {
    title: `Nouvelle mise à jour Kam Focus v${info.latestVersion} disponible`,
    body: (lead + (summary || "Ouvrez Kam Focus pour installer la nouvelle version.")).slice(0, 240),
  };
}
