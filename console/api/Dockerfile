# The Console API. Built from console/api alone: nothing of the customer API is in the image.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY scripts/check-database.sql ./scripts/check-database.sql
# The value travels with this build, independent of mutable server settings.
ARG CONSOLE_REVISION
RUN if [ -n "$CONSOLE_REVISION" ]; then \
      echo "$CONSOLE_REVISION" | grep -Eq '^[0-9a-f]{40}$' && printf '%s' "$CONSOLE_REVISION" > dist/console-revision; \
    fi
USER node
CMD ["node", "dist/index.js"]
