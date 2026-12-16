FROM node:20-alpine
WORKDIR /app
COPY gateway/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY gateway/src ./src
EXPOSE 8080
CMD ["node", "src/index.js"]
