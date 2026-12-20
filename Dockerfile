FROM node:22-bookworm-slim AS build

WORKDIR /app

RUN corepack enable \
  && corepack prepare pnpm@9.12.0 --activate

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

COPY . .
# Images are stored as base64 text in the repository (binary-assets/). Rebuild them first.
RUN node scripts/restore-binary-assets.mjs
# Public site URL, if Render provides it during the image build. The website still calls /api on its own host.
ARG EXPO_PUBLIC_APP_URL=""
ARG EXPO_PUBLIC_API_BASE_URL=""
ARG KAM_FOCUS_PUBLIC_ORIGIN=""
ENV EXPO_PUBLIC_APP_URL=$EXPO_PUBLIC_APP_URL
ENV EXPO_PUBLIC_API_BASE_URL=$EXPO_PUBLIC_API_BASE_URL
ENV KAM_FOCUS_PUBLIC_ORIGIN=$KAM_FOCUS_PUBLIC_ORIGIN
RUN pnpm build \
  && pnpm web:build \
  && pnpm prune --prod

FROM node:22-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web-dist ./web-dist
COPY --from=build /app/assets/video-characters ./assets/video-characters
COPY --from=build /app/assets/share ./assets/share
COPY --from=build /app/public/routes.json /app/public/robots.txt /app/public/sitemap.xml ./web-dist/
# Pages publiques SEO (HTML statique lisible par Google sans JavaScript) : recopiées après l’export Expo.
COPY --from=build /app/public/generateur-video-ia.html /app/public/generateur-photo-ia.html /app/public/generateur-musique-ia.html /app/public/faq.html /app/public/commander-pro.html /app/public/commander-pro.js /app/public/monetization-slot.js ./web-dist/

EXPOSE 3000
USER node
CMD ["node", "dist/index.mjs"]
