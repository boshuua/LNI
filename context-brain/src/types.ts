export interface CortexNode {
    id: "__CORTEX__";
    type: "cortex";
    label: string;
    tokens: number;
    fx: number;
    fy: number;
    fz: number;
    x?: number;
    y?: number;
    z?: number;
}

export interface MemoryNode {
    id: string;
    type: "memory";
    file: string;
    chunkIdx: number;
    label: string;
    content: string;
    tokens: number;
    embedding: number[];
    baseColour: string;
    pinned: boolean;
    muted: boolean;
    active: boolean;
    score: number;
    x?: number;
    y?: number;
    z?: number;
}   


export type BrainNode = CortexNode | MemoryNode;

export type LinkKind = "synapse" | "sibling" | "recall";

export interface BrainLink {
  source: string | BrainNode;
  target: string | BrainNode;
  type: LinkKind;
  weight?: number;
  pinned?: boolean;
}

export interface IngestItem {
  path: string;
  content: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OllamaEmbedResponse {
  embeddings: number[][];
}

export interface OllamaChatChunk {
  message?: {
    role: string;
    content: string;
  };
  done: boolean;
  eval_count?: number;
  eval_duration?: number;
}

export interface StreamChatOptions {
  model: string;
  messages: ChatMessage[];
  numCtx: number;
  temperature?: number;
  signal?: AbortSignal;
  onToken: (token: string, fullText: string) => void;
}

export interface StreamChatResult {
  fullReply: string;
  evalCount: number;
  tokensPerSec: string;
}