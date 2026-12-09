import { getSupabaseAuthClient } from "@/lib/supabase-auth";

export type SignInIdentity = { method: "google" | "facebook" | "email"; picture: string | null };

/** Best effort: how the person signed in and the Google picture, read from the Supabase session. */
export async function readSignInIdentity(): Promise<SignInIdentity> {
  try {
    const client = await getSupabaseAuthClient();
    const { data } = await client.auth.getUser();
    const user = data.user;
    if (!user) return { method: "email", picture: null };
    const providers = new Set<string>([
      String(user.app_metadata?.provider ?? ""),
      ...(user.identities ?? []).map((identity) => identity.provider),
    ]);
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const picture = [meta.avatar_url, meta.picture].find((value): value is string => typeof value === "string" && /^https:\/\//.test(value)) ?? null;
    return { method: providers.has("google") ? "google" : providers.has("facebook") ? "facebook" : "email", picture };
  } catch {
    return { method: "email", picture: null };
  }
}
