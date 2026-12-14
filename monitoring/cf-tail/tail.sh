#!/bin/sh
# One tail per source; each restarts by itself after 5 seconds if it drops (Cloudflare closes tail sessions now and then).
# Note: `wrangler tail` is a LIVE stream with sampling under heavy traffic and it only sees requests made while it is connected.
loop() { while true; do "$@" || true; echo "{\"level\":\"warn\",\"source\":\"cf-tail\",\"message\":\"tail ended, reconnecting in 5s\"}"; sleep 5; done; }
loop wrangler tail "$WORKER_NAME" --format json &
loop wrangler pages deployment tail --project-name "$PAGES_PROJECT" --environment production --format json &
wait
