FROM node:22-alpine
WORKDIR /app
COPY contractor-portal/server.js ./server.js
COPY contractor-portal/public ./public
ENV PORT=8787
ENV CONTRACTOR_PORTAL_BIND=0.0.0.0
ENV CONTRACTOR_PORTAL_BEHIND_HTTPS_PROXY=true
ENV CONTRACTOR_PORTAL_DATA=/data/contractor-records.json
RUN mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 8787
CMD ["node","server.js"]
