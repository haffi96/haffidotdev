FROM node:24-bookworm-slim AS runtime
WORKDIR /app
# The Linux CPU binding ships in the package. Skip the optional CUDA download.
RUN corepack pnpm@9.15.4 add --ignore-scripts onnxruntime-node@1.23.2 espeak-ng@1.0.2 \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/win32 node_modules/onnxruntime-node/bin/napi-v6/darwin \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/linux/arm64

FROM node:24-bookworm-slim AS auditions
WORKDIR /app
COPY src/example-voices.ts src/
COPY playground/models.mjs playground/download.mjs playground/
RUN node playground/download.mjs && cd .wrangler/playground && \
    split -b 80M model.onnx /app/kokoro- && rm model.onnx

FROM node:24-bookworm-slim
WORKDIR /app
ENV LINGUA_ORT=cpu
COPY --from=auditions /app/kokoro-aa .wrangler/playground/
COPY --from=auditions /app/kokoro-ab .wrangler/playground/
COPY --from=auditions /app/kokoro-ac .wrangler/playground/
COPY --from=auditions /app/kokoro-ad .wrangler/playground/
COPY --from=auditions /app/.wrangler/playground/ .wrangler/playground/
COPY playground/models.mjs playground/local.mjs playground/
COPY --from=runtime /app/node_modules node_modules
# Keep model layers small enough for individual registry uploads.
COPY .wrangler/voices/latin.* models/
COPY .wrangler/voices/norse.* models/
COPY .wrangler/voices/farsi.* models/
COPY src/languages.ts src/voices.ts src/example-voices.ts src/neural.ts src/synthesis.ts src/chakobsa.ts src/
COPY voices/server.mjs voices/wav.mjs voices/
USER node
EXPOSE 8080
CMD ["node", "voices/server.mjs"]
