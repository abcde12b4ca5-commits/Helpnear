# Streams live logs of the Cloudflare Worker and of the Pages Functions as JSON lines on stdout (Alloy then collects and masks them).
# Wrangler version = the one in the project's package-lock.json.
FROM node:22-alpine
RUN npm install -g wrangler@4.158.0 && npm cache clean --force
COPY tail.sh /usr/local/bin/tail.sh
RUN chmod 0555 /usr/local/bin/tail.sh
USER node
ENV HOME=/home/node WRANGLER_SEND_METRICS=false CI=true
ENTRYPOINT ["/usr/local/bin/tail.sh"]
