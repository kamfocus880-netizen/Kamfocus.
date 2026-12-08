import { useState } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, ScrollView, Switch, View } from "react-native";
import { InlineNotice, KAM, Pill, PrimaryButton, Field, ui } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { trpc } from "@/lib/trpc";
import { airtelStatusLabel, moovStatusLabel, type AirtelRequestStatus, type MoovRequestStatus } from "@/shared/payments";
import { cryptoStatusLabel, formatCryptoAmount, type CryptoRequestStatus } from "@/shared/crypto-payments";

export function initialsOf(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name?.trim() || email?.split("@")[0] || "?").replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : (parts[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

export function Avatar({ uri, initials, size = 88 }: { uri: string | null; initials: string; size?: number }) {
  useThemeContext();
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(uri) && !failed;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: KAM.selection, borderWidth: 2, borderColor: KAM.violet }}>
      {showImage ? <Image source={{ uri: uri as string }} accessibilityIgnoresInvertColors style={{ width: size, height: size }} onError={() => setFailed(true)} />
        : <Text translate={false} style={{ color: KAM.violet, fontSize: size / 3, fontWeight: "800" }}>{initials}</Text>}
    </View>
  );
}

export function ToggleRow({ label, value, onChange, disabled }: { label: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  useThemeContext();
  return (
    <View style={[ui.spread, { minHeight: 44 }]}>
      <Text style={[ui.body, { flex: 1 }]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} trackColor={{ true: KAM.violet, false: KAM.border }} />
    </View>
  );
}

export function LinkRow({ title, onPress, danger }: { title: string; onPress: () => void; danger?: boolean }) {
  useThemeContext();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
      <Text style={[ui.body, { color: danger ? KAM.danger : KAM.text, fontWeight: "700" }]}>{title}</Text>
    </Pressable>
  );
}

type Operator = "airtel" | "moov" | "crypto";
const operatorName: Record<Operator, string> = { airtel: "Airtel", moov: "Moov", crypto: "Crypto" };

function paymentStatus(operator: Operator, status: string): { label: string; tone: "success" | "warning" } {
  const table = (operator === "airtel" ? airtelStatusLabel : operator === "moov" ? moovStatusLabel : cryptoStatusLabel) as Record<string, string>;
  const known = table[status as AirtelRequestStatus & MoovRequestStatus & CryptoRequestStatus];
  return { label: known ?? "Paiement à vérifier", tone: status === "approved" ? "success" : "warning" };
}

const ledgerLabel: Record<string, string> = {
  credit: "Crédité", refund: "Remboursé", reserve: "Dépensé", debit: "Dépensé", capture: "Dépensé",
};

/** Payment requests (Moov, Airtel, crypto) and credit movements of the signed-in account. */
export function WalletHistory() {
  const { t, number, date } = useLocalization();
  useThemeContext();
  const history = trpc.wallet.history.useQuery();
  if (history.isLoading) return <Text style={ui.body}>{t("Chargement…")}</Text>;
  if (history.isError || !history.data) return <InlineNotice tone="warning">{t("L’historique n’a pas pu être chargé.")}</InlineNotice>;
  const { payments, transactions } = history.data;
  if (payments.length === 0 && transactions.length === 0) return <Text style={ui.body}>{t("Aucun mouvement pour le moment.")}</Text>;
  return (
    <View style={{ gap: 10 }}>
      {payments.length ? <Text style={ui.cardTitle}>{t("Paiements")}</Text> : null}
      {payments.map((item) => {
        const status = paymentStatus(item.operator, item.status);
        const amount = item.unit === "XAF" ? t("{0} FCFA", number(item.amount)) : `${formatCryptoAmount(item.amount)} USDT`;
        return (
          <View key={`${item.operator}-${item.id}`} style={{ gap: 4 }}>
            <View style={ui.spread}>
              <Text translate={false} style={ui.body}>{`${operatorName[item.operator]} · ${amount}`}</Text>
              <Pill tone={status.tone}>{t(status.label)}</Pill>
            </View>
            <Text translate={false} style={{ color: KAM.muted, fontSize: 12 }}>{date(item.createdAt, { dateStyle: "medium" })}</Text>
          </View>
        );
      })}
      {transactions.length ? <Text style={ui.cardTitle}>{t("Crédits")}</Text> : null}
      {transactions.map((item) => (
        <View key={item.id} style={ui.spread}>
          <View>
            <Text style={ui.body}>{t(ledgerLabel[item.kind] ?? "Dépensé")}</Text>
            <Text translate={false} style={{ color: KAM.muted, fontSize: 12 }}>{date(item.createdAt, { dateStyle: "medium" })}</Text>
          </View>
          <Text translate={false} style={[ui.cardTitle, { color: item.amountCredits >= 0 ? KAM.success : KAM.text }]}>{`${item.amountCredits >= 0 ? "+" : ""}${number(item.amountCredits)}`}</Text>
        </View>
      ))}
    </View>
  );
}

export const DELETE_WORD = "SUPPRIMER";

export function DeleteAccountSheet({ visible, balance, busy, error, onCancel, onConfirm }: {
  visible: boolean; balance: number; busy: boolean; error: string | null; onCancel: () => void; onConfirm: () => void;
}) {
  const { t, number } = useLocalization();
  useThemeContext();
  const [typed, setTyped] = useState("");
  const ready = typed.trim() === DELETE_WORD && !busy;
  const close = () => { if (busy) return; setTyped(""); onCancel(); };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityLabel="Fermer" onPress={close} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "88%", backgroundColor: KAM.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: KAM.border, width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 12 }}>
            <Text style={ui.cardTitle}>{t("Supprimer mon compte")}</Text>
            <InlineNotice tone="warning">{t("Votre compte, vos créations et vos crédits seront supprimés. C’est définitif.")}</InlineNotice>
            {balance > 0 ? <InlineNotice tone="error">{t("{0} crédits seront perdus.", number(balance))}</InlineNotice> : null}
            <Field label={t("Tapez SUPPRIMER pour confirmer")} value={typed} onChangeText={setTyped} placeholder={DELETE_WORD} autoCapitalize="characters" maxLength={20} editable={!busy} />
            {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
            <PrimaryButton title={busy ? t("Suppression…") : t("Supprimer définitivement")} icon="trash-outline" onPress={onConfirm} disabled={!ready} />
            <PrimaryButton title={t("Annuler")} secondary onPress={close} disabled={busy} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

