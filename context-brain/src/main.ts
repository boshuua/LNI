import "./style.css";
import ForceGraph3D from "3d-force-graph";
import { initAuth } from "./auth";
import { chunkText, cosineSimilarity, embedText, streamChat } from "./ollama";
import type {
  BrainLink,
  BrainNode,
  ChatMessage,
  CortexNode,
  IngestItem,
  MemoryNode,
} from "./types";

const SYSTEM_PROMPT =
  "You are a helpful coding and architecture assistant. Use the provided ACTIVE CONTEXT NEURONS to answer accurately. Cite the exact neuron/file names you rely on. If something is not in context, say so.";
const SYSTEM_TOKENS = Math.ceil(SYSTEM_PROMPT.length / 4);

const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".angular", ".next",
  "bin", "obj", "__pycache__", ".venv", "venv", "vendor",
]);
const BINARY_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "pdf", "zip", "tar", "gz",
  "exe", "dll", "woff", "woff2", "ttf", "mp3", "mp4", "db", "sqlite", "pyc", "lock",
]);
const PALETTE = ["#c92a2a", "#e67700", "#8d99ae", "#a61e4d", "#d9480f", "#748ffc", "#a98467"];

const STORAGE_WIDTH_KEY = "cortex93_chat_width";
const DEFAULT_CHAT_WIDTH = 440;
const MIN_CHAT_WIDTH = 300;
const MIN_BRAIN_WIDTH = 220;
const RESIZER_WIDTH = 10;

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element: #${id}`);
  return el as T;
}

// DOM elements
const mainLayout = getEl<HTMLElement>("mainLayout");
const paneResizer = getEl<HTMLDivElement>("paneResizer");
const statusDot = getEl<HTMLDivElement>("statusDot");
const chatModelInput = getEl<HTMLInputElement>("chatModel");
const embedModelInput = getEl<HTMLInputElement>("embedModel");
const ctxSizeSelect = getEl<HTMLSelectElement>("ctxSize");
const folderInput = getEl<HTMLInputElement>("folderInput");
const filesInput = getEl<HTMLInputElement>("filesInput");
const demoBtn = getEl<HTMLButtonElement>("demoBtn");
const clearBrainBtn = getEl<HTMLButtonElement>("clearBrainBtn");
const gaugeLabel = getEl<HTMLElement>("gaugeLabel");
const segSys = getEl<HTMLDivElement>("segSys");
const segPin = getEl<HTMLDivElement>("segPin");
const segRag = getEl<HTMLDivElement>("segRag");
const segHist = getEl<HTMLDivElement>("segHist");
const graphContainer = getEl<HTMLDivElement>("graphContainer");
const hudStatus = getEl<HTMLDivElement>("hudStatus");
const inspector = getEl<HTMLDivElement>("inspector");
const inspTitle = getEl<HTMLDivElement>("inspTitle");
const inspMeta = getEl<HTMLDivElement>("inspMeta");
const inspCode = getEl<HTMLDivElement>("inspCode");
const closeInspBtn = getEl<HTMLButtonElement>("closeInsp");
const pinBtn = getEl<HTMLButtonElement>("pinBtn");
const muteBtn = getEl<HTMLButtonElement>("muteBtn");
const threshVal = getEl<HTMLSpanElement>("threshVal");
const threshSlider = getEl<HTMLInputElement>("threshSlider");
const topKVal = getEl<HTMLSpanElement>("topKVal");
const topKSlider = getEl<HTMLInputElement>("topKSlider");
const recenterBtn = getEl<HTMLButtonElement>("recenterBtn");
const activeCount = getEl<HTMLSpanElement>("activeCount");
const activeChips = getEl<HTMLDivElement>("activeChips");
const messagesEl = getEl<HTMLDivElement>("messages");
const promptInput = getEl<HTMLTextAreaElement>("promptInput");
const clearChatBtn = getEl<HTMLButtonElement>("clearChatBtn");
const stopBtn = getEl<HTMLButtonElement>("stopBtn");
const sendBtn = getEl<HTMLButtonElement>("sendBtn");

// Initialize login gate
initAuth();

// Resizable chat panel logic
let isDraggingResizer = false;
let currentChatWidth = DEFAULT_CHAT_WIDTH;

function clampChatWidth(width: number): number {
  const maxChat = Math.max(
    MIN_CHAT_WIDTH,
    window.innerWidth - MIN_BRAIN_WIDTH - RESIZER_WIDTH,
  );
  return Math.min(Math.max(Math.round(width), MIN_CHAT_WIDTH), maxChat);
}

function setChatWidth(width: number, persist = true): number {
  const clamped = clampChatWidth(width);
  mainLayout.style.setProperty("--chat-width", `${clamped}px`);
  if (persist) {
    try {
      localStorage.setItem(STORAGE_WIDTH_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
  }
  return clamped;
}

try {
  const saved = Number(localStorage.getItem(STORAGE_WIDTH_KEY));
  currentChatWidth = setChatWidth(
    Number.isFinite(saved) && saved >= MIN_CHAT_WIDTH ? saved : DEFAULT_CHAT_WIDTH,
    false,
  );
} catch {
  currentChatWidth = setChatWidth(DEFAULT_CHAT_WIDTH, false);
}

paneResizer.addEventListener("pointerdown", (e: PointerEvent) => {
  if (e.button !== 0) return;
  isDraggingResizer = true;
  paneResizer.setPointerCapture(e.pointerId);
  paneResizer.classList.add("dragging");
  document.body.classList.add("resizing");
  e.preventDefault();
});

paneResizer.addEventListener("pointermove", (e: PointerEvent) => {
  if (!isDraggingResizer) return;
  const desiredWidth = window.innerWidth - e.clientX - RESIZER_WIDTH / 2;
  currentChatWidth = setChatWidth(desiredWidth, false);
});

function stopResizing(e: PointerEvent): void {
  if (!isDraggingResizer) return;
  isDraggingResizer = false;
  if (paneResizer.hasPointerCapture(e.pointerId)) {
    paneResizer.releasePointerCapture(e.pointerId);
  }
  paneResizer.classList.remove("dragging");
  document.body.classList.remove("resizing");
  setChatWidth(currentChatWidth, true);
}

paneResizer.addEventListener("pointerup", stopResizing);
paneResizer.addEventListener("pointercancel", stopResizing);

paneResizer.addEventListener("dblclick", () => {
  const target =
    currentChatWidth <= DEFAULT_CHAT_WIDTH + 40
      ? Math.round(window.innerWidth * 0.6)
      : DEFAULT_CHAT_WIDTH;
  currentChatWidth = setChatWidth(target, true);
});

window.addEventListener("resize", () => {
  currentChatWidth = setChatWidth(currentChatWidth, false);
});

// Application state
const cortexNode: CortexNode = {
  id: "__CORTEX__",
  type: "cortex",
  label: "UAC CORTEX CORE",
  tokens: 0,
  fx: 0,
  fy: 0,
  fz: 0,
};

let memoryNodes: MemoryNode[] = [];
let chatHistory: ChatMessage[] = [];
let selectedNode: MemoryNode | null = null;
let isThinking = false;
let abortController: AbortController | null = null;

function escapeHtml(str: string): string {
  return str.replace(/[&<>"]/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
  }[ch] ?? ch));
}

function formatMsgHtml(text: string): string {
  let safe = escapeHtml(text);
  safe = safe.replace(/```(\w*)\n([\s\S]*?)```/g, "<pre><code>$2</code></pre>");
  safe = safe.replace(/`([^`]+)`/g, "<code>$1</code>");
  return safe;
}

function colorForGroup(group: string): string {
  let hash = 0;
  for (let i = 0; i < group.length; i++) {
    hash = group.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

// 3D Force Graph setup (DOOM low-poly style)
const graph = new ForceGraph3D(graphContainer)
  .backgroundColor("#090505")
  .showNavInfo(false)
  .width(graphContainer.clientWidth)
  .height(graphContainer.clientHeight)
  .nodeResolution(4)
  .nodeLabel((raw) => {
    const n = raw as BrainNode;
    if (n.type === "cortex") return "<b>UAC CORTEX CORE</b><br/>ACTIVE WORKING MEMORY";
    const tag = n.pinned
      ? " [LOCKED]"
      : n.muted
        ? " [PURGED]"
        : n.active
          ? ` [${Math.round(n.score * 100)}% LOCK]`
          : "";
    return `<b>${escapeHtml(n.label)}</b>${tag}<br/>~${n.tokens} TOKENS`;
  })
  .nodeVal((raw) => {
    const n = raw as BrainNode;
    if (n.type === "cortex") return isThinking ? 30 : 20;
    if (n.pinned) return 12;
    if (n.active) return 11;
    if (n.muted) return 3;
    return Math.max(4, Math.min(9, n.tokens / 90));
  })
  .nodeColor((raw) => {
    const n = raw as BrainNode;
    if (n.type === "cortex") return isThinking ? "#ffae00" : "#e01b24";
    if (n.muted) return "#2c2625";
    if (n.pinned) return "#ffe600";
    if (n.active) return "#39ff14";
    return n.baseColour;
  })
  .linkColor((raw) => {
    const l = raw as BrainLink;
    if (l.type === "recall") {
      return l.pinned ? "rgba(255, 230, 0, 0.9)" : "rgba(57, 255, 20, 0.9)";
    }
    if (l.type === "sibling") return "rgba(255, 157, 0, 0.45)";
    return "rgba(224, 27, 36, 0.25)";
  })
  .linkWidth((raw) => {
    const l = raw as BrainLink;
    return l.type === "recall" ? 2.6 : l.type === "sibling" ? 1.2 : 0.7;
  })
  .linkDirectionalParticles((raw) => {
    const l = raw as BrainLink;
    return l.type === "recall" ? (isThinking ? 7 : 3) : 0;
  })
  .linkDirectionalParticleSpeed((raw) => {
    const l = raw as BrainLink;
    return l.type === "recall" ? (isThinking ? 0.028 : 0.014) : 0.005;
  })
  .linkDirectionalParticleWidth(4)
  .linkDirectionalParticleResolution(4)
  .linkDirectionalParticleColor((raw) => {
    const l = raw as BrainLink;
    return l.pinned ? "#ffe600" : "#39ff14";
  })
  .onNodeClick((raw) => {
    const node = raw as BrainNode;
    if (node.type === "cortex") return;
    focusNode(node);
    openInspector(node);
  });

const chargeForce = graph.d3Force("charge") as { strength?: (val: number) => void } | undefined;
chargeForce?.strength?.(-130);
graph.graphData({ nodes: [cortexNode], links: [] });

new ResizeObserver(() => {
  graph.width(graphContainer.clientWidth).height(graphContainer.clientHeight);
}).observe(graphContainer);

function focusNode(node: MemoryNode): void {
  const x = node.x ?? 0;
  const y = node.y ?? 0;
  const z = node.z ?? 0;
  const dist = 115;
  const hyp = Math.hypot(x || 1, y || 1, z || 1);
  const ratio = 1 + dist / hyp;

  graph.cameraPosition(
    { x: x * ratio, y: y * ratio, z: z * ratio },
    { x, y, z },
    750,
  );
}

function openInspector(node: MemoryNode): void {
  selectedNode = node;
  inspector.classList.add("open");
  inspTitle.textContent = node.label;
  inspMeta.textContent =
    `~${node.tokens} TOKENS` +
    (node.score ? ` · ${Math.round(node.score * 100)}% LOCK` : "");
  inspCode.textContent = node.content;
  pinBtn.textContent = node.pinned ? "UNLOCK MEM" : "LOCK IN MEM";
  muteBtn.textContent = node.muted ? "RESTORE NODE" : "PURGE NODE";
}

function updateActiveTray(): void {
  const firing = memoryNodes.filter((n) => !n.muted && (n.active || n.pinned));
  activeCount.textContent = `${firing.length} FIRING`;
  activeChips.innerHTML = "";

  if (!firing.length) {
    activeChips.innerHTML = `<span class="empty-hint">NO NEURONS TARGETED. FIRE A QUERY.</span>`;
    return;
  }

  firing.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score);
  for (const n of firing) {
    const chip = document.createElement("span");
    chip.className = "chip" + (n.pinned ? " pinned" : "");
    chip.textContent = n.pinned ? `★ ${n.label}` : `${n.label} (${Math.round(n.score * 100)}%)`;
    chip.addEventListener("click", () => {
      focusNode(n);
      openInspector(n);
    });
    activeChips.appendChild(chip);
  }
}

function updateFuelGauge(): void {
  const maxCtx = Number(ctxSizeSelect.value);
  const pinTok = memoryNodes
    .filter((n) => n.pinned && !n.muted)
    .reduce((sum, n) => sum + n.tokens, 0);
  const ragTok = memoryNodes
    .filter((n) => n.active && !n.pinned && !n.muted)
    .reduce((sum, n) => sum + n.tokens, 0);
  const histTok = chatHistory.reduce((sum, m) => sum + Math.ceil(m.content.length / 4), 0);
  const total = SYSTEM_TOKENS + pinTok + ragTok + histTok;

  gaugeLabel.textContent = `${total.toLocaleString()} / ${maxCtx.toLocaleString()}`;
  segSys.style.width = `${Math.min(100, (SYSTEM_TOKENS / maxCtx) * 100)}%`;
  segPin.style.width = `${Math.min(100, (pinTok / maxCtx) * 100)}%`;
  segRag.style.width = `${Math.min(100, (ragTok / maxCtx) * 100)}%`;
  segHist.style.width = `${Math.min(100, (histTok / maxCtx) * 100)}%`;
}

function rebuildGraph(reheat = false): void {
  const threshold = Number(threshSlider.value);
  const links: BrainLink[] = [];

  for (let i = 0; i < memoryNodes.length; i++) {
    for (let j = i + 1; j < memoryNodes.length; j++) {
      const a = memoryNodes[i];
      const b = memoryNodes[j];

      if (a.file === b.file && Math.abs(a.chunkIdx - b.chunkIdx) === 1) {
        links.push({ source: a.id, target: b.id, type: "sibling" });
        continue;
      }

      const sim = cosineSimilarity(a.embedding, b.embedding);
      if (sim >= threshold) {
        links.push({ source: a.id, target: b.id, type: "synapse", weight: sim });
      }
    }
  }

  for (const n of memoryNodes) {
    if (!n.muted && (n.active || n.pinned)) {
      links.push({ source: n.id, target: cortexNode.id, type: "recall", pinned: n.pinned });
    }
  }

  graph.graphData({ nodes: [cortexNode, ...memoryNodes], links });
  if (reheat) graph.d3ReheatSimulation();
  updateActiveTray();
  updateFuelGauge();
}

async function ingestItems(items: IngestItem[]): Promise<void> {
  const model = embedModelInput.value.trim();
  hudStatus.textContent = `> EMBEDDING ${items.length} ITEMS WITH ${model.toUpperCase()}...`;
  let added = 0;

  for (const item of items) {
    const chunks = chunkText(item.content);
    const group = item.path.includes("/")
      ? item.path.split("/")[0]
      : (item.path.split(".").pop() ?? "misc");
    const baseColor = colorForGroup(group);

    for (let i = 0; i < chunks.length; i++) {
      const text = chunks[i];
      const label = chunks.length > 1 ? `${item.path} [${i + 1}/${chunks.length}]` : item.path;
      hudStatus.textContent = `> SPAWNING NEURON ${added + 1}: ${label}...`;

      try {
        const embedding = await embedText(model, `File: ${item.path}\n\n${text}`);
        memoryNodes.push({
          id: `${item.path}#${i}#${Date.now()}${Math.random()}`,
          type: "memory",
          file: item.path,
          chunkIdx: i,
          label,
          content: text,
          tokens: Math.ceil(text.length / 4),
          embedding,
          baseColour: baseColor,
          pinned: false,
          muted: false,
          active: false,
          score: 0,
        });
        added++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        hudStatus.textContent = `> ERROR: ${msg}`;
        return;
      }
    }
  }

  rebuildGraph(true);
  hudStatus.textContent = `> ${memoryNodes.length} NEURONS ONLINE. CLICK ANY NODE TO INSPECT OR LOCK.`;
  setTimeout(() => graph.zoomToFit(600, 60), 400);
}

async function handleFileSelect(fileList: FileList | null): Promise<void> {
  if (!fileList) return;
  const items: IngestItem[] = [];

  for (const file of Array.from(fileList)) {
    const path = file.webkitRelativePath || file.name;
    const parts = path.split("/");
    if (parts.some((p) => IGNORED_DIRS.has(p))) continue;

    const ext = path.includes(".") ? (path.split(".").pop()?.toLowerCase() ?? "") : "";
    if (BINARY_EXTS.has(ext) || file.size > 120 * 1024) continue;

    const content = await file.text();
    if (content.includes("\u0000")) continue;
    items.push({ path, content });
  }

  if (!items.length) {
    hudStatus.textContent = "> NO READABLE TEXT/CODE FILES FOUND IN SELECTION.";
    return;
  }

  await ingestItems(items);
}

function appendMessage(role: "user" | "ai", text: string): HTMLDivElement {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = formatMsgHtml(text);
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

async function askBrain(): Promise<void> {
  const prompt = promptInput.value.trim();
  if (!prompt || isThinking) return;

  promptInput.value = "";
  appendMessage("user", prompt);

  isThinking = true;
  statusDot.classList.add("thinking");
  sendBtn.disabled = true;
  stopBtn.disabled = false;

  const activeContext: MemoryNode[] = [];

  if (memoryNodes.length > 0) {
    hudStatus.textContent = "> SCANNING NEURAL MATRIX FOR TARGETS...";
    try {
      const qVec = await embedText(embedModelInput.value.trim(), prompt);
      const topK = Number(topKSlider.value);
      const maxCtx = Number(ctxSizeSelect.value);
      let budget = Math.floor(maxCtx * 0.55);

      for (const n of memoryNodes) {
        n.active = false;
        n.score = n.muted ? 0 : cosineSimilarity(qVec, n.embedding);
      }

      for (const n of memoryNodes.filter((m) => m.pinned && !m.muted)) {
        n.active = true;
        budget -= n.tokens;
        activeContext.push(n);
      }

      const ranked = memoryNodes
        .filter((n) => !n.muted && !n.pinned)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

      for (const n of ranked) {
        if (budget - n.tokens > 0) {
          n.active = true;
          budget -= n.tokens;
          activeContext.push(n);
        }
      }

      rebuildGraph(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      hudStatus.textContent = `> EMBED ERROR: ${msg}`;
    }
  }

  const contextBlock = activeContext.length
    ? "ACTIVE CONTEXT NEURONS:\n\n" +
      activeContext
        .map((n) => `--- [${n.label}] (match: ${Math.round(n.score * 100)}%) ---\n${n.content}`)
        .join("\n\n")
    : "No context neurons loaded.";

  const apiMessages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "system", content: contextBlock },
    ...chatHistory.slice(-6),
    { role: "user", content: prompt },
  ];

  const aiBubble = appendMessage("ai", "COMPUTING...");
  abortController = new AbortController();
  let lastReply = "";
  hudStatus.textContent = `> STREAMING ${chatModelInput.value.toUpperCase()} (${activeContext.length} NEURONS FIRING)...`;

  try {
    const result = await streamChat({
      model: chatModelInput.value.trim(),
      messages: apiMessages,
      numCtx: Number(ctxSizeSelect.value),
      signal: abortController.signal,
      onToken: (_token, fullText) => {
        lastReply = fullText;
        aiBubble.innerHTML = formatMsgHtml(fullText);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      },
    });

    chatHistory.push(
      { role: "user", content: prompt },
      { role: "assistant", content: result.fullReply },
    );
    hudStatus.textContent = `> COMPLETE (${result.tokensPerSec} TOK/S) · ${activeContext.length} NEURONS LIT.`;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      aiBubble.innerHTML = formatMsgHtml(`${lastReply}\n\n[ABORTED]`);
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      aiBubble.innerHTML = escapeHtml(
        `ERROR: ${msg}. Check that server.mjs and Ollama are running.`,
      );
    }
  } finally {
    isThinking = false;
    statusDot.classList.remove("thinking");
    sendBtn.disabled = false;
    stopBtn.disabled = true;
    rebuildGraph(false);
  }
}

// Event listeners
folderInput.addEventListener("change", () => void handleFileSelect(folderInput.files));
filesInput.addEventListener("change", () => void handleFileSelect(filesInput.files));

threshSlider.addEventListener("input", () => {
  threshVal.textContent = Number(threshSlider.value).toFixed(2);
  rebuildGraph(false);
});
topKSlider.addEventListener("input", () => {
  topKVal.textContent = topKSlider.value;
});
ctxSizeSelect.addEventListener("change", updateFuelGauge);
recenterBtn.addEventListener("click", () => graph.zoomToFit(600, 60));
closeInspBtn.addEventListener("click", () => inspector.classList.remove("open"));

pinBtn.addEventListener("click", () => {
  if (!selectedNode) return;
  selectedNode.pinned = !selectedNode.pinned;
  if (selectedNode.pinned) selectedNode.muted = false;
  openInspector(selectedNode);
  rebuildGraph(false);
});

muteBtn.addEventListener("click", () => {
  if (!selectedNode) return;
  selectedNode.muted = !selectedNode.muted;
  if (selectedNode.muted) {
    selectedNode.pinned = false;
    selectedNode.active = false;
  }
  openInspector(selectedNode);
  rebuildGraph(false);
});

clearBrainBtn.addEventListener("click", () => {
  memoryNodes = [];
  selectedNode = null;
  inspector.classList.remove("open");
  folderInput.value = "";
  filesInput.value = "";
  rebuildGraph(true);
  hudStatus.textContent = "> MEMORY WIPED.";
});

clearChatBtn.addEventListener("click", () => {
  chatHistory = [];
  messagesEl.innerHTML = `<div class="msg ai">COMMS LOG CLEARED. 3D NEURONS REMAIN LOADED.</div>`;
  updateFuelGauge();
});

sendBtn.addEventListener("click", () => void askBrain());
stopBtn.addEventListener("click", () => abortController?.abort());
promptInput.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    void askBrain();
  }
});

demoBtn.addEventListener("click", () => {
  const demoDocs: IngestItem[] = [
    { path: "auth/jwt.ts", content: "export function verifyJwt(token: string) {\n  // Validates RS256 access tokens against Cognito JWKS\n  return jwt.verify(token, process.env.JWKS_PUBLIC_KEY!);\n}" },
    { path: "auth/mfa.ts", content: "export async function verifyTotp(userId: string, code: string) {\n  // Checks 6-digit TOTP MFA codes with 30s window\n  return authenticator.check(code, await getUserSecret(userId));\n}" },
    { path: "db/schema.sql", content: "CREATE TABLE users (\n  id UUID PRIMARY KEY,\n  email TEXT UNIQUE NOT NULL,\n  mfa_enabled BOOLEAN DEFAULT FALSE\n);\nCREATE TABLE invoices (id SERIAL PRIMARY KEY, user_id UUID REFERENCES users(id), total_cents INT);" },
    { path: "db/invoices.repo.ts", content: "export async function getUserInvoices(userId: string) {\n  return db.query('SELECT * FROM invoices WHERE user_id = $1 ORDER BY id DESC', [userId]);\n}" },
    { path: "api/routes.ts", content: "app.get('/api/invoices', requireJwt, async (req, res) => {\n  const rows = await getUserInvoices(req.user.id);\n  res.json(rows);\n});" },
    { path: "infra/docker-compose.yml", content: "services:\n  pihole:\n    image: pihole/pihole:latest\n    ports: ['53:53/tcp', '53:53/udp', '8085:80/tcp']\n  api:\n    build: .\n    ports: ['3000:3000']" },
    { path: "infra/dns-notes.md", content: "# Local DNS\nPoint Windows IPv4 DNS to 192.168.100.156 for Pi-hole ad blocking and server.lan local hostnames." },
    { path: "ui/dashboard.component.ts", content: "export class DashboardComponent {\n  invoices$ = this.http.get('/api/invoices');\n  // Renders paginated invoice table and export button\n}" },
  ];
  void ingestItems(demoDocs);
});