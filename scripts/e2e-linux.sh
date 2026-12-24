#!/usr/bin/env bash
# The real-writer browser tests in the browser CI uses: WebKit from Playwright's Linux image, where
# this machine's own WebKit is the Mac build. The app and the writer still run here.
#
#   pnpm test:e2e:linux                        every test
#   pnpm test:e2e:linux e2e/motion.spec.ts     anything `playwright test` takes
set -euo pipefail

cd "$(dirname "$0")/../apps/desktop"

if ! docker info >/dev/null 2>&1; then
  echo "Docker isn't running, and the Linux browser runs in it. Start Docker and try again." >&2
  exit 1
fi

VERSION=$(pnpm exec playwright --version | awk '{print $NF}')
CONTAINER=$(docker run -d --rm --ipc=host -p 127.0.0.1::3999 \
  "mcr.microsoft.com/playwright:v$VERSION-noble" \
  npx -y "playwright@$VERSION" run-server --port 3999 --host 0.0.0.0)
trap 'docker stop "$CONTAINER" >/dev/null' EXIT

isListening() { [[ $(docker logs "$CONTAINER" 2>&1) == *Listening* ]]; }
for _ in $(seq 60); do
  isListening && break
  sleep 1
done
if ! isListening; then
  echo "The Linux browser didn't start within a minute. Its log:" >&2
  docker logs "$CONTAINER" >&2
  exit 1
fi

ADDRESS=$(docker port "$CONTAINER" 3999/tcp | head -1)
PW_TEST_CONNECT_WS_ENDPOINT="ws://$ADDRESS/" PW_TEST_CONNECT_EXPOSE_NETWORK='<loopback>' \
  pnpm exec playwright test --config playwright.bridge.config.ts "$@"
