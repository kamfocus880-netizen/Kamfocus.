import { useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { Field, GlassCard, InlineNotice, Pill, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";

export function AdminCreditBonus({ allowed }: { allowed: boolean }) {
  const { number } = useLocalization();
  const [targetUserId, setTargetUserId] = useState("");
  const [credits, setCredits] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "warning">("warning");
  const requestKey = useRef<string | null>(null);
  const grant = trpc.admin.grantCreditBonus.useMutation();

  const update = (setter: (value: string) => void, value: string) => {
    if (grant.isPending) return;
    requestKey.current = null;
    setNotice(null);
    setter(value);
  };

  const grantBonus = async () => {
    const userId = /^\d+$/.test(targetUserId.trim()) ? Number(targetUserId.trim()) : 0;
    const amount = /^\d+$/.test(credits.trim()) ? Number(credits.trim()) : 0;
    if (!allowed || !Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(amount) || amount < 1 || amount > 100_000 || !reason.trim()) return;
    const key = requestKey.current ?? Crypto.randomUUID();
    requestKey.current = key;
    setNotice(null);
    try {
      const result = await grant.mutateAsync({ targetUserId: userId, credits: amount, reason: reason.trim(), requestKey: key });
      requestKey.current = null;
      setNotice(result.replayed
        ? `Cette opération avait déjà été appliquée. Solde : ${number(result.balanceCredits)} crédits.`
        : `${number(result.credited)} crédits ajoutés au compte ${userId}. Nouveau solde : ${number(result.balanceCredits)} crédits.`);
      setNoticeTone("success");
    } catch {
      setNotice("Le bonus n’a pas été ajouté. Vérifiez l’identifiant et réessayez; une reprise identique ne crédite pas deux fois.");
      setNoticeTone("warning");
    }
  };

  if (!allowed) return null;
  const target = /^\d+$/.test(targetUserId.trim()) ? Number(targetUserId.trim()) : 0;
  const amount = /^\d+$/.test(credits.trim()) ? Number(credits.trim()) : 0;
  const ready = Number.isSafeInteger(target) && target > 0 && Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000 && reason.trim().length > 0 && reason.trim().length <= 120;

  return (
    <GlassCard>
      <ViewTitle />
      <InlineNotice tone="muted">Ajoute des crédits au compte choisi. Cette action ne retire jamais de crédits et reste inscrite dans l’historique.</InlineNotice>
      <Field label="ID du compte" value={targetUserId} onChangeText={(value) => update(setTargetUserId, value.replace(/\D/g, "").slice(0, 12))} placeholder="Identifiant affiché dans Profil" keyboardType="number-pad" maxLength={12} />
      <Field label="Crédits bonus" value={credits} onChangeText={(value) => update(setCredits, value.replace(/\D/g, "").slice(0, 6))} placeholder="Ex. 100" keyboardType="number-pad" maxLength={6} />
      <Field label="Motif" value={reason} onChangeText={(value) => update(setReason, value.slice(0, 120))} placeholder="Ex. Bonus de bienvenue" maxLength={120} />
      <PrimaryButton title={grant.isPending ? "Ajout…" : "Ajouter le bonus"} icon="add-circle-outline" onPress={() => void grantBonus()} disabled={grant.isPending || !ready} />
      {notice ? <InlineNotice tone={noticeTone}>{notice}</InlineNotice> : null}
    </GlassCard>
  );
}

function ViewTitle() {
  return (
    <View style={ui.spread}>
      <Text style={ui.cardTitle}>Bonus de crédits</Text>
      <Pill tone="success">AJOUT UNIQUEMENT</Pill>
    </View>
  );
}
