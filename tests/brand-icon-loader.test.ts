import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND_MARK_SVG, LOADER_CSS, LOADER_MAX_MS, LOADER_MIN_MS, LOADER_SCRIPT } from "../constants/brand-loader";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

function pngSize(b64File: string): { width: number; height: number } {
  const bytes = Buffer.from(read(b64File).replace(/\s+/g, ""), "base64");
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe("Icône Kam Focus HD", () => {
  it("fournit les sources vectorielles", () => {
    for (const file of ["public/kamfocus-icon.svg", "public/kamfocus-mark.svg", "public/favicon.svg"]) {
      const svg = read(file);
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain("viewBox");
      expect(svg).not.toContain("<image");
    }
  });

  it("garde des PNG valides et haute définition (base64)", () => {
    expect(pngSize("binary-assets/assets/images/icon.png.b64")).toEqual({ width: 1024, height: 1024 });
    expect(pngSize("binary-assets/assets/images/splash-icon.png.b64")).toEqual({ width: 1024, height: 1024 });
    expect(pngSize("binary-assets/assets/images/favicon.png.b64")).toEqual({ width: 256, height: 256 });
    expect(pngSize("binary-assets/public/apple-touch-icon.png.b64")).toEqual({ width: 180, height: 180 });
  });
});

describe("Écran de chargement (icône qui tourne puis rétrécit)", () => {
  it("est déclaré dans le HTML statique, hors de #root", () => {
    const html = read("app/+html.tsx");
    expect(html).toContain('id="kf-loader"');
    expect(html).toContain("LOADER_SCRIPT");
    expect(html).toContain('href="/favicon.svg"');
    expect(html).toContain('href="/apple-touch-icon.png"');
    expect(html.indexOf('id="kf-loader"')).toBeLessThan(html.indexOf("{children}"));
  });

  it("tourne pendant le chargement puis rétrécit et s’efface", () => {
    expect(LOADER_CSS).toMatch(/@keyframes kf-spin\{from\{transform:rotate\(0deg\)\}to\{transform:rotate\(360deg\)\}\}/);
    expect(LOADER_CSS).toContain(".kf-out .kf-shrink{transform:scale(0)}");
    expect(LOADER_CSS).toContain("#kf-loader.kf-out{opacity:0");
    expect(LOADER_CSS).toContain("prefers-color-scheme:dark");
    expect(BRAND_MARK_SVG.startsWith("<svg")).toBe(true);
    expect(BRAND_MARK_SVG).not.toMatch(/ id="m[fgc]"/);
  });

  it("a une durée minimale et une sécurité anti-blocage", () => {
    expect(LOADER_MIN_MS).toBeGreaterThanOrEqual(550);
    expect(LOADER_MIN_MS).toBeLessThanOrEqual(700);
    expect(LOADER_MAX_MS).toBeLessThanOrEqual(5000);
    expect(LOADER_SCRIPT).toContain(`MIN=${LOADER_MIN_MS}`);
    expect(LOADER_SCRIPT).toContain(`MAX=${LOADER_MAX_MS}`);
    expect(LOADER_SCRIPT).toContain('addEventListener("load"');
  });

  it("retire l’écran après la page prête (simulation DOM minimale)", async () => {
    let className = "";
    const loader = { className: "", parentNode: { removeChild: () => { removed = true; } } };
    let removed = false;
    const listeners: Record<string, () => void> = {};
    const doc = { readyState: "loading", documentElement: { get className() { return className; }, set className(v: string) { className = v; } }, getElementById: () => loader };
    const win: Record<string, unknown> = { addEventListener: (n: string, f: () => void) => { listeners[n] = f; } };
    const run = new Function("document", "window", "setTimeout", LOADER_SCRIPT.replace("var d=document,w=window", "var d=document,w=window"));
    const timers: { fn: () => void; ms: number }[] = [];
    run(doc, win, (fn: () => void, ms: number) => { timers.push({ fn, ms }); });
    expect(className).toContain("kf-loading");
    expect(timers.some((t) => t.ms === LOADER_MAX_MS)).toBe(true);
    listeners.load();
    timers.filter((t) => t.ms <= LOADER_MIN_MS).forEach((t) => t.fn());
    expect(loader.className).toContain("kf-out");
    expect(className).not.toContain("kf-loading");
    timers.filter((t) => t.ms === 760).forEach((t) => t.fn());
    expect(removed).toBe(true);
    expect(existsSync(path.join(root, "constants/brand-loader.ts"))).toBe(true);
  });
});
