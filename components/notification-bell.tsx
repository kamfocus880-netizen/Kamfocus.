import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text } from "@/lib/localization/runtime";
import { KAM } from "@/lib/app-theme";
import { trpc } from "@/lib/trpc";
import { useServerUser } from "@/components/notifications-bootstrap";

/** Bell with the unread count. Hidden while signed out. */
export function NotificationBell() {
  const user = useServerUser();
  const enabled = Boolean(user?.isVerified);
  const unread = trpc.notifications.unreadCount.useQuery(undefined, { enabled, refetchInterval: enabled ? 30_000 : false, refetchOnReconnect: true });
  if (!enabled) return null;
  const count = unread.data ?? 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Notifications"
      hitSlop={10}
      onPress={() => router.push("/notifications" as never)}
      style={[styles.bell, { backgroundColor: KAM.surface, borderWidth: 1, borderColor: KAM.border }]}
    >
      <Ionicons name={count > 0 ? "notifications" : "notifications-outline"} size={20} color={KAM.violet} />
      {count > 0 ? (
        <View style={styles.badge}>
          <Text translate={false} style={styles.badgeText}>{count > 99 ? "99+" : String(count)}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bell: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: KAM.surface },
  badge: { position: "absolute", top: -3, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: "#E5484D", alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
});
