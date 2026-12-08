import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { SESSION_REFRESH_TOKEN_KEY, SESSION_TOKEN_KEY } from "@/constants/app";
import { createWebAuthStorage } from "@/shared/email-auth";

function browserStorage() {
  return typeof window !== "undefined"
    ? createWebAuthStorage(window.localStorage, window.sessionStorage)
    : null;
}

export async function getSessionToken(): Promise<string | null> {
  if (Platform.OS === "web") return await browserStorage()?.getItem(SESSION_TOKEN_KEY) ?? null;
  return SecureStore.getItemAsync(SESSION_TOKEN_KEY);
}

export async function setSessionToken(token: string): Promise<void> {
  if (!token) throw new Error("Jeton de session manquant.");
  if (Platform.OS === "web") {
    const storage = browserStorage();
    if (!storage) throw new Error("Le stockage de session n’est pas disponible.");
    await storage.setItem(SESSION_TOKEN_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(SESSION_TOKEN_KEY, token);
}

export async function getRefreshToken(): Promise<string | null> {
  if (Platform.OS === "web") return await browserStorage()?.getItem(SESSION_REFRESH_TOKEN_KEY) ?? null;
  return SecureStore.getItemAsync(SESSION_REFRESH_TOKEN_KEY);
}

export async function setSessionTokens(accessToken: string, refreshToken: string): Promise<void> {
  if (!accessToken || !refreshToken) throw new Error("Jetons de session incomplets.");
  if (Platform.OS === "web") {
    const storage = browserStorage();
    if (!storage) throw new Error("Le stockage de session n’est pas disponible.");
    await storage.setItem(SESSION_TOKEN_KEY, accessToken);
    await storage.setItem(SESSION_REFRESH_TOKEN_KEY, refreshToken);
    return;
  }
  await SecureStore.setItemAsync(SESSION_TOKEN_KEY, accessToken);
  await SecureStore.setItemAsync(SESSION_REFRESH_TOKEN_KEY, refreshToken);
}

export async function removeSessionToken(): Promise<void> {
  if (Platform.OS === "web") {
    const storage = browserStorage();
    await storage?.removeItem(SESSION_TOKEN_KEY);
    await storage?.removeItem(SESSION_REFRESH_TOKEN_KEY);
  } else {
    await SecureStore.deleteItemAsync(SESSION_TOKEN_KEY);
    await SecureStore.deleteItemAsync(SESSION_REFRESH_TOKEN_KEY);
  }
}
