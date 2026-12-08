import { describe, expect, it } from "vitest";
import { SKY_THEME } from "@/lib/sky-theme";

const colors = SKY_THEME;
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}
function tintOn(color: string, background: string, alphaByte = 0x16): string {
  const alpha = alphaByte / 255;
  const channels = [1, 3, 5].map((index) => {
    const source = parseInt(color.slice(index, index + 2), 16);
    const base = parseInt(background.slice(index, index + 2), 16);
    return Math.round(source * alpha + base * (1 - alpha)).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

describe("palette ciel bleu", () => {
  it("garde les textes principaux et secondaires lisibles sur les surfaces claires", () => {
    expect(contrast(colors.text, colors.background)).toBeGreaterThanOrEqual(7);
    expect(contrast(colors.text, colors.surface)).toBeGreaterThanOrEqual(7);
    expect(contrast(colors.muted, colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.muted, colors.surfaceStrong)).toBeGreaterThanOrEqual(4.5);
  });
  it("garde les libellés blancs lisibles sur les boutons principaux", () => {
    expect(contrast("#FFFFFF", colors.violet)).toBeGreaterThanOrEqual(4.5);
  });
  it("garde les statuts de succès lisibles sur ciel, cartes et pastilles teintées", () => {
    for (const surface of [colors.background, colors.surface, colors.surfaceStrong]) {
      expect(contrast(colors.success, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.success, tintOn(colors.success, surface))).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("conserve les couleurs d’avertissement et d’erreur lisibles sur les cartes", () => {
    expect(contrast(colors.warning, colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.danger, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });
});
