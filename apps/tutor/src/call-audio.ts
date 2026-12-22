import type { VoiceModelFinishReason } from "agents/voice";

function finishReason(reason: string): VoiceModelFinishReason {
  switch (reason) {
    case "stop":
    case "length":
    case "error":
      return reason;
    case "content_filter":
      return "content-filter";
    case "tool_calls":
    case "function_call":
      return "tool-calls";
    default:
      return "other";
  }
}

// Workers AI can send the assistant role only once. The SDK's raw SSE reader
// expects it on every delta. Supply structured parts so withVoice can also
// distinguish a truncated or filtered reply from a successful turn.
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
      const event = JSON.parse(payload);
      if (event.error) {
        yield { type: "error", error: new Error("Tutor response failed") };
        return;
      }
      const choice = event.choices?.[0];
      const content = choice?.delta?.content;
      if (typeof content === "string" && content) yield { type: "text-delta", text: content };
      if (choice?.finish_reason)
        yield { type: "finish", finishReason: finishReason(choice.finish_reason) };
    }
  }
}
