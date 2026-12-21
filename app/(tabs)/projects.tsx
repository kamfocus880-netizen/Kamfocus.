import { useThemeContext } from "@/lib/theme-provider";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { openAuthModal } from "@/lib/auth-modal-store";
import { GenerationProgress } from "@/components/generation-progress";
import { GeneratedMediaActions } from "@/components/generated-media-actions";
import { SaveMediaButton } from "@/components/save-media-button";
import { ShareLinkButtons } from "@/components/share-link-buttons";
import { GlassCard, InlineNotice, KAM, Pill, PrimaryButton, Screen, ScreenHeader, ui } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { trpc } from "@/lib/trpc";

function kindLabel(kind: string) {
  return kind === "image" ? "Image" : kind === "video" ? "Vidéo" : "Musique";
}

function statusLabel(status: string) {
  if (status === "completed") return "TERMINÉE";
  if (status === "failed") return "À REPRENDRE";
  if (status === "queued") return "EN ATTENTE";
  if (status === "retry_wait") return "REPRISE EN COURS";
  return "EN COURS";
}

export default function ProjectsScreen() {
  useThemeContext();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const { t, number, date } = useLocalization();
  const [notice] = useState<string | null>(null);
  const projects = trpc.projects.list.useQuery(undefined, {
    enabled: serverAuthenticated,
    refetchInterval: (query) => serverAuthenticated && query.state.data?.some((item) => ["queued", "processing", "retry_wait"].includes(item.status)) ? 5_000 : false,
  });
  const download = trpc.projects.downloadUrl.useMutation();

  return (
    <Screen>
      <ScreenHeader eyebrow="VOTRE BIBLIOTHÈQUE" title="Mes projets" subtitle="Retrouvez ici vos images, vidéos et musiques. Cette liste reste privée." />
      {serverAuthLoading ? <ActivityIndicator color={KAM.violet} /> : null}
      {notice ? <InlineNotice tone="warning">{notice}</InlineNotice> : null}
      {!serverAuthenticated && !serverAuthLoading ? <GlassCard>
        <InlineNotice tone="warning">Connectez-vous pour retrouver vos projets.</InlineNotice>
        <PrimaryButton title="Connexion ou créer un compte" icon="person-add-outline" onPress={() => openAuthModal("signup")} />
      </GlassCard> : null}
      {serverAuthenticated && projects.isLoading ? <Text style={ui.body}>Chargement de vos projets…</Text> : null}
      {serverAuthenticated && projects.error ? <InlineNotice tone="warning">Vos projets ne peuvent pas être affichés. Vérifiez votre connexion et réessayez.</InlineNotice> : null}
      {serverAuthenticated && projects.data?.length === 0 ? <GlassCard><Text style={ui.cardTitle}>Aucun projet pour le moment</Text><Text style={ui.body}>Vos créations apparaîtront ici lorsqu’elles seront lancées.</Text></GlassCard> : null}
      {serverAuthenticated ? projects.data?.map((project) => {
        const inProgress = ["queued", "processing", "retry_wait"].includes(project.status);
        return <GlassCard key={project.id}>
          {project.title ? <Text style={ui.cardTitle} translate={false}>{project.title}</Text> : <Text style={ui.cardTitle} translate={false}>{t(kindLabel(project.kind))}</Text>}
          <Pill tone={project.status === "completed" ? "success" : project.status === "failed" ? "warning" : "violet"}>{statusLabel(project.status)}</Pill>
          <Text style={ui.body} translate={false}>{t(kindLabel(project.kind))} · {date(project.createdAt, { dateStyle: "short", timeStyle: "short" })}</Text>
          <Text style={ui.body} numberOfLines={4} translate={false}>{project.prompt}</Text>
          {project.creditsSpent > 0 ? <Text style={ui.body} translate={false}>{t("{0} crédit(s) utilisé(s).", number(project.creditsSpent))}</Text> : null}
          {project.status === "failed" && project.failureMessage ? <Text style={ui.body}>{project.failureMessage}</Text> : null}
          {inProgress ? <GenerationProgress status={project.status} progressPercent={project.progressPercent} progressLabel={project.progressLabel} createdAt={project.createdAt} /> : null}
          {project.status === "completed" && project.hasMedia ? project.kind === "video" || project.kind === "music"
            ? <GeneratedMediaActions projectId={project.id} kind={project.kind} />
            : <View style={{ gap: 8 }}>
              <ShareLinkButtons source="project" id={project.id} />
              <SaveMediaButton getSource={async () => {
                const result = await download.mutateAsync({ projectId: project.id });
                return { url: result.url, downloadPath: result.downloadPath, fileName: result.fileName, contentType: result.contentType, kind: "image" as const };
              }} />
            </View> : null}
        </GlassCard>;
      }) : null}
    </Screen>
  );
}
