# Kam Focus

Self-hosted photo, video, and music app. Setup is in French, step by step, for a first install: [README-FR.md](README-FR.md).

What changed relative to the previous hosted build is in [CHANGELOG.md](CHANGELOG.md).

## Images

On GitHub, the PNG/JPG files live as base64 text in `binary-assets/`. Run `pnpm assets:restore` (or `node scripts/restore-binary-assets.mjs`) after cloning. The Dockerfile and EAS builds do it automatically.

<!-- Ilaaf: petite amélioration demandée par Abdoulaye Habib. -->
