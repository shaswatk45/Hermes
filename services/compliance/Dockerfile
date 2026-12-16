FROM node:20-alpine
WORKDIR /app
COPY services/compliance/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/compliance/src ./src
EXPOSE 4003
CMD ["node", "src/index.js"]
