import type {
  OllamaChatChunk,
  OllamaEmbedResponse,
  StreamChatOptions,
  StreamChatResult,
} from "./types";

export const OLLAMA_BASE = "";

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom ? dot / denom : 0;
}

export function chunkText(text: string, maxChars = 1800, overlap = 200): string[] {
  if (text.length <= maxChars) return [text];

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    chunks.push(text.slice(start, start + maxChars));
    if (start + maxChars >= text.length) break;
    start += maxChars - overlap;
  }

  return chunks;
}

export async function embedText(model: string, text: string): Promise<number[]> {
  const res = await fetch(`${OLLAMA_BASE}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      model,
      input: text.slice(0, 6000),
      truncate: true,
    }),
  });

  if (res.status === 401) {
    window.dispatchEvent(new Event("lni:unauthorized"));
    throw new Error("Session expired. Please log in again.");
  }

  if (!res.ok) {
    throw new Error(`Embedding failed (HTTP ${res.status}). Run: ollama pull ${model}`);
  }

  const data = (await res.json()) as OllamaEmbedResponse;
  return data.embeddings[0];
}

export async function streamChat(options: StreamChatOptions): Promise<StreamChatResult> {
  const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    signal: options.signal,
    body: JSON.stringify({
      model: options.model,
      stream: true,
      options: {
        num_ctx: options.numCtx,
        temperature: options.temperature ?? 0.25,
      },
      messages: options.messages,
    }),
  });

  if (res.status === 401) {
    window.dispatchEvent(new Event("lni:unauthorized"));
    throw new Error("Session expired. Please log in again.");
  }

  if (!res.ok || !res.body) {
    throw new Error(`Ollama returned HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullReply = "";
  let evalCount = 0;
  let tokensPerSec = "?";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line) as OllamaChatChunk;

      if (chunk.message?.content) {
        fullReply += chunk.message.content;
        options.onToken(chunk.message.content, fullReply);
      }

      if (chunk.done) {
        evalCount = chunk.eval_count ?? 0;
        if (chunk.eval_count && chunk.eval_duration) {
          tokensPerSec = (chunk.eval_count / (chunk.eval_duration / 1e9)).toFixed(1);
        }
      }
    }
  }

  return { fullReply, evalCount, tokensPerSec };
}