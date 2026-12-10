/**
 * Statistiques du tableau de bord Admin (lecture seule). Appelé uniquement par des procédures adminProcedure
 * (rôle admin + compte vérifié contrôlés côté serveur). Les jours sont regroupés à l’heure de N’Djamena.
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "../db";
import { mediaProxyPath, storageGetSignedUrl } from "../storage";

export const DASHBOARD_TIMEZONE = "Africa/Ndjamena";
const DB_UNAVAILABLE = "La base de données n’est pas disponible.";

export class AdminDashboardError extends Error {
  constructor(readonly kind: "unavailable" | "not_found", message: string) {
    super(message);
    this.name = "AdminDashboardError";
  }
}

type Row = Record<string, unknown>;

async function query<T extends Row = Row>(statement: SQL): Promise<T[]> {
  const db = await getDb();
  if (!db) throw new AdminDashboardError("unavailable", DB_UNAVAILABLE);
  const result = await db.execute(statement);
  return Array.from(result as unknown as Iterable<T>);
}

const num = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const str = (value: unknown): string | null => (value == null ? null : String(value));
const iso = (value: unknown): string | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** Jour local (N’Djamena) d’une colonne horodatée. */
const localDay = (column: SQL) => sql`to_char((${column} at time zone ${DASHBOARD_TIMEZONE})::date, 'YYYY-MM-DD')`;
const activeUser = sql`u."openId" not like 'deleted:%' and coalesce(u."loginMethod", '') <> 'deleted'`;

export type DashboardRange = 7 | 30 | 90 | 365;

/** Liste des jours (YYYY-MM-DD, heure de N’Djamena) de la période, du plus ancien au plus récent. */
export function dayKeys(days: number, now = new Date()): string[] {
  const offsetMs = 3600_000; // N’Djamena = UTC+1 toute l’année (pas d’heure d’été)
  const today = new Date(now.getTime() + offsetMs);
  const keys: string[] = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    keys.push(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - index)).toISOString().slice(0, 10));
  }
  return keys;
}

function fillSeries<K extends string>(days: number, rows: Row[], fields: K[]): Array<{ day: string } & Record<K, number>> {
  const byDay = new Map(rows.map((row) => [String(row.day), row]));
  return dayKeys(days).map((day) => {
    const row = byDay.get(day);
    const entry = { day } as { day: string } & Record<K, number>;
    for (const field of fields) (entry as Record<string, number>)[field] = num(row?.[field]);
    return entry;
  });
}

// ---------------------------------------------------------------- Vue d’ensemble

export async function getDashboardOverview() {
  const [row] = await query(sql`
    with
      au as (select u.* from users u where ${activeUser}),
      last_session as (select "userId", max("lastUsedAt") as at from auth_sessions group by "userId"),
      activity as (
        select au.id, greatest(au."lastSignedIn", ls.at) as at from au left join last_session ls on ls."userId" = au.id
      )
    select
      (select count(*) from au) as users_total,
      (select count(*) from au where role = 'admin') as admins,
      (select count(*) from users u where not (${activeUser})) as users_deleted,
      (select count(*) from au where "createdAt" >= date_trunc('day', now() at time zone ${DASHBOARD_TIMEZONE}) at time zone ${DASHBOARD_TIMEZONE}) as users_today,
      (select count(*) from au where "createdAt" >= now() - interval '7 days') as users_7d,
      (select count(*) from au where "createdAt" >= now() - interval '30 days') as users_30d,
      (select count(*) from activity where at >= now() - interval '1 day') as active_1d,
      (select count(*) from activity where at >= now() - interval '7 days') as active_7d,
      (select count(*) from activity where at >= now() - interval '30 days') as active_30d,
      (select count(*) from page_visits) as visits_total,
      (select count(*) from page_visits where "createdAt" >= date_trunc('day', now() at time zone ${DASHBOARD_TIMEZONE}) at time zone ${DASHBOARD_TIMEZONE}) as visits_today,
      (select count(distinct "visitorHash") from page_visits where "createdAt" >= date_trunc('day', now() at time zone ${DASHBOARD_TIMEZONE}) at time zone ${DASHBOARD_TIMEZONE}) as visitors_today,
      (select count(*) from page_visits where "createdAt" >= now() - interval '7 days') as visits_7d,
      (select count(*) from page_visits where "createdAt" >= now() - interval '30 days') as visits_30d,
      (select count(distinct country) from page_visits where country is not null) as countries,
      (select min("createdAt") from page_visits) as visits_since,
      (select count(*) from projects) as creations_total,
      (select count(*) from projects where kind = 'video') as videos,
      (select count(*) from projects where kind = 'image') as images,
      (select count(*) from projects where kind = 'music') as musics,
      (select count(*) from projects where status = 'completed') as completed,
      (select count(*) from projects where status = 'failed') as failed,
      (select count(*) from projects where status in ('queued', 'processing')) as in_progress,
      (select count(*) from projects where "createdAt" >= date_trunc('day', now() at time zone ${DASHBOARD_TIMEZONE}) at time zone ${DASHBOARD_TIMEZONE}) as creations_today,
      (select count(*) from projects where "createdAt" >= now() - interval '7 days') as creations_7d,
      (select count(distinct "userId") from projects) as creators,
      (select coalesce(sum("creditsSpent"), 0) from projects where status = 'completed') as credits_spent,
      (select coalesce(sum("amountCredits"), 0) from transactions where kind = 'credit') as credits_added,
      (select coalesce(sum("amountCredits"), 0) from transactions where kind = 'refund') as credits_refunded,
      (select coalesce(sum("balanceCredits"), 0) from wallets) as credits_balance,
      (select coalesce(sum("amountXaf"), 0) from airtel_payment_requests where status = 'approved') as revenue_airtel,
      (select coalesce(sum("amountXaf"), 0) from moov_payment_requests where status = 'approved') as revenue_moov,
      (select coalesce(round(sum("amountMicroUnits"::numeric * "rateFcfaPerUsdt" / 1000000)), 0) from crypto_payment_requests where status = 'approved') as revenue_crypto,
      (select count(*) from airtel_payment_requests where status in ('awaiting_quote', 'submitted'))
        + (select count(*) from moov_payment_requests where status = 'submitted')
        + (select count(*) from crypto_payment_requests where status = 'submitted') as payments_pending,
      (select count(*) from community_posts where "hiddenAt" is null) as posts
  `);
  const r = row ?? {};
  const completed = num(r.completed);
  const failed = num(r.failed);
  return {
    users: {
      total: num(r.users_total), admins: num(r.admins), deleted: num(r.users_deleted),
      newToday: num(r.users_today), new7d: num(r.users_7d), new30d: num(r.users_30d),
      active1d: num(r.active_1d), active7d: num(r.active_7d), active30d: num(r.active_30d),
    },
    visits: {
      total: num(r.visits_total), today: num(r.visits_today), visitorsToday: num(r.visitors_today),
      last7d: num(r.visits_7d), last30d: num(r.visits_30d), countries: num(r.countries), since: iso(r.visits_since),
    },
    creations: {
      total: num(r.creations_total), video: num(r.videos), image: num(r.images), music: num(r.musics),
      completed, failed, inProgress: num(r.in_progress), today: num(r.creations_today), last7d: num(r.creations_7d),
      creators: num(r.creators),
      failureRate: completed + failed > 0 ? Math.round((failed / (completed + failed)) * 1000) / 10 : 0,
    },
    credits: {
      spent: num(r.credits_spent), added: num(r.credits_added), refunded: num(r.credits_refunded), balance: num(r.credits_balance),
    },
    revenue: {
      airtelXaf: num(r.revenue_airtel), moovXaf: num(r.revenue_moov), cryptoXaf: num(r.revenue_crypto),
      totalXaf: num(r.revenue_airtel) + num(r.revenue_moov) + num(r.revenue_crypto),
      pendingPayments: num(r.payments_pending),
    },
    posts: num(r.posts),
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- Utilisateurs

export type UserSort = "recent" | "active" | "creations" | "credits";

export async function listDashboardUsers(input: { search?: string; sort?: UserSort; limit?: number; offset?: number; includeDeleted?: boolean }) {
  const limit = Math.max(1, Math.min(100, Math.trunc(input.limit ?? 30)));
  const offset = Math.max(0, Math.min(100_000, Math.trunc(input.offset ?? 0)));
  const search = (input.search ?? "").trim().slice(0, 80);
  const filters: SQL[] = [];
  if (!input.includeDeleted) filters.push(activeUser);
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const idMatch = /^#?\d{1,12}$/.test(search) ? sql` or u.id = ${Number(search.replace("#", ""))}` : sql``;
    filters.push(sql`(u.name ilike ${like} or u.email ilike ${like} or u.phone ilike ${like} or ei."verifiedEmail" ilike ${like}${idMatch})`);
  }
  const where = filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``;
  const order = input.sort === "active" ? sql`last_active desc nulls last, u.id desc`
    : input.sort === "creations" ? sql`creations desc, u.id desc`
      : input.sort === "credits" ? sql`balance desc, u.id desc`
        : sql`u."createdAt" desc, u.id desc`;
  const rows = await query(sql`
    select u.id, u.name, u.email, u.phone, u.role, u."loginMethod", u."openId", u."createdAt", u."lastSignedIn",
      ei."verifiedEmail", up."avatarKey",
      coalesce(w."balanceCredits", 0) as balance,
      greatest(u."lastSignedIn", s.last_used, v.last_visit) as last_active,
      coalesce(p.creations, 0) as creations, coalesce(p.videos, 0) as videos, coalesce(p.images, 0) as images, coalesce(p.musics, 0) as musics,
      coalesce(p.spent, 0) as spent, coalesce(pk.passkeys, 0) as passkeys,
      v.country, v.city,
      count(*) over () as total_count
    from users u
    left join auth_email_identities ei on ei."userId" = u.id
    left join user_profiles up on up."userId" = u.id
    left join wallets w on w."userId" = u.id
    left join lateral (select max("lastUsedAt") as last_used from auth_sessions where "userId" = u.id) s on true
    left join lateral (
      select max("createdAt") over () as last_visit, country, city from page_visits
      where "userId" = u.id order by "createdAt" desc limit 1
    ) v on true
    left join lateral (
      select count(*) as creations,
        count(*) filter (where kind = 'video') as videos,
        count(*) filter (where kind = 'image') as images,
        count(*) filter (where kind = 'music') as musics,
        coalesce(sum("creditsSpent") filter (where status = 'completed'), 0) as spent
      from projects where "userId" = u.id
    ) p on true
    left join lateral (select count(*) as passkeys from auth_passkeys where "userId" = u.id) pk on true
    ${where}
    order by ${order}
    limit ${limit} offset ${offset}
  `);
  return {
    total: num(rows[0]?.total_count),
    users: rows.map((row) => ({
      id: num(row.id),
      name: str(row.name),
      email: str(row.email) ?? str(row.verifiedEmail),
      phone: str(row.phone),
      role: str(row.role) ?? "user",
      loginMethod: str(row.loginMethod),
      deleted: String(row.openId ?? "").startsWith("deleted:") || row.loginMethod === "deleted",
      avatarUrl: row.avatarKey ? mediaProxyPath(String(row.avatarKey)) : null,
      createdAt: iso(row.createdAt),
      lastActive: iso(row.last_active),
      balance: num(row.balance),
      creations: num(row.creations), videos: num(row.videos), images: num(row.images), musics: num(row.musics),
      creditsSpent: num(row.spent),
      passkeys: num(row.passkeys),
      country: str(row.country),
      city: str(row.city),
    })),
  };
}

/** Moyen de connexion lisible (français). */
export function describeLoginMethod(method: string | null, passkeys: number, openId = ""): string {
  const base = method === "supabase-email" ? "Email"
    : method === "supabase-oauth" ? "Google / Facebook"
      : method === "passkey" ? "Passkey"
        : method === "deleted" ? "Compte supprimé"
          : method === "guest" ? "Invité"
            : method ? method : openId.startsWith("supabase_") ? "Google / Facebook" : "Inconnu";
  return passkeys > 0 && method !== "passkey" ? `${base} + Passkey` : base;
}

export async function getDashboardUser(userId: number) {
  const [user] = await query(sql`
    select u.id, u.name, u.email, u.phone, u.role, u."loginMethod", u."openId", u."createdAt", u."updatedAt", u."lastSignedIn",
      ei."verifiedEmail", ei."verifiedAt", up."avatarKey", up."pendingEmail",
      coalesce(w."balanceCredits", 0) as balance,
      (select max("lastUsedAt") from auth_sessions where "userId" = u.id) as last_session,
      (select count(*) from auth_sessions where "userId" = u.id and "revokedAt" is null and "refreshExpiresAt" > now()) as open_sessions,
      (select count(*) from auth_passkeys where "userId" = u.id) as passkeys,
      (select count(*) from page_visits where "userId" = u.id) as visits
    from users u
    left join auth_email_identities ei on ei."userId" = u.id
    left join user_profiles up on up."userId" = u.id
    left join wallets w on w."userId" = u.id
    where u.id = ${userId}
  `);
  if (!user) throw new AdminDashboardError("not_found", "Ce compte n’existe pas.");
  const [creationTotals, creations, transactions, visits, payments] = await Promise.all([
    query(sql`select kind, status, count(*) as count, coalesce(sum("creditsSpent"), 0) as credits from projects where "userId" = ${userId} group by kind, status`),
    query(sql`
      select p.id, p.kind, p.status, p.title, left(p.prompt, 240) as prompt, p.model, p."creditsSpent", p."createdAt", p."mediaKey" is not null as has_media,
        left(j."lastError", 160) as last_error
      from projects p left join lateral (select "lastError" from generation_jobs where "projectId" = p.id order by "createdAt" desc limit 1) j on true
      where p."userId" = ${userId} order by p."createdAt" desc limit 30`),
    query(sql`select id, kind, "amountCredits", left(metadata, 200) as metadata, "createdAt" from transactions where "userId" = ${userId} order by "createdAt" desc limit 30`),
    query(sql`select "createdAt", path, country, region, city, "deviceType", browser, os from page_visits where "userId" = ${userId} order by "createdAt" desc limit 30`),
    query(sql`
      select 'Airtel' as operator, status::text, "amountXaf" as amount, "createdAt" from airtel_payment_requests where "userId" = ${userId}
      union all select 'Moov', status::text, "amountXaf", "createdAt" from moov_payment_requests where "userId" = ${userId}
      union all select 'USDT', status::text, round("amountMicroUnits"::numeric * "rateFcfaPerUsdt" / 1000000), "createdAt" from crypto_payment_requests where "userId" = ${userId}
      order by "createdAt" desc limit 30`),
  ]);
  const passkeys = num(user.passkeys);
  const lastVisit = visits[0];
  return {
    id: num(user.id),
    name: str(user.name),
    email: str(user.email) ?? str(user.verifiedEmail),
    emailVerified: Boolean(user.verifiedEmail),
    pendingEmail: str(user.pendingEmail),
    phone: str(user.phone),
    role: str(user.role) ?? "user",
    loginMethod: describeLoginMethod(str(user.loginMethod), passkeys, String(user.openId ?? "")),
    deleted: String(user.openId ?? "").startsWith("deleted:") || user.loginMethod === "deleted",
    avatarUrl: user.avatarKey ? mediaProxyPath(String(user.avatarKey)) : null,
    createdAt: iso(user.createdAt),
    lastSignedIn: iso(user.lastSignedIn),
    lastSession: iso(user.last_session),
    openSessions: num(user.open_sessions),
    passkeys,
    balance: num(user.balance),
    visits: num(user.visits),
    country: str(lastVisit?.country),
    city: str(lastVisit?.city),
    creationTotals: creationTotals.map((row) => ({ kind: String(row.kind), status: String(row.status), count: num(row.count), credits: num(row.credits) })),
    creations: creations.map((row) => ({
      id: String(row.id), kind: String(row.kind), status: String(row.status), title: str(row.title), prompt: str(row.prompt), model: str(row.model),
      creditsSpent: num(row.creditsSpent), createdAt: iso(row.createdAt), hasMedia: Boolean(row.has_media), lastError: str(row.last_error),
    })),
    transactions: transactions.map((row) => {
      let label: string | null = null;
      try {
        const meta = row.metadata ? JSON.parse(String(row.metadata)) as Record<string, unknown> : {};
        label = typeof meta.reason === "string" ? meta.reason : typeof meta.type === "string" ? meta.type : typeof meta.model === "string" ? meta.model : null;
      } catch { label = null; }
      return { id: num(row.id), kind: String(row.kind), amount: num(row.amountCredits), label, createdAt: iso(row.createdAt) };
    }),
    recentVisits: visits.map((row) => ({
      createdAt: iso(row.createdAt), path: String(row.path), country: str(row.country), region: str(row.region), city: str(row.city),
      deviceType: str(row.deviceType), browser: str(row.browser), os: str(row.os),
    })),
    payments: payments.map((row) => ({ operator: String(row.operator), status: String(row.status), amountXaf: num(row.amount), createdAt: iso(row.createdAt) })),
  };
}

// ---------------------------------------------------------------- Visites

export async function getDashboardVisits(days: DashboardRange) {
  const since = sql`now() - make_interval(days => ${days})`;
  const [series, countries, cities, pages, devices, browsers, systems, referrers, recent, totals] = await Promise.all([
    query(sql`select ${localDay(sql`"createdAt"`)} as day, count(*) as visits, count(distinct "visitorHash") as visitors
      from page_visits where "createdAt" >= ${since} group by 1`),
    query(sql`select country, count(*) as visits, count(distinct "visitorHash") as visitors from page_visits
      where "createdAt" >= ${since} group by country order by visits desc limit 20`),
    query(sql`select country, city, region, count(*) as visits, max("createdAt") as last_at from page_visits
      where "createdAt" >= ${since} and city is not null group by country, city, region order by visits desc limit 20`),
    query(sql`select path, count(*) as visits from page_visits where "createdAt" >= ${since} group by path order by visits desc limit 15`),
    query(sql`select coalesce("deviceType", 'inconnu') as label, count(*) as visits from page_visits where "createdAt" >= ${since} group by 1 order by visits desc`),
    query(sql`select coalesce(browser, 'inconnu') as label, count(*) as visits from page_visits where "createdAt" >= ${since} group by 1 order by visits desc limit 8`),
    query(sql`select coalesce(os, 'inconnu') as label, count(*) as visits from page_visits where "createdAt" >= ${since} group by 1 order by visits desc limit 8`),
    query(sql`select coalesce("referrerHost", 'Accès direct') as label, count(*) as visits from page_visits where "createdAt" >= ${since} group by 1 order by visits desc limit 10`),
    query(sql`select v.id, v."createdAt", v.path, v.country, v.region, v.city, v."deviceType", v.browser, v.os, v."referrerHost", v."userId", v."visitorHash", u.name
      from page_visits v left join users u on u.id = v."userId" order by v."createdAt" desc limit 60`),
    query(sql`select count(*) as visits, count(distinct ("visitorHash", ${localDay(sql`"createdAt"`)})) as visitors,
      count(distinct "userId") as members, count(*) filter (where "userId" is null) as anonymous, min("createdAt") as since
      from page_visits where "createdAt" >= ${since}`),
  ]);
  const label = (rows: Row[]) => rows.map((row) => ({ label: String(row.label), visits: num(row.visits) }));
  const t = totals[0] ?? {};
  return {
    days,
    totals: { visits: num(t.visits), visitors: num(t.visitors), members: num(t.members), anonymous: num(t.anonymous), since: iso(t.since) },
    series: fillSeries(days, series, ["visits", "visitors"]),
    countries: countries.map((row) => ({ country: str(row.country), visits: num(row.visits), visitors: num(row.visitors) })),
    cities: cities.map((row) => ({ country: str(row.country), city: String(row.city), region: str(row.region), visits: num(row.visits), lastAt: iso(row.last_at) })),
    pages: pages.map((row) => ({ path: String(row.path), visits: num(row.visits) })),
    devices: label(devices),
    browsers: label(browsers),
    systems: label(systems),
    referrers: label(referrers),
    recent: recent.map((row) => ({
      id: num(row.id), createdAt: iso(row.createdAt), path: String(row.path), country: str(row.country), region: str(row.region), city: str(row.city),
      deviceType: str(row.deviceType), browser: str(row.browser), os: str(row.os), referrer: str(row.referrerHost),
      userId: row.userId == null ? null : num(row.userId), userName: str(row.name), visitor: String(row.visitorHash ?? "").slice(0, 6),
    })),
  };
}

// ---------------------------------------------------------------- Créations

export async function getDashboardCreations(input: { days: DashboardRange; kind?: "image" | "video" | "music"; status?: "completed" | "failed" | "in_progress" }) {
  const since = sql`now() - make_interval(days => ${input.days})`;
  const filters: SQL[] = [];
  if (input.kind) filters.push(sql`p.kind = ${input.kind}`);
  if (input.status === "in_progress") filters.push(sql`p.status in ('queued', 'processing')`);
  else if (input.status) filters.push(sql`p.status = ${input.status}`);
  const where = filters.length ? sql`where ${sql.join(filters, sql` and `)}` : sql``;
  const [byKind, series, recent, top, periods] = await Promise.all([
    query(sql`select kind, count(*) as total,
        count(*) filter (where status = 'completed') as completed,
        count(*) filter (where status = 'failed') as failed,
        count(*) filter (where status in ('queued', 'processing')) as in_progress,
        coalesce(sum("creditsSpent") filter (where status = 'completed'), 0) as credits
      from projects where "createdAt" >= ${since} group by kind`),
    query(sql`select ${localDay(sql`"createdAt"`)} as day,
        count(*) filter (where kind = 'video') as video, count(*) filter (where kind = 'image') as image,
        count(*) filter (where kind = 'music') as music, count(*) filter (where status = 'failed') as failed
      from projects where "createdAt" >= ${since} group by 1`),
    query(sql`select p.id, p."userId", u.name, u.email, p.kind, p.status, p.title, left(p.prompt, 200) as prompt, p.model, p.provider,
        p."creditsSpent", p."createdAt", p."updatedAt", p."mediaKey" is not null as has_media, left(j."lastError", 160) as last_error
      from projects p left join users u on u.id = p."userId"
      left join lateral (select "lastError" from generation_jobs where "projectId" = p.id order by "createdAt" desc limit 1) j on true
      ${where} order by p."createdAt" desc limit 60`),
    query(sql`select p."userId", u.name, count(*) as total,
        count(*) filter (where p.kind = 'video') as video, count(*) filter (where p.kind = 'image') as image,
        count(*) filter (where p.kind = 'music') as music, count(*) filter (where p.status = 'failed') as failed,
        coalesce(sum(p."creditsSpent") filter (where p.status = 'completed'), 0) as credits, max(p."createdAt") as last_at
      from projects p left join users u on u.id = p."userId"
      where p."createdAt" >= ${since} group by p."userId", u.name order by total desc, credits desc limit 15`),
    query(sql`select kind,
        count(*) filter (where "createdAt" >= date_trunc('day', now() at time zone ${DASHBOARD_TIMEZONE}) at time zone ${DASHBOARD_TIMEZONE}) as today,
        count(*) filter (where "createdAt" >= now() - interval '7 days') as week,
        count(*) filter (where "createdAt" >= now() - interval '30 days') as month,
        count(*) as all_time
      from projects group by kind`),
  ]);
  return {
    days: input.days,
    byKind: byKind.map((row) => ({ kind: String(row.kind), total: num(row.total), completed: num(row.completed), failed: num(row.failed), inProgress: num(row.in_progress), credits: num(row.credits) })),
    periods: periods.map((row) => ({ kind: String(row.kind), today: num(row.today), week: num(row.week), month: num(row.month), allTime: num(row.all_time) })),
    series: fillSeries(input.days, series, ["video", "image", "music", "failed"]),
    recent: recent.map((row) => ({
      id: String(row.id), userId: num(row.userId), userName: str(row.name), userEmail: str(row.email), kind: String(row.kind), status: String(row.status),
      title: str(row.title), prompt: str(row.prompt), model: str(row.model), provider: str(row.provider), creditsSpent: num(row.creditsSpent),
      createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), hasMedia: Boolean(row.has_media), lastError: str(row.last_error),
    })),
    topCreators: top.map((row) => ({
      userId: num(row.userId), name: str(row.name), total: num(row.total), video: num(row.video), image: num(row.image), music: num(row.music),
      failed: num(row.failed), credits: num(row.credits), lastAt: iso(row.last_at),
    })),
  };
}

/** Lien signé (temporaire) vers le fichier d’une création, pour l’Admin. */
export async function getCreationMediaUrl(projectId: string): Promise<{ url: string; kind: string }> {
  const [row] = await query(sql`select "mediaKey", kind from projects where id = ${projectId}`);
  if (!row?.mediaKey) throw new AdminDashboardError("not_found", "Aucun fichier pour cette création.");
  return { url: await storageGetSignedUrl(String(row.mediaKey)), kind: String(row.kind) };
}

// ---------------------------------------------------------------- Évolution

export async function getDashboardEvolution(days: DashboardRange) {
  const since = sql`now() - make_interval(days => ${days})`;
  const [users, visits, creations, credits, revenue, base] = await Promise.all([
    query(sql`select ${localDay(sql`u."createdAt"`)} as day, count(*) as users from users u where u."createdAt" >= ${since} and ${activeUser} group by 1`),
    query(sql`select ${localDay(sql`"createdAt"`)} as day, count(*) as visits, count(distinct "visitorHash") as visitors from page_visits where "createdAt" >= ${since} group by 1`),
    query(sql`select ${localDay(sql`"createdAt"`)} as day, count(*) filter (where status = 'completed') as completed,
      count(*) filter (where status = 'failed') as failed, coalesce(sum("creditsSpent") filter (where status = 'completed'), 0) as spent
      from projects where "createdAt" >= ${since} group by 1`),
    query(sql`select ${localDay(sql`"createdAt"`)} as day, coalesce(sum("amountCredits"), 0) as added from transactions
      where kind = 'credit' and "createdAt" >= ${since} group by 1`),
    query(sql`select day, sum(amount) as revenue from (
        select ${localDay(sql`coalesce("reviewedAt", "createdAt")`)} as day, "amountXaf" as amount from airtel_payment_requests where status = 'approved' and coalesce("reviewedAt", "createdAt") >= ${since}
        union all select ${localDay(sql`coalesce("reviewedAt", "createdAt")`)}, "amountXaf" from moov_payment_requests where status = 'approved' and coalesce("reviewedAt", "createdAt") >= ${since}
        union all select ${localDay(sql`coalesce("reviewedAt", "createdAt")`)}, round("amountMicroUnits"::numeric * "rateFcfaPerUsdt" / 1000000) from crypto_payment_requests where status = 'approved' and coalesce("reviewedAt", "createdAt") >= ${since}
      ) x group by day`),
    query(sql`select count(*) as users_before from users u where u."createdAt" < ${since} and ${activeUser}`),
  ]);
  const merged = new Map<string, Row>();
  for (const rows of [users, visits, creations, credits, revenue]) {
    for (const row of rows) merged.set(String(row.day), { ...(merged.get(String(row.day)) ?? {}), ...row });
  }
  const series = fillSeries(days, [...merged.values()], ["users", "visits", "visitors", "completed", "failed", "spent", "added", "revenue"]);
  let cumulative = num(base[0]?.users_before);
  const withTotals = series.map((entry) => {
    cumulative += entry.users;
    const finished = entry.completed + entry.failed;
    return { ...entry, totalUsers: cumulative, failureRate: finished ? Math.round((entry.failed / finished) * 1000) / 10 : 0 };
  });
  const sum = (field: keyof (typeof withTotals)[number]) => withTotals.reduce((total, entry) => total + num(entry[field]), 0);
  const half = Math.floor(withTotals.length / 2);
  const growth = (field: "users" | "visits" | "completed" | "revenue") => {
    const first = withTotals.slice(0, half).reduce((total, entry) => total + entry[field], 0);
    const second = withTotals.slice(half).reduce((total, entry) => total + entry[field], 0);
    return first === 0 ? (second > 0 ? null : 0) : Math.round(((second - first) / first) * 1000) / 10;
  };
  return {
    days,
    series: withTotals,
    totals: {
      users: sum("users"), visits: sum("visits"), completed: sum("completed"), failed: sum("failed"),
      spent: sum("spent"), added: sum("added"), revenue: sum("revenue"),
    },
    growth: { users: growth("users"), visits: growth("visits"), creations: growth("completed"), revenue: growth("revenue") },
  };
}
