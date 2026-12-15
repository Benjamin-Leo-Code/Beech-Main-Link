# Built locally by the Home Assistant Supervisor from this folder. Just the server (plain JavaScript):
# the pages are Beech Cottage's and Worksite's.
FROM node:22-alpine
# (qpdf unlocks the Inbox's password-protected PDFs)
RUN apk add --no-cache qpdf
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
CMD ["node", "server/index.js"]
