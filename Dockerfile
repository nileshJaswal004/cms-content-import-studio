FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

CMD ["node", "src/server.js"]
