#!/bin/sh
# Spacefast build step: fetch the Cadence app from GitHub and build the
# Spacefast variant into public/.
set -e
REF="${CADENCE_REF:-claude/spacefast-backend}"
rm -rf .app && mkdir .app
curl -fsSL "https://codeload.github.com/parallax-labs-hq/cadence/tar.gz/refs/heads/$REF" | tar xz -C .app --strip-components=1
cd .app
npm ci --no-audit --no-fund
npm run build:spacefast
cd ..
rm -rf public && cp -r .app/spacefast/public public
# The store Worker's rules engine (and the generated rules module) come from
# the same checkout, so a deploy archive only needs sp/ and the config.
rm -rf engine && cp -r .app/spacefast/engine engine
rm -rf .app
ls public
