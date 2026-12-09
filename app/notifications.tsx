import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { GlassCard, InlineNotice, KAM, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useAuth } from "@/hooks/use-auth";
import { notificationRoute } from "@/lib/push-notifications";
import { localizeStoredText } from "@/lib/localization/core";
import { trpc } from "@/lib/trpc";

const ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  payment_started: "card-outline",
  credit_received: "wallet-outline",
  payment_rejected: "close-circle-outline",
  generation_started: "sparkles-outline",
  generation_ready: "checkmark-circle-outline",
  generation_failed: "alert-circle-outline",
  feed_post: "newspaper-outline",
  admin_alert: "shield-checkmark-outline",
};

export default function NotificationsScreen() {
  const { date, locale } = useLocalization();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const utils = trpc.useUtils();
  const list = trpc.notifications.list.useQuery({ limit: 50 }, { enabled: serverAuthenticated, refetchInterval: serverAuthenticated ? 30_000 : false });
  const markRead = trpc.notifications.markRead.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.notifications.list.invalidate(), utils.notifications.unreadCount.invalidate()]);
    },
  });

  if (!serverAuthLoading && !serverAuthenticated) return <Redirect href={"/login" as never} />;

  const items = list.data ?? [];
  const unread = items.filter((item) => !item.readAt).length;

  return (
    <Screen>
      <ScreenHeader title="Notifications" subtitle="Paiements, crédits, créations et nouvelles publications." />
      <View style={ui.spread}>
        <PrimaryButton title="Retour" icon="arrow-back-outline" secondary onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)" as never))} />
        {unread > 0 ? <PrimaryButton title="Tout marquer comme lu" icon="checkmark-done-outline" disabled={markRead.isPending} onPress={() => markRead.mutate({})} /> : null}
      </View>
      {list.isLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {list.error ? <InlineNotice tone="error">Les notifications n’ont pas pu être chargées.</InlineNotice> : null}
      {!list.isLoading && !list.error && items.length === 0 ? <InlineNotice>Aucune notification pour le moment.</InlineNotice> : null}
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          onPress={() => {
            if (!item.readAt) markRead.mutate({ ids: [item.id] });
            router.push(notificationRoute(item.data) as never);
          }}
        >
          <GlassCard style={item.readAt ? undefined : { borderColor: KAM.violet, borderWidth: 1.5 }}>
            <View style={[ui.row, { alignItems: "flex-start" }]}>
              <Ionicons name={ICONS[item.type] ?? "notifications-outline"} size={22} color={item.readAt ? KAM.muted : KAM.violet} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text translate={false} style={ui.cardTitle}>{localizeStoredText(item.title, locale)}</Text>
                <Text translate={false} style={ui.body}>{localizeStoredText(item.body, locale)}</Text>
                <Text translate={false} style={[ui.body, { fontSize: 12 }]}>{date(item.createdAt)}</Text>
              </View>
              {!item.readAt ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: KAM.violet, marginTop: 6 }} /> : null}
            </View>
          </GlassCard>
        </Pressable>
      ))}
    </Screen>
  );
}
