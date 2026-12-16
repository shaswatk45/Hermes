FROM node:20-alpine
WORKDIR /app
COPY services/booking/package.json ./
RUN npm install --omit=dev
COPY shared/lib ./lib
COPY services/booking/src ./src
EXPOSE 4002
CMD ["node", "src/index.js"]
