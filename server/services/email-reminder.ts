import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { EMAIL_REMINDER_DELAY_DAYS, EMAIL_REMINDER_SECOND_DELAY_DAYS } from "../../shared/simple-signup";
import { sendPushToUser } from "./push-notifications";

let reminderTableReady: Promise<void> | null = null;
let reminderTimer: ReturnType<typeof setInterval> | null = null;

export async function ensureEmailReminderTable(): Promise<void> {
  if (reminderTableReady) return reminderTableReady;
  reminderTableReady = (async () => {
    const db = await getDb();
    if (!db) return;
    const existingRaw = await db.execute(sql`SELECT to_regclass('public.email_verification_reminders') AS r`);
    const existing = (Array.isArray(existingRaw) ? existingRaw : (existingRaw as { rows?: Array<{ r?: unknown }> }).rows ?? []) as Array<{ r?: unknown }>;
    if (existing[0]?.r) return;
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS email_verification_reminders (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        day3_sent_at TIMESTAMP,
        day7_sent_at TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
  })().catch((error) => {
    reminderTableReady = null;
    throw error;
  });
  return reminderTableReady;
}

export async function runEmailConfirmationReminders(now = new Date()): Promise<{ day3Sent: number; day7Sent: number }> {
  const result = { day3Sent: 0, day7Sent: 0 };
  const db = await getDb();
  if (!db) return result;
  try {
    await ensureEmailReminderTable();
    const nowIso = now.toISOString();
    const day3Cutoff = new Date(now.getTime() - EMAIL_REMINDER_DELAY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const day7Cutoff = new Date(now.getTime() - EMAIL_REMINDER_SECOND_DELAY_DAYS * 24 * 60 * 60 * 1000).toISOString();

    // Day-3 reminder: emailless accounts created >= 3 days ago with no day3 reminder yet
    const day3RowsRaw = await db.execute(sql`
      SELECT u.id
      FROM users u
      LEFT JOIN auth_email_identities aei ON aei."userId" = u.id
      LEFT JOIN email_verification_reminders r ON r.user_id = u.id
      WHERE u.email IS NULL
        AND aei.subject IS NULL
        AND u."createdAt" <= ${day3Cutoff}::timestamptz
        AND r.day3_sent_at IS NULL
      LIMIT 50
    `);
    const day3Rows = (Array.isArray(day3RowsRaw) ? day3RowsRaw : (day3RowsRaw as { rows?: unknown[] }).rows ?? []) as Array<{ id: number }>;

    for (const row of day3Rows) {
      await db.execute(sql`
        INSERT INTO email_verification_reminders (user_id, day3_sent_at, updated_at)
        VALUES (${row.id}, ${nowIso}::timestamp, ${nowIso}::timestamp)
        ON CONFLICT (user_id) DO UPDATE SET day3_sent_at = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
      `);
      const sent = await sendPushToUser(row.id, {
        title: "Protégez votre compte Kam Focus",
        body: "Ajoutez et confirmez votre email pour pouvoir vous reconnecter et récupérer vos créations après une déconnexion.",
        url: "/?action=verify-email",
        tag: "kf-email-reminder-d3",
        actions: [{ action: "verify-email", title: "Confirmer mon email" }],
        data: { type: "email_reminder", route: "/(tabs)/profile" },
      });
      if (sent.web + sent.expo > 0) result.day3Sent += 1;
    }

    // Day-7 second reminder if still unconfirmed
    const day7RowsRaw = await db.execute(sql`
      SELECT u.id
      FROM users u
      LEFT JOIN auth_email_identities aei ON aei."userId" = u.id
      INNER JOIN email_verification_reminders r ON r.user_id = u.id
      WHERE u.email IS NULL
        AND aei.subject IS NULL
        AND u."createdAt" <= ${day7Cutoff}::timestamptz
        AND r.day3_sent_at IS NOT NULL
        AND r.day7_sent_at IS NULL
      LIMIT 50
    `);
    const day7Rows = (Array.isArray(day7RowsRaw) ? day7RowsRaw : (day7RowsRaw as { rows?: unknown[] }).rows ?? []) as Array<{ id: number }>;

    for (const row of day7Rows) {
      await db.execute(sql`
        UPDATE email_verification_reminders
        SET day7_sent_at = ${nowIso}::timestamp, updated_at = ${nowIso}::timestamp
        WHERE user_id = ${row.id}
      `);
      const sent = await sendPushToUser(row.id, {
        title: "Rappel : confirmez votre email",
        body: "Votre compte Kam Focus n’a pas encore d’email confirmé. Ajoutez-le maintenant pour ne pas perdre l’accès après une déconnexion.",
        url: "/?action=verify-email",
        tag: "kf-email-reminder-d7",
        actions: [{ action: "verify-email", title: "Confirmer mon email" }],
        data: { type: "email_reminder", route: "/(tabs)/profile" },
      });
      if (sent.web + sent.expo > 0) result.day7Sent += 1;
    }
  } catch (error) {
    console.warn("[EmailReminder] run error:", error instanceof Error ? error.message.slice(0, 200) : "unknown");
  }
  return result;
}

export function startEmailReminderWorker(): void {
  if (reminderTimer) return;
  // First lightweight sweep 60s after boot, then every 6 hours.
  const initial = setTimeout(() => { void runEmailConfirmationReminders().catch(() => undefined); }, 60_000);
  initial.unref();
  reminderTimer = setInterval(() => { void runEmailConfirmationReminders().catch(() => undefined); }, 6 * 60 * 60_000);
  reminderTimer.unref();
}
