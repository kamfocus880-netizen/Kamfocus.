import { afterEach, describe, expect, it, vi } from "vitest";
const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { extra: { apiBaseUrl: "https://api.kamfocus.example", developmentApiBaseUrl: "https://development.invalid/" } } } }));
import { API_BASE_URL, getApiBaseUrl } from "../constants/app";
afterEach(() => { vi.unstubAllGlobals(); platform.OS = "web"; });
describe("Release API address", () => {
  it("uses the website's own origin for release web, ignoring Preview", () => {
    vi.stubGlobal("__DEV__", false); platform.OS = "web";
    expect(getApiBaseUrl()).toBe("");
  });
  it("uses the configured public API for Android/iOS releases and ignores the development address", () => {
    vi.stubGlobal("__DEV__", false);
    for (const os of ["android", "ios"]) { platform.OS = os; expect(getApiBaseUrl()).toBe("https://api.kamfocus.example"); }
    expect(API_BASE_URL).toBe("https://api.kamfocus.example");
  });
  it("uses the injected development address only in development", () => {
    vi.stubGlobal("__DEV__", true);
    expect(getApiBaseUrl()).toBe("https://development.invalid");
  });
});
