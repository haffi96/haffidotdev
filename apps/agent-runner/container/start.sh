#!/bin/sh
set -eu

# The Durable Object restores /data from R2 first, then creates this marker. Waiting keeps
# OpenCode from opening (and creating) its database before the restored copy is in place.
while [ ! -e /tmp/opencode-ready ]; do
  sleep 0.2
done

mkdir -p "$HOME" /data/workspace
cd /data/workspace

exec opencode serve --hostname 0.0.0.0 --port 4096
