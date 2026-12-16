FROM node:20-alpine
WORKDIR /app
COPY services/documentation/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/documentation/src ./src
EXPOSE 4004
CMD ["node", "src/index.js"]
