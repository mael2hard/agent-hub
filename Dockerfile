# Image autonome du hub : Node 22 + agent-browser + Chromium.
# Le conteneur isole les agents de votre machine : c'est le bon endroit pour activer ENABLE_SHELL.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4317

WORKDIR /app

# agent-browser et ses dépendances système (Chrome for Testing + bibliothèques)
RUN npm install -g agent-browser@0.43.0 \
 && agent-browser install --with-deps \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .
RUN npm run check

VOLUME ["/app/data", "/app/workspaces"]
EXPOSE 4317
CMD ["node", "server/index.js"]
