import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedText as Text } from "@/lib/localization/runtime";
import { KAM } from "@/components/kam-focus-ui";

/** Bandeau discret de secours réseau : informe l’utilisateur hors ligne et disparaît automatiquement au retour du réseau. */
export function NetworkStatusBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof navigator === "undefined") return;
    setOffline(navigator.onLine === false);
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <View style={styles.wrap} pointerEvents="none">
      <View style={styles.pill}>
        <Ionicons name="cloud-offline-outline" size={15} color="#FFFFFF" />
        <Text style={styles.text}>Connexion interrompue — reconnexion automatique…</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: 10,
    left: 12,
    right: 12,
    zIndex: 999,
    alignItems: "center",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: KAM.violetDark,
    borderWidth: 1,
    borderColor: KAM.violet,
  },
  text: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
});
