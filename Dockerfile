# The result is JavaScript only, so it is built once, on the builder's own platform, for every platform.
FROM --platform=$BUILDPLATFORM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && ! find node_modules -name "*.node" | grep . && mkdir /empty

FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/nevzatcirak/mostlyme
ENV NODE_ENV=production DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build --chown=node:node /empty /data
USER node
VOLUME /data
EXPOSE 3000 3001
HEALTHCHECK CMD ["node", "-e", "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/server/main.js"]
