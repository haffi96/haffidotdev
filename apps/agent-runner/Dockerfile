FROM node:24-trixie-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends bash ca-certificates git ripgrep \
	&& rm -rf /var/lib/apt/lists/*

# The baseline x64 binary runs on every x64 CPU. Pin the version: the model list and the
# JSON event format can change between releases, and src/sandbox.ts parses those events.
RUN npm install --global --ignore-scripts opencode-linux-x64-baseline@1.19.6 \
	&& ln -s /usr/local/lib/node_modules/opencode-linux-x64-baseline/bin/opencode /usr/local/bin/opencode

# pnpm for repos that use it (the sandbox can't download it at run time).
RUN npm install --global pnpm@9.15.4

# Helper that @cloudflare/sandbox (Files) runs inside the container.
# Keep this tag equal to the installed @cloudflare/sandbox version.
COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim

# Adds OpenCode Go models that are newer than the pinned OpenCode release.
COPY container/opencode.json /etc/opencode/opencode.json

WORKDIR /workspace
# Keep the container running between requests.
CMD ["sleep", "infinity"]
