FROM node:24-bookworm-slim AS runtime
WORKDIR /app
# The Linux CPU binding ships in the package. Skip the optional CUDA download.
RUN corepack pnpm@9.15.4 add --ignore-scripts onnxruntime-node@1.23.2 espeak-ng@1.0.2 \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/win32 node_modules/onnxruntime-node/bin/napi-v6/darwin \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/linux/arm64

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=runtime /app/node_modules node_modules
# Keep model layers small enough for individual registry uploads.
COPY .wrangler/voices/latin.* models/
COPY .wrangler/voices/norse.* models/
COPY .wrangler/voices/farsi.* models/
COPY src/languages.ts src/neural.ts src/synthesis.ts src/
COPY voices/server.mjs voices/wav.mjs voices/
USER node
EXPOSE 8080
CMD ["node", "voices/server.mjs"]
