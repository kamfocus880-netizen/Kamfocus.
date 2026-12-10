import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { KAM } from "@/components/kam-focus-ui";
import { trpc } from "@/lib/trpc";
import { CreationRow } from "./creation-row";
import {
  AdminButton, Avatar, Badge, Chips, SearchField, KIND_COLORS, QueryState, SectionCard, StatGrid, StatTile, T,
  countryName, flag, fmt, formatNdj, place, styles, timeAgo,
} from "./ui";

type Sort = "recent" | "active" | "creations" | "credits";
const PAGE = 25;

const METHOD_LABELS: Record<string, string> = {
  "supabase-email": "Email", "supabase-oauth": "Google / Facebook", passkey: "Passkey", deleted: "Supprimé", guest: "Invité",
};

export function AdminUsers({ selectedUserId, onSelectUser }: { selectedUserId: number | null; onSelectUser: (userId: number | null) => void }) {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [page, setPage] = useState(0);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => { setDebounced(search.trim()); setPage(0); }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  const list = trpc.admin.dashboardUsers.useQuery({ search: debounced || undefined, sort, limit: PAGE, offset: page * PAGE, includeDeleted }, { enabled: selectedUserId == null });

  if (selectedUserId != null) return <AdminUserDetail userId={selectedUserId} onBack={() => onSelectUser(null)} />;

  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return (
    <SectionCard title="Utilisateurs" subtitle="Numéro de compte, prénom, email, moyen de connexion, pays de la dernière visite et activité. Touchez un compte pour le détail.">
      <SearchField value={search} onChangeText={setSearch} placeholder="N° de compte, prénom, email ou téléphone" />
      <Chips<Sort>
        value={sort}
        onChange={(value) => { setSort(value); setPage(0); }}
        options={[{ value: "recent", label: "Plus récents" }, { value: "active", label: "Derniers actifs" }, { value: "creations", label: "Plus de créations" }, { value: "credits", label: "Plus de crédits" }]}
      />
      <Chips<"no" | "yes">
        value={includeDeleted ? "yes" : "no"}
        onChange={(value) => { setIncludeDeleted(value === "yes"); setPage(0); }}
        options={[{ value: "no", label: "Comptes actifs" }, { value: "yes", label: "Inclure les supprimés" }]}
      />
      <QueryState loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()} />
      {list.data ? <T style={styles.muted()}>{`${fmt(total)} compte(s) · page ${page + 1} / ${pages}`}</T> : null}
      {list.data?.users.length === 0 ? <T style={styles.muted()}>Aucun compte ne correspond.</T> : null}
      {list.data?.users.map((user) => (
        <Pressable key={user.id} onPress={() => onSelectUser(user.id)} accessibilityRole="button" style={({ pressed }) => [styles.row(), { flexDirection: "row", gap: 10, opacity: pressed ? 0.7 : 1 }]}>
          <Avatar url={user.avatarUrl} name={user.name ?? user.email} />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <T style={styles.strong()}>{user.name?.trim() || "Sans prénom"}</T>
              <T style={[styles.muted(), { fontWeight: "800" }]}>{`n° ${user.id}`}</T>
              {user.role === "admin" ? <Badge label="ADMIN" color={KAM.violet} /> : null}
              {user.deleted ? <Badge label="SUPPRIMÉ" color={KAM.danger} /> : null}
            </View>
            {user.email ? <T style={styles.small()} numberOfLines={1} selectable>{user.email}</T> : null}
            {user.phone ? <T style={styles.small()} selectable>{user.phone}</T> : null}
            <T style={styles.muted()}>
              {`${METHOD_LABELS[user.loginMethod ?? ""] ?? user.loginMethod ?? "Inconnu"}${user.passkeys ? " + Passkey" : ""} · inscrit le ${formatNdj(user.createdAt, "date")} · actif ${timeAgo(user.lastActive)}`}
            </T>
            <T style={styles.muted()}>
              {`${user.country ? `${flag(user.country)} ${user.city ? `${user.city}, ` : ""}${countryName(user.country)} · ` : ""}${fmt(user.balance)} crédits · ${user.videos} vidéo(s), ${user.images} photo(s), ${user.musics} musique(s)`}
            </T>
          </View>
        </Pressable>
      ))}
      {pages > 1 ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          <AdminButton title="Précédent" icon="chevron-back-outline" disabled={page === 0} onPress={() => setPage((value) => Math.max(0, value - 1))} style={{ flex: 1 }} />
          <AdminButton title="Suivant" icon="chevron-forward-outline" disabled={page + 1 >= pages} onPress={() => setPage((value) => value + 1)} style={{ flex: 1 }} />
        </View>
      ) : null}
    </SectionCard>
  );
}

const TX_LABELS: Record<string, string> = { credit: "Crédit", debit: "Débit", refund: "Remboursement", reserve: "Création", capture: "Création" };

function AdminUserDetail({ userId, onBack }: { userId: number; onBack: () => void }) {
  const detail = trpc.admin.dashboardUser.useQuery({ userId });
  const user = detail.data;
  const totals = (kind: string) => (user?.creationTotals ?? []).filter((row) => row.kind === kind).reduce((sum, row) => sum + row.count, 0);
  const failed = (user?.creationTotals ?? []).filter((row) => row.status === "failed").reduce((sum, row) => sum + row.count, 0);
  const spent = (user?.creationTotals ?? []).filter((row) => row.status === "completed").reduce((sum, row) => sum + row.credits, 0);
  return (
    <>
      <AdminButton title="Retour à la liste" icon="arrow-back-outline" onPress={onBack} />
      <SectionCard title={`Compte n° ${userId}`}>
        <QueryState loading={detail.isLoading} error={detail.error} onRetry={() => void detail.refetch()} />
        {user ? (
          <>
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Avatar url={user.avatarUrl} name={user.name ?? user.email} size={58} />
              <View style={{ flex: 1, gap: 3 }}>
                <T style={[styles.strong(), { fontSize: 17 }]}>{user.name?.trim() || "Sans prénom"}</T>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  {user.role === "admin" ? <Badge label="ADMIN" color={KAM.violet} /> : <Badge label="UTILISATEUR" color={KAM.cyan} />}
                  {user.deleted ? <Badge label="SUPPRIMÉ" color={KAM.danger} /> : null}
                  {user.emailVerified ? <Badge label="EMAIL VÉRIFIÉ" color={KAM.success} /> : null}
                </View>
              </View>
            </View>
            <Info label="Email" value={user.email ?? (user.pendingEmail ? `${user.pendingEmail} (non vérifié)` : "—")} />
            <Info label="Téléphone" value={user.phone ?? "—"} />
            <Info label="Connexion" value={`${user.loginMethod} · ${user.openSessions} session(s) ouverte(s)`} />
            <Info label="Inscription" value={formatNdj(user.createdAt)} />
            <Info label="Dernière connexion" value={`${formatNdj(user.lastSignedIn)} · dernière activité ${timeAgo(user.lastSession ?? user.lastSignedIn)}`} />
            <Info label="Pays (dernière visite)" value={user.country ? place(user.country, user.city) : "Inconnu (aucune visite enregistrée)"} />
            <T style={styles.muted()}>Heures affichées à l’heure de N’Djamena.</T>
            <StatGrid>
              <StatTile label="Crédits" value={user.balance} color={KAM.success} />
              <StatTile label="Vidéos" value={totals("video")} color={KIND_COLORS.video} />
              <StatTile label="Photos" value={totals("image")} color={KIND_COLORS.image} />
              <StatTile label="Musiques" value={totals("music")} color={KIND_COLORS.music} />
              <StatTile label="Crédits dépensés" value={spent} hint={`${failed} échec(s)`} />
              <StatTile label="Visites" value={user.visits} />
            </StatGrid>
          </>
        ) : null}
      </SectionCard>
      {user ? (
        <>
          <SectionCard title="Créations" subtitle="30 dernières, avec statut et crédits.">
            {user.creations.length === 0 ? <T style={styles.muted()}>Aucune création.</T> : null}
            {user.creations.map((item) => <CreationRow key={item.id} item={item} />)}
          </SectionCard>
          <SectionCard title="Crédits (mouvements)">
            {user.transactions.length === 0 ? <T style={styles.muted()}>Aucun mouvement.</T> : null}
            {user.transactions.map((tx) => (
              <View key={tx.id} style={[styles.row(), { flexDirection: "row", justifyContent: "space-between", gap: 8 }]}>
                <View style={{ flex: 1 }}>
                  <T style={styles.small()}>{`${TX_LABELS[tx.kind] ?? tx.kind}${tx.label ? ` · ${tx.label}` : ""}`}</T>
                  <T style={styles.muted()}>{formatNdj(tx.createdAt)}</T>
                </View>
                <T style={[styles.strong(), { color: tx.amount >= 0 ? KAM.success : KAM.danger }]}>{`${tx.amount > 0 ? "+" : ""}${fmt(tx.amount)}`}</T>
              </View>
            ))}
          </SectionCard>
          <SectionCard title="Paiements">
            {user.payments.length === 0 ? <T style={styles.muted()}>Aucun paiement.</T> : null}
            {user.payments.map((payment, index) => (
              <View key={`${payment.operator}-${index}`} style={[styles.row(), { flexDirection: "row", justifyContent: "space-between", gap: 8 }]}>
                <T style={styles.small()}>{`${payment.operator} · ${formatNdj(payment.createdAt)}`}</T>
                <T style={[styles.small(), { color: payment.status === "approved" ? KAM.success : payment.status === "rejected" ? KAM.danger : KAM.warning }]}>{`${fmt(payment.amountXaf)} FCFA · ${payment.status}`}</T>
              </View>
            ))}
          </SectionCard>
          <SectionCard title="Visites récentes">
            {user.recentVisits.length === 0 ? <T style={styles.muted()}>Aucune visite enregistrée (le suivi a commencé le 10/12/2026).</T> : null}
            {user.recentVisits.map((visit, index) => (
              <View key={`${visit.createdAt}-${index}`} style={styles.row()}>
                <T style={styles.small()}>{`${formatNdj(visit.createdAt)} · ${visit.path}`}</T>
                <T style={styles.muted()}>{`${place(visit.country, visit.city, visit.region)} · ${visit.deviceType ?? "?"} · ${visit.browser ?? "?"} / ${visit.os ?? "?"}`}</T>
              </View>
            ))}
          </SectionCard>
        </>
      ) : null}
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
      <T style={[styles.muted(), { width: 150, fontWeight: "700" }]}>{label}</T>
      <T style={[styles.small(), { flex: 1, minWidth: 160 }]} selectable>{value}</T>
    </View>
  );
}

