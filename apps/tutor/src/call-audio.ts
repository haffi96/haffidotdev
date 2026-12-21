export function portions(text: string) {
  return text
    .split(/«([^«»]{1,300})»/u)
    .map((value, index) => ({ phrase: value.trim(), example: index % 2 === 1 }))
    .filter(({ phrase }) => /\p{L}|\p{N}/u.test(phrase));
}

// Workers AI sometimes sets the assistant role only on the first SSE event.
// Forward content alone, never reasoning or tool deltas, to the speech pipeline.
export async function* spokenText(stream: ReadableStream<Uint8Array>, signal: AbortSignal) {
  let pending = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    if (signal.aborted) return;
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop()!;
    for (const line of lines) {
      if (signal.aborted) return;
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      const content = JSON.parse(payload).choices?.[0]?.delta?.content;
      if (typeof content === "string" && content) yield content;
    }
  }
}
