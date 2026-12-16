# Build context is the repo root (see docker-compose.yml) so we can copy the
# shared infrastructure library alongside this service's own source.
FROM node:20-alpine
WORKDIR /app
COPY services/shipment/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/shipment/src ./src
EXPOSE 4001
CMD ["node", "src/index.js"]
