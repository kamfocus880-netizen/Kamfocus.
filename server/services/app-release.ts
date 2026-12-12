import { appSettings } from "../../drizzle/schema";
import { getDb } from "../db";
import {
  APP_RELEASE_SETTING_KEY,
  DEFAULT_APK_URL,
  appUpdatePushText,
  defaultAppUpdateInfo,
  newestAppUpdateInfo,
  parseAppUpdateInfo,
  type AppUpdateInfo,
} from "../../shared/app-update";
import { sendPushToAllUsers, type BroadcastResult } from "./push-notifications";

/**
 * Dernière version Android publiée (ligne app_settings « android_app_release », JSON).
 * Sans base ou sans ligne, on répond avec la version embarquée dans ce serveur (1.0.24 / 10024).
 */
export async function readAppRelease(): Promise<AppUpdateInfo> {
  const builtIn = defaultAppUpdateInfo();
  try {
    const db = await getDb();
    if (!db) return builtIn;
    const { eq } = await import("drizzle-orm");
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, APP_RELEASE_SETTING_KEY)).limit(1);
    if (!row?.value) return builtIn;
    return newestAppUpdateInfo(parseAppUpdateInfo(row.value), builtIn);
  } catch (error) {
    console.warn("[app-release] lecture impossible : " + (error instanceof Error ? error.name : "erreur"));
    return builtIn;
  }
}

export class AppReleaseError extends Error {
  constructor(public readonly kind: "unavailable" | "invalid", message: string) {
    super(message);
    this.name = "AppReleaseError";
  }
}

export type PublishAppUpdateInput = {
  latestVersion: string;
  latestVersionCode: number;
  releaseNotes: string;
  mandatory: boolean;
  apkUrl?: string;
  notifyUsers?: boolean;
};

export type PublishAppUpdateResult = {
  release: AppUpdateInfo;
  notified: boolean;
  broadcast: BroadcastResult;
};

const EMPTY_BROADCAST: BroadcastResult = { totalSubscriptions: 0, sent: 0, failed: 0, pruned: 0 };

/** Enregistre la nouvelle version (app_settings) puis, par défaut, prévient tous les appareils (Web Push + Expo). */
export async function publishAppUpdate(input: PublishAppUpdateInput, now: Date = new Date()): Promise<PublishAppUpdateResult> {
  const candidate = parseAppUpdateInfo({
    latestVersion: input.latestVersion,
    latestVersionCode: input.latestVersionCode,
    releaseNotes: input.releaseNotes,
    mandatory: input.mandatory,
    apkUrl: input.apkUrl?.trim() || DEFAULT_APK_URL,
    publishedAt: now.toISOString(),
  });
  if (!candidate) throw new AppReleaseError("invalid", "invalid release");
  const release: AppUpdateInfo = { ...candidate, publishedAt: now.toISOString() };
  const db = await getDb();
  if (!db) throw new AppReleaseError("unavailable", "database unavailable");
  const value = JSON.stringify(release);
  await db.insert(appSettings).values({ key: APP_RELEASE_SETTING_KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
  if (input.notifyUsers === false) return { release, notified: false, broadcast: EMPTY_BROADCAST };
  const text = appUpdatePushText(release);
  const broadcast = await sendPushToAllUsers({
    title: text.title,
    body: text.body,
    url: "/kamfocus.apk",
    tag: "kf-app-update-" + release.latestVersionCode,
    data: { type: "app_update", latestVersion: release.latestVersion, latestVersionCode: release.latestVersionCode, apkUrl: release.apkUrl, mandatory: release.mandatory },
  });
  return { release, notified: true, broadcast };
}
