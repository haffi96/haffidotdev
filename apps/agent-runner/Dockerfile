# sandbox-shim is the helper that @cloudflare/sandbox (DirectoryBackup) runs inside the container.
# Keep this tag equal to the installed @cloudflare/sandbox version.
ARG SANDBOX_TOOLS_IMAGE=docker.io/cloudflare/sandbox:1.0.3
FROM ${SANDBOX_TOOLS_IMAGE} AS sandbox-tools

# Official OpenCode image (Alpine). `opencode serve` runs the API and the bundled web UI.
# Pin the version and bump it deliberately.
FROM ghcr.io/anomalyco/opencode:2.6.6

# Tools for the agent's shell, plus sqlite3 for consistent database backups and tini as init.
RUN apk add --no-cache \
      bash \
      ca-certificates \
      curl \
      git \
      github-cli \
      jq \
      nodejs \
      npm \
      openssh-client \
      python3 \
      ripgrep \
      sqlite \
      tini \
    && npm install --global pnpm@9.15.4

# uv (static binaries). Alpine's python3 is 3.14, which uv uses by default; a project that
# pins another version gets it downloaded outside /data, so it doesn't bloat the R2 backups.
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /uvx /usr/local/bin/
ENV UV_PYTHON_INSTALL_DIR=/opt/uv/python

COPY --from=sandbox-tools /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY container/opencode.json container/cloudflare.md /etc/opencode/
COPY container/start.sh /usr/local/bin/start-opencode
RUN chmod +x /usr/local/bin/start-opencode

# The base image's entrypoint is the TUI. Replace it with an init and the start script.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["/usr/local/bin/start-opencode"]
