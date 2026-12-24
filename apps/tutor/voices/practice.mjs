import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import ort from "onnxruntime-node";
import { decodePhones, matchExpression, maxPracticeBytes, practiceSamples } from "../src/practice.ts";

const tokens = [];
for (const [phone, id] of Object.entries(JSON.parse(await readFile("vocab.json", "utf8"))))
  tokens[id] = phone;

async function loadModel() {
  const parts = await Promise.all(["aa", "ab", "ac"].map((part) => readFile("model-" + part)));
  return ort.InferenceSession.create(Buffer.concat(parts), {
    executionProviders: ["cpu"],
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  });
}

const model = await loadModel();
let busy = false;
createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return res.writeHead(204).end();
  if (req.method !== "POST" || req.url !== "/practice") return res.writeHead(404).end();
  if (busy) return res.writeHead(503).end();
  busy = true;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxPracticeBytes) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const samples = practiceSamples(Buffer.concat(chunks));
    let phrase = null;
    if (samples) {
      const { logits } = await model.run({
        input_values: new ort.Tensor("float32", samples, [1, samples.length]),
      });
      phrase = matchExpression(decodePhones(logits.data, logits.dims[2], tokens));
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ phrase }));
  } catch {
    res.writeHead(503).end();
  } finally {
    busy = false;
  }
}).listen(8080, "0.0.0.0");
