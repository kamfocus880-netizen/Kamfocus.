import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../server/storage", () => ({
  StorageUnavailableError: class StorageUnavailableError extends Error {},
  storageGetSignedUrl: vi.fn(async (key: string) => `https://storage.example/${key}`),
}));
vi.mock("../server/_core/env", () => ({ ENV: { sessionJwtSecret: "test-secret-for-download-tokens", cookieSecret: "" } }));

import { createDownloadToken, contentDisposition, downloadPathFor, safeDownloadName, verifyDownloadToken } from "../server/services/download-token";
import { registerStorageProxy } from "../server/_core/storageProxy";

const claims = { key: "kam-focus/creations/1/abc.mp4", fileName: "kam-focus-video-1.mp4", contentType: "video/mp4" };

describe("jetons de téléchargement", () => {
  it("signe, vérifie et expire", () => {
    const token = createDownloadToken(claims, 1_000_000);
    expect(verifyDownloadToken(token, 1_000_000)).toEqual(claims);
    expect(verifyDownloadToken(token, 1_000_000 + 3 * 3600_000)).toBeNull();
    const [body, signature] = token.split(".");
    expect(verifyDownloadToken(`${body}x.${signature}`)).toBeNull();
    expect(verifyDownloadToken(`${body}.${signature!.slice(1)}a`)).toBeNull();
    expect(verifyDownloadToken("n’importe quoi")).toBeNull();
  });
  it("refuse les chemins dangereux et les photos de profil publiques", () => {
    expect(verifyDownloadToken(createDownloadToken({ ...claims, key: "../secret.mp4" }))).toBeNull();
    expect(verifyDownloadToken(createDownloadToken({ ...claims, key: "avatars/1/a.png" }))).toBeNull();
  });
  it("nom de fichier sûr et en-tête Content-Disposition", () => {
    expect(safeDownloadName("../é a/b\"c.mp4")).toBe("___a_b_c.mp4");
    expect(contentDisposition("clip é.mp4")).toBe("attachment; filename=\"clip__.mp4\"; filename*=UTF-8''clip__.mp4");
    expect(downloadPathFor(claims)).toMatch(/^\/api\/download\//);
  });
});

describe("GET /api/download/:jeton", () => {
  let server: ReturnType<ReturnType<typeof express>["listen"]>;
  let base = "";
  const realFetch = globalThis.fetch;
  beforeAll(async () => {
    const app = express();
    registerStorageProxy(app);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://storage.example/")) {
        return new Response(new Uint8Array([1, 2, 3, 4, 5]), { status: 200, headers: { "content-type": "application/octet-stream", "content-length": "5" } });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });
  afterAll(() => { globalThis.fetch = realFetch; server.close(); });

  it("renvoie le fichier en pièce jointe avec le bon type et le bon nom", async () => {
    const response = await realFetch(`${base}${downloadPathFor(claims)}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe("attachment; filename=\"kam-focus-video-1.mp4\"; filename*=UTF-8''kam-focus-video-1.mp4");
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });
  it("refuse un jeton inconnu ou un type non téléchargeable", async () => {
    expect((await realFetch(`${base}/api/download/abc.def`)).status).toBe(404);
    const html = downloadPathFor({ ...claims, contentType: "text/html" });
    expect((await realFetch(`${base}${html}`)).status).toBe(404);
  });
});
