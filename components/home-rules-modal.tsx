import { useThemeContext } from "@/lib/theme-provider";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { GlassCard, InlineNotice, KAM, PrimaryButton, ScreenHeader, SmallLabel, ui } from "@/components/kam-focus-ui";

const ACCEPTANCE_KEY = "kam-focus.home-rules.accepted.v2";

async function readAcceptance() {
  return Platform.OS === "web" ? AsyncStorage.getItem(ACCEPTANCE_KEY) : SecureStore.getItemAsync(ACCEPTANCE_KEY);
}

async function saveAcceptance() {
  const value = new Date().toISOString();
  if (Platform.OS === "web") await AsyncStorage.setItem(ACCEPTANCE_KEY, value);
  else await SecureStore.setItemAsync(ACCEPTANCE_KEY, value);
}

export function HomeRulesModal() {
  const { isRTL } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const [ready, setReady] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void readAcceptance().then((value) => {
      if (active) setAccepted(Boolean(value));
    }).catch(() => {
      if (active) setAccepted(false);
    }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveAcceptance();
      setAccepted(true);
    } catch {
      setError("L’accord n’a pas pu être enregistré. Vérifiez le stockage de l’appareil et réessayez.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={!ready || !accepted} animationType="slide" onRequestClose={() => undefined} statusBarTranslucent>
      <View style={[styles.page, { direction: isRTL ? "rtl" : "ltr" }]}>
        {!ready ? (
          <View style={styles.loading}><ActivityIndicator color={KAM.violet} /><Text style={ui.body}>Préparation…</Text></View>
        ) : (
          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <SmallLabel>AVANT DE CONTINUER</SmallLabel>
            <ScreenHeader title="Quelques règles simples" subtitle="Lisez ces informations et acceptez-les une fois pour accéder à l’accueil Kam Focus." />
            <GlassCard>
              <Text style={ui.cardTitle}>Votre compte reste privé</Text>
              <Text style={ui.body}>Votre adresse courriel sert à ouvrir votre compte. Aucun nom ni âge n’est nécessaire au compte. Le numéro de téléphone est facultatif et ne conditionne aucune fonction.</Text>
            </GlassCard>
            <GlassCard>
              <Text style={ui.cardTitle}>Le fil est réservé aux membres connectés</Text>
              <Text style={ui.body}>Les publications, commentaires et réactions sont visibles dans Kam Focus. N’écrivez pas votre numéro, votre adresse, vos codes ou d’autres informations personnelles.</Text>
            </GlassCard>
            <GlassCard>
              <Text style={ui.cardTitle}>Respectez les autres</Text>
              <Text style={ui.body}>Publiez et commentez avec respect. L’Administration peut masquer un contenu qui ne convient pas.</Text>
            </GlassCard>
            <GlassCard>
              <Text style={ui.cardTitle}>Les créations prennent du temps</Text>
              <Text style={ui.body}>Le pourcentage affiché est une estimation et peut évoluer lentement. Une vidéo et une musique utilisent des crédits; le solde et les achats restent rattachés à votre compte.</Text>
            </GlassCard>
            {error ? <InlineNotice tone="warning">{error}</InlineNotice> : null}
            <PrimaryButton title={saving ? "Enregistrement…" : "J’ai compris et j’accepte"} icon="checkmark-circle-outline" onPress={() => void accept()} disabled={saving} />
            <Text style={styles.note}>Votre choix est gardé sur cet appareil et ne sera plus demandé après acceptation.</Text>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
  page: { flex: 1, backgroundColor: KAM.background, paddingTop: Platform.OS === "web" ? 24 : 48 },
  content: { gap: 14, padding: 22, paddingBottom: 36 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  note: { color: KAM.muted, fontSize: 12, lineHeight: 18, textAlign: "center" },
});
}
