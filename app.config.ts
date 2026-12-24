// Load environment variables with proper priority (system > .env)
import "./scripts/load-env.js";
import type { ExpoConfig } from "expo/config";

const bundleId = "app.kamfocus.mobile";
const scheme = "kamfocus";

const env = {
  appName: "Kam Focus",
  appSlug: "kamfocus",
  scheme,
  iosBundleId: bundleId,
  androidPackage: bundleId,
};

function publicHost(): string | null {
  const raw = process.env.EXPO_PUBLIC_APP_URL || process.env.KAM_FOCUS_PUBLIC_ORIGIN || "";
  try {
    return new URL(raw).hostname || null;
  } catch {
    return null;
  }
}

const host = publicHost();

// Only public values belong here. Service role keys and session secrets must never enter this object.
const publicRuntime = {
  apiBaseUrl: (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, ""),
  ...(process.env.NODE_ENV === "development" && process.env.EXPO_PUBLIC_API_BASE_URL
    ? { developmentApiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL }
    : {}),
};

const config: ExpoConfig = {
  name: env.appName,
  slug: env.appSlug,
  owner: "kamfocus880",
  version: "1.0.28",
  extra: {
    ...publicRuntime,
    eas: {
      projectId: "2a26fa38-ec39-488f-83de-af31e2ee7331",
    },
  },
  locales: {
    en: "./locales/native/en.json",
    fr: "./locales/native/fr.json",
    ar: "./locales/native/ar.json",
    bn: "./locales/native/bn.json",
  },
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: env.scheme,
  userInterfaceStyle: "light",
  ios: {
    supportsTablet: true,
    bundleIdentifier: env.iosBundleId,
    ...(host ? { associatedDomains: [`webcredentials:${host}`] } : {}),
    "infoPlist": {
        "ITSAppUsesNonExemptEncryption": false,
        "CFBundleDevelopmentRegion": "fr"
      }
  },
  android: {
    versionCode: 10028,
    adaptiveIcon: {
      backgroundColor: "#DDF1FF",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    package: env.androidPackage,
    permissions: ["POST_NOTIFICATIONS"],
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: [
          {
            scheme: env.scheme,
            host: "*",
          },
        ],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-asset",
    [
      "expo-router",
      {
        asyncRoutes: {
          web: true,
          default: "development",
        },
      },
    ],
    [
      "expo-localization",
      {
        supportedLocales: {
          ios: ["en", "fr", "ar", "bn"],
          android: ["en", "fr", "ar", "bn"],
        },
        supportsRTL: true,
        forcesRTL: false,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Kam Focus peut accéder aux photos et vidéos que vous choisissez pour vos créations et publications.",
        cameraPermission: "Kam Focus peut utiliser l’appareil photo uniquement pour une publication choisie par vous.",
      },
    ],
    [
      "expo-notifications",
      {
        color: "#6D5DF6",
        defaultChannel: "default",
      },
    ],
    [
      "expo-media-library",
      {
        photosPermission: "Kam Focus accède uniquement aux photos et vidéos que vous choisissez pour vos créations et publications.",
        savePhotosPermission: "Kam Focus peut enregistrer vos créations dans votre galerie avec votre accord.",
        isAccessMediaLocationEnabled: false,
        granularPermissions: ["photo", "video", "audio"],
      },
    ],
    "expo-secure-store",
    "expo-sharing",
    [
      "expo-audio",
      {
        microphonePermission: "Allow $(PRODUCT_NAME) to access your microphone.",
      },
    ],
    [
      "expo-video",
      {
        supportsBackgroundPlayback: true,
        supportsPictureInPicture: true,
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: "#DDF1FF",
        dark: {
          backgroundColor: "#DDF1FF",
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          buildArchs: ["armeabi-v7a", "arm64-v8a"],
          minSdkVersion: 24,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
