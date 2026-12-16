FROM node:20-alpine
WORKDIR /app
COPY services/tracking/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/tracking/src ./src
EXPOSE 4006
CMD ["node", "src/index.js"]
