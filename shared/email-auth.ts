export const EMAIL_CALLBACK_PATH = "/auth/callback";
export const NATIVE_EMAIL_SCHEME = "kamfocus";
export const NATIVE_EMAIL_REDIRECT_URL = `${NATIVE_EMAIL_SCHEME}://auth/callback`;

function configuredWebOrigin(): string | null {
  const raw = (process.env.EXPO_PUBLIC_APP_URL || process.env.KAM_FOCUS_PUBLIC_ORIGIN || "").trim().replace(/\/$/, "");
  if (!raw) {
    if (typeof window !== "undefined" && window.location?.origin) {
      const origin = window.location.origin;
      if (origin.startsWith("https://") || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return origin;
    }
    return null;
  }
  try {
    const url = new URL(raw);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.username || url.password) return null;
    if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) return url.origin;
  } catch {
    return null;
  }
  return null;
}

export function webEmailRedirectUrl(): string {
  const origin = configuredWebOrigin();
  if (!origin) {
    throw new Error("EXPO_PUBLIC_APP_URL manquant : le lien de retour courriel ne peut pas être construit.");
  }
  return `${origin}${EMAIL_CALLBACK_PATH}`;
}

export type EmailAuthPlatform = "web" | "native";
export type EmailCallbackPayload =
  | { kind: "code"; code: string }
  | { kind: "error" };

export interface AsyncKeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface SyncKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function emailRedirectUrl(platform: EmailAuthPlatform): string {
  return platform === "web" ? webEmailRedirectUrl() : NATIVE_EMAIL_REDIRECT_URL;
}

export function isEmailAddress(value: string): boolean {
  const email = value.trim();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidEmailCallbackCode(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && /^[A-Za-z0-9._~-]+$/.test(value);
}

function isTrustedCallbackUrl(url: URL): boolean {
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:" || url.protocol === "http:") {
    if (url.protocol === "http:") {
      const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (!loopback) return false;
    }
    const origin = configuredWebOrigin();
    return Boolean(origin) && url.origin === origin && url.pathname === EMAIL_CALLBACK_PATH;
  }
  return url.protocol === `${NATIVE_EMAIL_SCHEME}:` && url.hostname === "auth" && url.pathname === "/callback";
}

export function parseEmailCallbackUrl(rawUrl: string): EmailCallbackPayload | null {
  try {
    const url = new URL(rawUrl);
    if (!isTrustedCallbackUrl(url)) return null;
    if (url.searchParams.has("error") || url.searchParams.has("error_description")) return { kind: "error" };
    const codes = url.searchParams.getAll("code");
    if (codes.length !== 1 || !isValidEmailCallbackCode(codes[0])) return { kind: "error" };
    return { kind: "code", code: codes[0] };
  } catch {
    return null;
  }
}

/**
 * True when the callback URL carries a provider failure that is not an expired email link,
 * for example a cancelled or refused Google sign-in. Reads query and hash; never returns details.
 */
export function callbackErrorIsOAuthFailure(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const hash = url.hash;
    url.hash = "";
    if (!isTrustedCallbackUrl(url)) return false;
    const params = new URLSearchParams(url.search);
    if (hash.length > 1) {
      for (const [key, value] of new URLSearchParams(hash.slice(1))) if (!params.has(key)) params.set(key, value);
    }
    if (!params.has("error") && !params.has("error_description")) return false;
    return params.get("error_code") !== "otp_expired";
  } catch {
    return false;
  }
}

/** Returns a fixed local route only for the approved callback, never a user-supplied redirect. */
export function cleanEmailCallbackUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (!isTrustedCallbackUrl(url)) return null;
    return EMAIL_CALLBACK_PATH;
  } catch {
    return null;
  }
}

export function createWebAuthStorage(
  localStorage: SyncKeyValueStorage,
  sessionStorage: SyncKeyValueStorage,
) {
  return {
    async getItem(key: string): Promise<string | null> {
      const current = localStorage.getItem(key);
      if (current !== null) return current;
      const legacy = sessionStorage.getItem(key);
      if (legacy !== null) {
        localStorage.setItem(key, legacy);
        sessionStorage.removeItem(key);
      }
      return legacy;
    },
    async setItem(key: string, value: string): Promise<void> {
      localStorage.setItem(key, value);
      sessionStorage.removeItem(key);
    },
    async removeItem(key: string): Promise<void> {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    },
  };
}

const MAX_CHUNKS = 128;
const DEFAULT_CHUNK_BYTES = 1500;
const MANIFEST_SUFFIX = ".kamfocus-manifest";

function utf8Length(character: string): number {
  const point = character.codePointAt(0) ?? 0;
  if (point <= 0x7f) return 1;
  if (point <= 0x7ff) return 2;
  if (point <= 0xffff) return 3;
  return 4;
}

function splitUtf8(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let chunk = "";
  let bytes = 0;
  for (const character of value) {
    const length = utf8Length(character);
    if (chunk && bytes + length > maxBytes) {
      chunks.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += character;
    bytes += length;
  }
  if (chunk || chunks.length === 0) chunks.push(chunk);
  return chunks;
}

function chunkKey(key: string, index: number): string {
  return `${key}.kamfocus-${index}`;
}

function parseManifest(value: string | null): number | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { version?: unknown; chunks?: unknown };
    if (parsed.version !== 1 || !Number.isInteger(parsed.chunks)) return null;
    const count = parsed.chunks as number;
    return count >= 0 && count <= MAX_CHUNKS ? count : null;
  } catch {
    return null;
  }
}

/** SecureStore values stay below its small per-item limit; the manifest is committed last. */
export function createChunkedSecureStorage(storage: AsyncKeyValueStorage, chunkBytes = DEFAULT_CHUNK_BYTES) {
  if (!Number.isInteger(chunkBytes) || chunkBytes < 4 || chunkBytes > DEFAULT_CHUNK_BYTES) {
    throw new Error("Invalid secure storage chunk size.");
  }

  return {
    async getItem(key: string): Promise<string | null> {
      const count = parseManifest(await storage.getItem(`${key}${MANIFEST_SUFFIX}`));
      if (count === null) return null;
      const chunks: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const chunk = await storage.getItem(chunkKey(key, index));
        if (chunk === null) return null;
        chunks.push(chunk);
      }
      return chunks.join("");
    },

    async setItem(key: string, value: string): Promise<void> {
      const manifestKey = `${key}${MANIFEST_SUFFIX}`;
      const oldCount = parseManifest(await storage.getItem(manifestKey));
      const chunks = splitUtf8(value, chunkBytes);
      if (chunks.length > MAX_CHUNKS) throw new Error("Secure storage value is too large.");
      for (let index = 0; index < chunks.length; index += 1) {
        await storage.setItem(chunkKey(key, index), chunks[index]);
      }
      await storage.setItem(manifestKey, JSON.stringify({ version: 1, chunks: chunks.length }));
      if (oldCount !== null) {
        for (let index = chunks.length; index < oldCount; index += 1) {
          await storage.removeItem(chunkKey(key, index));
        }
      }
    },

    async removeItem(key: string): Promise<void> {
      const manifestKey = `${key}${MANIFEST_SUFFIX}`;
      const oldCount = parseManifest(await storage.getItem(manifestKey));
      await storage.removeItem(manifestKey);
      const count = oldCount ?? MAX_CHUNKS;
      for (let index = 0; index < count; index += 1) {
        await storage.removeItem(chunkKey(key, index));
      }
      // Also remove any legacy unchunked item under the same key.
      await storage.removeItem(key);
    },
  };
}
