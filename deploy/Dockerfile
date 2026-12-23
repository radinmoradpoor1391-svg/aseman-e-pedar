FROM node:22-alpine

WORKDIR /app
COPY . .
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3050
ENV TRUST_PROXY=true
ENV DATA_DIR=/app/data

EXPOSE 3050
CMD ["node", "server/index.js"]
