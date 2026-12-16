FROM node:20-alpine
WORKDIR /app
COPY services/finance/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/finance/src ./src
EXPOSE 4005
CMD ["node", "src/index.js"]
