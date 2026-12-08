# Changelog

## Self-hosted release

The previous host was Manus. It supplied the process, the MySQL `DATABASE_URL`, and the Forge gateway (`BUILT_IN_FORGE_API_URL` / `BUILT_IN_FORGE_API_KEY`, default host `forge.manus.im`). This release removes those runtime dependencies.

| What Manus / Forge provided | Replacement |
| --- | --- |
| Hosting and the published `*.manus.space` origin | Your process: Termux, Docker, or Render (`render.yaml`). Public origin from `EXPO_PUBLIC_APP_URL` / `KAM_FOCUS_PUBLIC_ORIGIN`. |
| MySQL via `DATABASE_URL` and `mysql2` | Supabase Postgres, Drizzle `postgres-js` (`prepare: false` for the transaction pooler). Paste `supabase/migrations/20261206120000_init.sql`. |
| Forge object storage and the `/manus-storage` proxy | Private Supabase Storage bucket `media`, server-only `SUPABASE_SERVICE_ROLE_KEY`, app paths under `/media`. |
| Forge chat completions (`llm.ts`) | Gemini `generateContent` with `GEMINI_API_KEY` (default model `gemini-2.5-flash`, override `GEMINI_TEXT_MODEL`). |
| Forge image generation | Gemini image model (`GEMINI_IMAGE_MODEL`, default `gemini-2.5-flash-image`). In-app photo create/edit now uses Hugging Face Inference Providers (`HF_TOKEN`). |
| Forge Whisper transcription | Gemini audio transcription (`GEMINI_TRANSCRIBE_MODEL`). |
| Forge data API and owner heartbeat | Removed. Owner alerts are logged, and optionally POSTed to `NOTIFICATION_WEBHOOK_URL`. |
| Manus OAuth, project id, and preview iframe bridge | Removed. Sign-in stays Supabase email auth. The project URL and ref come from `EXPO_PUBLIC_SUPABASE_URL`, not a hard-coded project. |
| Cookie names and deep link scheme that contained the host name | `kam_focus_session` cookies and the `kamfocus://` scheme. Android package `app.kamfocus.mobile`. |
| Native esbuild, which fails on Termux | `scripts/build-server.mjs` falls back to esbuild-wasm. |

Video generation is unchanged: Gemini Omni Flash `gemini-omni-1.2-flash`, 8–15 s segments, 360p then a 720p fallback. One credit is still 1 FCFA. Those defaults are also seeded in `app_settings`.
