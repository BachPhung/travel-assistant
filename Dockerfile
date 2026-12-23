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
# On Lambda this extension turns each invocation into an HTTP request to the server and streams the
# response back; anywhere else nothing starts it
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Applied when the server starts, unless RUN_MIGRATIONS_ON_START is false (on Lambda)
COPY migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/lambda.js"]
