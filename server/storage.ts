import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ENV } from "./_core/env";
import { storageConfigError } from "./_core/features";
import { mediaLinkFor } from "./services/media-link";

export const MEDIA_BUCKET = "media";
export const MEDIA_PROXY_PREFIX = "/media";
const SIGNED_URL_SECONDS = 60 * 60;

/** Raised when media storage is missing, refuses a request, or cannot take a file. */
export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageUnavailableError";
  }
}

function safeStorageMessage(message: string): string {
  return message.replace(/[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[secret]").slice(0, 180);
}

let cached: { fingerprint: string; client: SupabaseClient } | null = null;

function storageClient(): SupabaseClient {
  const reason = storageConfigError();
  if (reason) throw new StorageUnavailableError(reason);
  const url = ENV.supabaseUrl.trim().replace(/\/$/, "");
  const key = ENV.supabaseServiceRoleKey.trim();
  const fingerprint = `${url}\0${key}`;
  if (!cached || cached.fingerprint !== fingerprint) {
    cached = {
      fingerprint,
      client: createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
    };
  }
  return cached.client;
}

export function normalizeStorageKey(relKey: string): string {
  const key = relKey.replace(/^\/+/, "");
  if (!key || key.includes("..") || key.includes("\\") || key.includes("\0")) {
    throw new StorageUnavailableError("Le chemin du fichier n’est pas valide.");
  }
  return key;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new StorageUnavailableError("L’opération de stockage a été annulée.");
}

function appendHashSuffix(relKey: string): string {
  const hash = randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export function mediaProxyPath(key: string): string {
  return `${MEDIA_PROXY_PREFIX}/${normalizeStorageKey(key)}`;
}

export async function storageCreateUploadUrl(relKey: string, signal?: AbortSignal): Promise<{ key: string; url: string }> {
  throwIfAborted(signal);
  const key = appendHashSuffix(normalizeStorageKey(relKey));
  const { data, error } = await storageClient().storage.from(MEDIA_BUCKET).createSignedUploadUrl(key);
  if (error || !data?.signedUrl) {
    throw new StorageUnavailableError(
      `L’envoi du fichier n’est pas disponible${error ? ` (${safeStorageMessage(error.message)})` : ""}. Vérifiez le bucket « ${MEDIA_BUCKET} » dans Supabase Storage.`,
    );
  }
  return { key, url: data.signedUrl };
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
  signal?: AbortSignal,
): Promise<{ key: string; url: string }> {
  throwIfAborted(signal);
  const key = appendHashSuffix(normalizeStorageKey(relKey));
  const bytes = typeof data === "string" ? Buffer.from(data) : Buffer.from(data);
  const { error } = await storageClient().storage.from(MEDIA_BUCKET).upload(key, bytes, {
    contentType,
    upsert: false,
  });
  if (error) {
    throw new StorageUnavailableError(`Le fichier n’a pas pu être enregistré (${safeStorageMessage(error.message)}).`);
  }
  return { key, url: mediaProxyPath(key) };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeStorageKey(relKey);
  return { key, url: mediaProxyPath(key) };
}

export async function storageGetSignedUrl(relKey: string, signal?: AbortSignal): Promise<string> {
  throwIfAborted(signal);
  const key = normalizeStorageKey(relKey);
  const { data, error } = await storageClient().storage.from(MEDIA_BUCKET).createSignedUrl(key, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) {
    throw new StorageUnavailableError(
      `Le média n’est pas disponible pour le moment${error ? ` (${safeStorageMessage(error.message)})` : ""}.`,
    );
  }
  return data.signedUrl;
}

/**
 * Adresse à donner à l’écran (lecture, aperçu, reçus) : lien kamfocus.com/m/<jeton> qui redirige vers un lien signé tout neuf.
 * Sans domaine officiel configuré (tests, développement), retombe sur le lien signé Supabase.
 */
export async function storageGetClientUrl(relKey: string, signal?: AbortSignal): Promise<string> {
  const key = normalizeStorageKey(relKey);
  const link = mediaLinkFor(key);
  if (link) {
    throwIfAborted(signal);
    const reason = storageConfigError();
    if (reason) throw new StorageUnavailableError(reason);
    return link;
  }
  return storageGetSignedUrl(key, signal);
}

/** Service-role Supabase client for admin operations (account deletion). Never expose it to clients. */
export function supabaseAdminClient(): SupabaseClient {
  return storageClient();
}

/** Deletes objects from the media bucket. Missing objects are not an error. Returns how many keys were submitted. */
export async function storageRemove(keys: string[]): Promise<number> {
  const unique = [...new Set(keys.filter(Boolean).map((key) => normalizeStorageKey(key)))];
  for (let index = 0; index < unique.length; index += 100) {
    const { error } = await storageClient().storage.from(MEDIA_BUCKET).remove(unique.slice(index, index + 100));
    if (error) throw new StorageUnavailableError(`Suppression impossible (${safeStorageMessage(error.message)}).`);
  }
  return unique.length;
}

/** Lists every object under a folder prefix (recursively, bounded). */
export async function storageListRecursive(prefix: string, maxFiles = 2_000): Promise<string[]> {
  const root = normalizeStorageKey(prefix).replace(/\/+$/, "");
  const files: string[] = [];
  const queue: string[] = [root];
  let visited = 0;
  while (queue.length && files.length < maxFiles && visited < 500) {
    const folder = queue.shift()!;
    visited += 1;
    const { data, error } = await storageClient().storage.from(MEDIA_BUCKET).list(folder, { limit: 1_000 });
    if (error) throw new StorageUnavailableError(`Liste impossible (${safeStorageMessage(error.message)}).`);
    for (const entry of data ?? []) {
      const path = `${folder}/${entry.name}`;
      // Folders have no id/metadata in Supabase Storage listings.
      if (entry.id === null || entry.id === undefined) queue.push(path);
      else files.push(path);
    }
  }
  return files;
}
