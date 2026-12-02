FROM node:20-alpine
RUN apk add --no-cache openssl vips-dev
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate
COPY . .
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
# no migration history yet: db push syncs the schema (additive) before start
CMD ["sh", "-c", "npx prisma db push --skip-generate && node index.js"]
