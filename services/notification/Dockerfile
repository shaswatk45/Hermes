FROM node:20-alpine
WORKDIR /app
COPY services/notification/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/notification/src ./src
EXPOSE 4007
CMD ["node", "src/index.js"]
