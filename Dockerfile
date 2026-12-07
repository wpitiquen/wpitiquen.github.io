FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
COPY server.js ./
# Data (content, uploads, password hash) lives on a mounted volume, never in the image.
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data HOST=0.0.0.0 PORT=8080 TRUST_PROXY=1
USER node
EXPOSE 8080
CMD ["node", "server.js"]
