import { describe, expect, it } from "vitest";
import { androidChromeIntentUrl, canonicalLoginUrl, detectBrowserEnvironment } from "../shared/in-app-browser";

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const SAFARI = `${IOS} Version/17.5 Mobile/15E148 Safari/604.1`;

describe("détection des navigateurs intégrés", () => {
  it("reconnaît Safari, Chrome et Firefox iPhone comme de vrais navigateurs", () => {
    expect(detectBrowserEnvironment(SAFARI)).toMatchObject({ inApp: false, ios: true });
    expect(detectBrowserEnvironment(`${IOS} CriOS/126.0 Mobile/15E148 Safari/604.1`).inApp).toBe(false);
    expect(detectBrowserEnvironment(`${IOS} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`).inApp).toBe(false);
    expect(detectBrowserEnvironment("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36").inApp).toBe(false);
  });

  it("reconnaît les applications connues", () => {
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]`).kind).toBe("facebook");
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 Instagram 330.0`).kind).toBe("instagram");
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 [FBAN/MessengerForiOS;FBAV/450.0]`).kind).toBe("messenger");
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 musical_ly_33.0 BytedanceWebview/d8a21c6`).kind).toBe("tiktok");
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 Snapchat/12.0`).kind).toBe("snapchat");
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148 LinkedInApp`).kind).toBe("linkedin");
    expect(detectBrowserEnvironment(`${SAFARI} Line/14.0.0`).kind).toBe("line");
    expect(detectBrowserEnvironment("Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 WhatsApp/2.24").kind).toBe("whatsapp");
  });

  it("traite un WKWebView iPhone sans « Safari/ » et une WebView Android comme intégrés", () => {
    expect(detectBrowserEnvironment(`${IOS} Mobile/15E148`)).toMatchObject({ inApp: true, kind: "webview", ios: true });
    expect(detectBrowserEnvironment("Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 Version/4.0 Chrome/126.0 Mobile Safari/537.36")).toMatchObject({ inApp: true, kind: "webview", android: true });
  });

  it("supporte un user-agent vide", () => {
    expect(detectBrowserEnvironment(undefined).inApp).toBe(false);
  });
});

describe("liens de secours", () => {
  it("construit un lien intent Chrome uniquement pour https", () => {
    expect(androidChromeIntentUrl("https://kamfocus.com/login")).toContain("intent://kamfocus.com/login#Intent;scheme=https;package=com.android.chrome");
    expect(androidChromeIntentUrl("http://kamfocus.com/login")).toBeNull();
    expect(androidChromeIntentUrl("javascript:alert(1)")).toBeNull();
  });

  it("copie toujours l’adresse officielle", () => {
    expect(canonicalLoginUrl("https://kam-focus.onrender.com")).toBe("https://kamfocus.com/login");
    expect(canonicalLoginUrl("https://www.kamfocus.com")).toBe("https://kamfocus.com/login");
    expect(canonicalLoginUrl("https://kamfocus.com")).toBe("https://kamfocus.com/login");
    expect(canonicalLoginUrl(null)).toBe("https://kamfocus.com/login");
  });
});
