import { Platform } from "react-native";
import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;
/** Release native API. Empty until EXPO_PUBLIC_API_BASE_URL is set at build time. Web uses the page origin. */
export const API_BASE_URL = (extra.apiBaseUrl ?? "").replace(/\/$/, "");
export const SESSION_TOKEN_KEY = "kam_focus_access_token";
export const SESSION_REFRESH_TOKEN_KEY = "kam_focus_refresh_token";

export function getApiBaseUrl(): string {
  // A release never trusts the development packager address. The Web uses its published origin.
  if (!__DEV__) return Platform.OS === "web" ? "" : API_BASE_URL;
  if (extra.developmentApiBaseUrl) return extra.developmentApiBaseUrl.replace(/\/$/, "");
  return API_BASE_URL;
}
