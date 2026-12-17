# One image runs everything: the server on $PORT, serving the built client and the API.
#   docker build -t resumelens .
#   docker run -p 8787:8787 -e GEMINI_API_KEY=... -e DATABASE_URL=... resumelens

# ---- build the client ----
FROM node:22-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY shared/ /app/shared/
COPY client/ ./
RUN npm run build

# ---- run the server ----
FROM node:22-slim
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY ai/package.json ai/package-lock.json ai/
RUN cd ai && npm ci --omit=dev
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev
COPY shared/ shared/
COPY ai/src/ ai/src/
COPY server/src/ server/src/
COPY --from=client /app/client/dist client/dist
USER node
WORKDIR /app/server
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# tsx runs the TypeScript directly; there is no separate build step for the server.
CMD ["node", "--import", "tsx", "src/index.ts"]
