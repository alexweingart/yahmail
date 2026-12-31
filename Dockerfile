FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json build-mail.cjs ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY api ./api
COPY lib ./lib
COPY public/provider.js ./public/provider.js
COPY public/theme ./public/theme
COPY hosting ./hosting
ENV NODE_ENV=production AUTH_MODE=paired MAIL_MODE=demo YAHMAIL_DATA=/data YAHMAIL_BIND=0.0.0.0 PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# server.js prepares the mounted directory and drops to uid/gid 1000 before listening.
CMD ["node","hosting/server.js"]
