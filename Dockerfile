# Stage 1: build
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json .npmrc ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: run
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
# RDS CA bundle, so Postgres SSL can verify the server certificate
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /certs/rds-global-bundle.pem
RUN chmod 644 /certs/rds-global-bundle.pem
ENV NODE_EXTRA_CA_CERTS=/certs/rds-global-bundle.pem
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# db-migrate migrations, applied by runMigrations() when the API or worker starts
COPY migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]