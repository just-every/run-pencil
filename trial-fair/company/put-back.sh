#!/bin/bash
# Puts the played company's stand-ins back on a new machine. Run it from trial-fair/company after the repository is installed and built.
# It expects the repository at /root/run-pencil, Chrome at /usr/bin/google-chrome and Playwright at /opt/node-tools/node_modules/playwright.
set -e
here=$(cd "$(dirname "$0")" && pwd); repo=/root/run-pencil; rig=/root/rig
mkdir -p $rig /root/play && cp -r "$here"/. $rig/ && chmod +x $rig/start.sh $rig/bin/fern $rig/bin/dana $rig/bin/nb
# A certificate for the invented addresses, only for this machine.
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=signups.maplegrove.example.com" -keyout $rig/tls.key -out $rig/tls.crt 2>/dev/null
# The product's own rules for which question comes next, so that the invented people see the questions a page would show.
esbuild=$(ls -d $repo/node_modules/.pnpm/esbuild@*/node_modules/esbuild | tail -n 1)
"$esbuild/bin/esbuild" $rig/play/path.src.ts --bundle --platform=node --format=esm --loader:.json=json --outfile=$rig/play/path.mjs
# The built product, frozen so that later builds do not disturb a running play.
rm -rf $rig/build && mkdir -p $rig/build && cp -r $repo/dist $repo/migrations $repo/agent-surface.json $rig/build/
echo "ready $rig"
