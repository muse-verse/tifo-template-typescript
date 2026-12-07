# syntax=docker/dockerfile:1
# SPDX-License-Identifier: MIT-0
FROM node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS build
WORKDIR /app
COPY .npmrc package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.json ./
COPY src/ src/
RUN npm run build

FROM node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS dependencies
WORKDIR /app
COPY .npmrc package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

FROM node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c
ARG VERSION=0.0.0-dev
ENV NODE_ENV=production SERVICE_VERSION=$VERSION
WORKDIR /app
COPY package.json ./
COPY --from=build /app/dist/ dist/
COPY --from=dependencies /app/node_modules/ node_modules/
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["node", "--enable-source-maps", "dist/main.js"]
