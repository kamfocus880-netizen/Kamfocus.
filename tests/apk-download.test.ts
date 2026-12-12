import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APK_PART_NAMES, defaultApkPartUrls, registerApkDownload } from "../server/_core/apk-download";

const head = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(3000, 7)]);
const tail = Buffer.alloc(2500, 9);
const whole = Buffer.concat([head, tail]);

describe("GET /kamfocus.apk", () => {
  let upstream: ReturnType<ReturnType<typeof express>["listen"]>;
  let site: ReturnType<ReturnType<typeof express>["listen"]>;
  let broken: ReturnType<ReturnType<typeof express>["listen"]>;
  let base = "";
  let brokenBase = "";
  let upstreamBase = "";

  const listen = (app: ReturnType<typeof express>) =>
    new Promise<ReturnType<typeof app.listen>>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const portOf = (s: { address(): unknown }) => (s.address() as AddressInfo).port;

  beforeAll(async () => {
    const up = express();
    up.get("/p1", (_req, res) => { res.type("application/vnd.android.package-archive").send(head); });
    up.get("/p2", (_req, res) => { res.type("application/vnd.android.package-archive").send(tail); });
    upstream = await listen(up);
    upstreamBase = `http://127.0.0.1:${portOf(upstream)}`;

    const app = express();
    registerApkDownload(app, () => [`${upstreamBase}/p1`, `${upstreamBase}/p2`]);
    site = await listen(app);
    base = `http://127.0.0.1:${portOf(site)}`;

    const down = express();
    registerApkDownload(down, () => [`${upstreamBase}/p1`, `${upstreamBase}/absent`]);
    broken = await listen(down);
    brokenBase = `http://127.0.0.1:${portOf(broken)}`;
  });
  afterAll(() => {
    upstream.close();
    site.close();
    broken.close();
  });

  for (const route of ["/kamfocus.apk", "/download/kamfocus.apk"]) {
    it(`${route} recolle les deux morceaux et envoie kamfocus.apk`, async () => {
      const res = await fetch(base + route);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/vnd.android.package-archive");
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="kamfocus.apk"');
      expect(res.headers.get("content-length")).toBe(String(whole.length));
      const body = Buffer.from(await res.arrayBuffer());
      expect(body.subarray(0, 4).toString("hex")).toBe("504b0304");
      expect(body.equals(whole)).toBe(true);
    });
  }

  it("répond à HEAD sans corps", async () => {
    const res = await fetch(base + "/kamfocus.apk", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(whole.length));
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it("répond 404 en texte si un morceau manque", async () => {
    const res = await fetch(brokenBase + "/kamfocus.apk");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
  });

  it("construit les adresses du bucket public sans exposer d’autre chemin", () => {
    expect(defaultApkPartUrls("https://abc.supabase.co/")).toEqual(
      APK_PART_NAMES.map((name) => `https://abc.supabase.co/storage/v1/object/public/downloads/${name}`),
    );
    expect(defaultApkPartUrls("")).toEqual([]);
  });
});
